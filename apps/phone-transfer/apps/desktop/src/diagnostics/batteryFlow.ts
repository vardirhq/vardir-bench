import { adbShell } from "../native/adb";
import { getHelperCompatibilityError } from "../helper/health";
import {
  adbForwardHelperPort,
  adbGrantHelperPermissions,
  adbLaunchHelper,
  adbStartHelperService,
  helperGetBatteryDiagnostic,
  helperHealthCheck,
  helperReinstall,
  helperResetBatteryDiagnostic,
  helperStartBatteryDiagnostic,
  type BatteryDiagnosticStatus
} from "../native/helper";

export type BatteryRunMode = "auto" | "force_drain" | "metadata_only";

export async function runBatteryDiagnosticFlow(params: {
  which: "source" | "target";
  targetDropPct: 3 | 5 | 10;
  mode: BatteryRunMode;
  workflowMode: "transfer" | "diagnostics" | null;
  deviceId: string;
  localPort: number;
  sleep: (ms: number) => Promise<void>;
  setRunTriggered: (which: "source" | "target", value: boolean) => void;
  setMsg: (which: "source" | "target", message: string) => void;
  setDiag: (which: "source" | "target", status: BatteryDiagnosticStatus) => void;
  setHelperReady: (which: "source" | "target", ready: boolean) => void;
  gotoProgress: () => void;
}): Promise<void> {
  const {
    which,
    targetDropPct,
    mode,
    workflowMode,
    deviceId,
    localPort,
    sleep,
    setRunTriggered,
    setMsg,
    setDiag,
    setHelperReady,
    gotoProgress
  } = params;

  setRunTriggered(which, true);
  setMsg(which, "Starting battery diagnostic…");

  if (workflowMode === "diagnostics" && which === "source" && deviceId.startsWith("adb:")) {
    const initialHealth = await helperHealthCheck(localPort).catch(() => ({ ok: false, status: null as number | null }));
    if (getHelperCompatibilityError(initialHealth)) {
      setMsg(which, "Helper link unavailable. Reconnecting…");
      try {
        await adbLaunchHelper(deviceId);
        await adbStartHelperService(deviceId);
        await adbForwardHelperPort(deviceId, localPort);
        await sleep(200);
        const retryHealth = await helperHealthCheck(localPort);
        const retryError = getHelperCompatibilityError(retryHealth);
        if (retryError) {
          setMsg(which, retryError);
          return;
        }
        setHelperReady(which, true);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        setMsg(which, `Reconnect failed: ${msg}`);
        return;
      }
    }
  }

  const fetchSnapshot = async (): Promise<BatteryDiagnosticStatus> => {
    if (deviceId.startsWith("adb:")) await adbForwardHelperPort(deviceId, localPort).catch(() => {});
    return await helperGetBatteryDiagnostic(localPort).catch((e: unknown): BatteryDiagnosticStatus => ({
      ok: false,
      error: e instanceof Error ? e.message : String(e)
    }));
  };

  const parseLong = (raw: string) => {
    const m = raw.trim().match(/-?\d+/);
    if (!m) return null;
    const n = Number(m[0]);
    return Number.isFinite(n) ? n : null;
  };
  const toMah = (raw: number | null, path: string) => {
    if (raw === null || raw <= 0) return null;
    const p = path.toLowerCase();
    if (p.includes("uah") || p.includes("charge_")) return raw >= 20_000 ? raw / 1000 : raw;
    return raw;
  };

  const probeVendorViaAdb = async (serialOrId: string) => {
    const designPaths = [
      "/sys/class/power_supply/battery/charge_full_design",
      "/sys/class/power_supply/battery/charge_full_design_uah",
      "/sys/class/power_supply/battery/charge_design_capacity",
      "/sys/class/power_supply/battery/fg_fullcapnom"
    ];
    const fullPaths = [
      "/sys/class/power_supply/battery/charge_full",
      "/sys/class/power_supply/battery/charge_full_uah",
      "/sys/class/power_supply/battery/fg_fullcapnom",
      "/sys/class/power_supply/battery/batt_full_capacity"
    ];
    const cyclePaths = ["/sys/class/power_supply/battery/cycle_count", "/sys/class/power_supply/battery/battery_cycle_count"];
    const readPath = async (p: string) => {
      const out = await adbShell(serialOrId, ["cat", p], 2).catch(() => "");
      return out.trim();
    };
    const pickMah = async (paths: string[]) => {
      for (const p of paths) {
        const t = await readPath(p);
        const n = parseLong(t);
        const mah = toMah(n, p);
        if (mah && mah >= 300 && mah <= 10000) return mah;
      }
      return null;
    };
    const designMah = await pickMah(designPaths);
    const fullMah = await pickMah(fullPaths);
    let cycleCount: number | null = null;
    for (const p of cyclePaths) {
      const t = await readPath(p);
      const n = parseLong(t);
      if (typeof n === "number" && n >= 0) {
        cycleCount = n;
        break;
      }
    }
    const vendorHealthPct = designMah && fullMah ? (fullMah / designMah) * 100 : null;
    const found = !!(designMah || fullMah || cycleCount !== null);
    return { found, designMah, fullMah, cycleCount, vendorHealthPct };
  };

  let snapshot = await fetchSnapshot();
  let vendorAvailable =
    !!snapshot &&
    snapshot.ok &&
    (typeof snapshot.vendorHealthPct === "number" || typeof snapshot.vendorFullChargeMah === "number" || typeof snapshot.cycleCount === "number");
  if (!vendorAvailable && deviceId.startsWith("adb:")) {
    const adbMeta = await probeVendorViaAdb(deviceId).catch(() => ({ found: false, designMah: null, fullMah: null, cycleCount: null, vendorHealthPct: null }));
    if (adbMeta.found && snapshot.ok) {
      snapshot = {
        ...snapshot,
        vendorDesignCapacityMah: adbMeta.designMah ?? snapshot.vendorDesignCapacityMah,
        vendorFullChargeMah: adbMeta.fullMah ?? snapshot.vendorFullChargeMah,
        vendorHealthPct: adbMeta.vendorHealthPct ?? snapshot.vendorHealthPct,
        cycleCount: adbMeta.cycleCount ?? snapshot.cycleCount,
        healthMethod: snapshot.healthMethod ?? "adb_shell_vendor"
      };
    }
    vendorAvailable =
      !!snapshot &&
      snapshot.ok &&
      (typeof snapshot.vendorHealthPct === "number" || typeof snapshot.vendorFullChargeMah === "number" || typeof snapshot.cycleCount === "number");
  }
  if (snapshot.ok) setDiag(which, snapshot);

  if (mode === "metadata_only") {
    if (!vendorAvailable) {
      setMsg(which, "Vendor metadata/FCC not found by current probe set. Switch to Force drain mode.");
      return;
    }
    if (workflowMode === "diagnostics" && which === "source") gotoProgress();
    setMsg(which, "Vendor metadata fetched. Drain test skipped.");
    return;
  }
  if (mode === "auto" && vendorAvailable) {
    if (workflowMode === "diagnostics" && which === "source") gotoProgress();
    setMsg(which, "Vendor metadata available. Drain test skipped (Auto mode).");
    return;
  }

  const tryStartOnce = async () => {
    if (deviceId.startsWith("adb:")) {
      await adbForwardHelperPort(deviceId, localPort).catch(() => {});
    }
    return await helperStartBatteryDiagnostic(localPort, targetDropPct);
  };

  let r = await tryStartOnce();
  if (!r.ok) {
    await sleep(220);
    r = await tryStartOnce();
  }
  if (!r.ok) {
    await sleep(320);
    r = await tryStartOnce();
  }

  if (!r.ok) {
    const probe = await helperGetBatteryDiagnostic(localPort).catch((e: unknown): BatteryDiagnosticStatus => ({
      ok: false,
      error: e instanceof Error ? e.message : String(e)
    }));
    if (probe.ok && probe.phase && probe.phase !== "idle") {
      r = probe;
    }
  }

  if (!r.ok && workflowMode === "diagnostics" && which === "source" && deviceId.startsWith("adb:")) {
    setMsg(which, "Start failed. Reinstalling helper and retrying once…");
    try {
      await helperReinstall(deviceId);
      await adbGrantHelperPermissions(deviceId).catch(() => []);
      await adbLaunchHelper(deviceId);
      await adbStartHelperService(deviceId);
      await adbForwardHelperPort(deviceId, localPort);
      await sleep(300);
      const health = await helperHealthCheck(localPort).catch(() => ({ ok: false, status: null as number | null, bodyText: "" }));
      const healthError = getHelperCompatibilityError(health);
      if (healthError) {
        setMsg(which, `Helper still unavailable after reinstall. ${healthError}`);
        return;
      }
      setHelperReady(which, true);
      r = await tryStartOnce();
      if (!r.ok) {
        await sleep(220);
        r = await tryStartOnce();
      }
      if (!r.ok) {
        const probe = await helperGetBatteryDiagnostic(localPort).catch((e: unknown): BatteryDiagnosticStatus => ({
          ok: false,
          error: e instanceof Error ? e.message : String(e)
        }));
        if (probe.ok && probe.phase && probe.phase !== "idle") {
          r = probe;
        }
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setMsg(which, `Recovery failed: ${msg}`);
      return;
    }
  }

  if (!r.ok) {
    setMsg(which, `Battery diagnostic start failed: ${r.error ?? "unknown error"}`);
    return;
  }

  setHelperReady(which, true);
  setDiag(which, r);
  setMsg(which, `Battery diagnostic started (${targetDropPct}% target). Disconnect USB now and keep helper screen active until it reaches ${targetDropPct}% drop.`);
  if (workflowMode === "diagnostics" && which === "source") gotoProgress();
}

export async function resetBatteryDiagnosticFlow(params: {
  which: "source" | "target";
  localPort: number;
  setRunTriggered: (which: "source" | "target", value: boolean) => void;
  setMsg: (which: "source" | "target", message: string) => void;
  setDiag: (which: "source" | "target", status: BatteryDiagnosticStatus) => void;
}): Promise<void> {
  const { which, localPort, setRunTriggered, setMsg, setDiag } = params;
  setRunTriggered(which, false);
  setMsg(which, "Resetting battery diagnostic…");
  const r = await helperResetBatteryDiagnostic(localPort);
  if (!r.ok) {
    setMsg(which, `Reset failed: ${r.error ?? "unknown error"}`);
    return;
  }
  setDiag(which, r);
  setMsg(which, "Battery diagnostic reset.");
}
