import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { mockDevices } from "./mock/mockDevices";
import type { DeviceInfo, DeviceSlot } from "./model/types";
import type { ModuleResult, TransferLog, TransferReport } from "./model/types";
import { createTransferSimulator, makeDeviceSlot } from "./mock/simulator";
import { makeRng } from "./mock/random";
import { steps } from "./wizard/steps";
import { DemoDrawerContent } from "./wizard/DemoDrawerContent";
import { DevicePicker, LogPanel, ResultsPanel, TipRow, WelcomeScreen } from "./wizard/Panels";
import { canContinueFrom, createInitialWizardState, stepIndex, stepSubtitle, wizardReducer } from "./wizard/state";
import { GearIcon, LogoMark } from "./ui/icons";
import { Button, Dialog, Drawer, Tip, ToggleRow, Progress } from "./ui/primitives";
import { adbDeviceId, adbDeviceToDeviceInfo, adbPull, adbPush, adbScan, adbShell, getTauriInvoke } from "./native/adb";
import type { AdbDevice } from "./native/adb";
import { joinPath, mkdirAll, pathExists, pickFolder, readTextFile, tempDir, writeTextFile } from "./native/fs";
import {
  adbForwardHelperPort,
  adbForwardList,
  adbGrantHelperPermissions,
  adbLaunchHelper,
  adbLogcat,
  adbStartHelperService,
  adbRunAsCat,
  helperExportContacts,
  helperExportSms,
  helperImportContacts,
  helperGetCounts,
  helperGetPermissions,
  helperHealthCheck,
  HELPER_REMOTE_PORT,
  helperInstall,
  SOURCE_HELPER_LOCAL_PORT,
  TARGET_HELPER_LOCAL_PORT
} from "./native/helper";

function adbFriendlyStateLabel(state: string) {
  if (state === "device") return "Connected";
  if (state === "unauthorized") return "Unauthorized (approve prompt)";
  if (state === "offline") return "Offline";
  if (state === "no_permissions") return "No permissions (udev rules needed)";
  return state;
}

function adbStateToConnStatus(state: string): "connected" | "unauthorized" | "offline" | "empty" {
  if (state === "device") return "connected";
  if (state === "unauthorized") return "unauthorized";
  if (state === "offline" || state === "no_permissions") return "offline";
  return "empty";
}

function SimpleSetupCard({
  title,
  device,
  connected,
  helperBusy,
  helperReady,
  helperMsg,
  helperHealth,
  onRetry,
  advanced
}: {
  title: string;
  device: DeviceInfo | null;
  connected: boolean;
  helperBusy: boolean;
  helperReady: boolean;
  helperMsg: string | null;
  helperHealth: { ok: boolean; status: number | null; version?: string; bodyText?: string } | null;
  onRetry: () => void;
  advanced: ReactNode;
}) {
  const deviceLabel = device ? `${device.name} • ${device.model}` : "No device selected";
  const statusLabel = !connected ? "Not connected" : helperReady ? "Ready" : helperBusy ? "Setting up…" : "Not ready";
  const toneClass = !connected ? "text-slate-600" : helperReady ? "text-emerald-700" : "text-slate-700";

  return (
    <div className="rounded-2xl bg-white p-6 ring-1 ring-slate-200/70">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-base font-semibold text-slate-900">{title}</div>
          <div className="mt-1 truncate text-sm text-slate-600">{deviceLabel}</div>
        </div>
        <div className={`text-sm font-semibold ${toneClass}`}>{statusLabel}</div>
      </div>

      <div className="mt-5 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700 ring-1 ring-slate-200/70">
        <div className="font-semibold text-slate-900">Helper app</div>
        <div className="mt-1 text-slate-600">
          {helperMsg ?? (helperReady ? "Ready." : helperBusy ? "Setting up…" : "Setting up the helper app…")}
        </div>
        {helperHealth && !helperHealth.ok ? (
          <div className="mt-2 text-xs font-semibold text-slate-500">
            Last health check: not reachable{helperHealth.status ? ` (HTTP ${helperHealth.status})` : ""}.
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!connected || helperBusy} onClick={onRetry}>
          Retry
        </Button>
      </div>

      {advanced ? (
        <details className="group mt-4">
          <summary className="cursor-pointer list-none rounded-xl px-2 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100">
            Advanced
            <span className="ml-2 text-xs font-semibold text-slate-500">ADB + helper</span>
          </summary>
          <div className="mt-3 space-y-3">{advanced}</div>
        </details>
      ) : null}
    </div>
  );
}

export default function App() {
  const [helpOpen, setHelpOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [adbError, setAdbError] = useState<string | null>(null);
  const [adbScanning, setAdbScanning] = useState(false);
  const [detectedById, setDetectedById] = useState<Record<string, DeviceInfo>>({});
  const [adbLastScanAt, setAdbLastScanAt] = useState<number | null>(null);
  const [adbLastDevices, setAdbLastDevices] = useState<AdbDevice[]>([]);
  const [adbLastDeviceStates, setAdbLastDeviceStates] = useState<Array<{ serial: string; state: string }>>([]);
  const [adbLastPath, setAdbLastPath] = useState<string | null>(null);
  const isTauri = useMemo(() => !!getTauriInvoke(), []);
  const [helperMsgByWhich, setHelperMsgByWhich] = useState<{ source: string | null; target: string | null }>({ source: null, target: null });
  const [helperHealthByWhich, setHelperHealthByWhich] = useState<{
    source: { ok: boolean; status: number | null; version?: string; bodyText?: string } | null;
    target: { ok: boolean; status: number | null; version?: string; bodyText?: string } | null;
  }>({ source: null, target: null });
  const [permSyncMsgByWhich, setPermSyncMsgByWhich] = useState<{ source: string | null; target: string | null }>({ source: null, target: null });
  const [helperAutoBusyByWhich, setHelperAutoBusyByWhich] = useState<{ source: boolean; target: boolean }>({ source: false, target: false });
  const [helperAutoRetrySeq, setHelperAutoRetrySeq] = useState<{ source: number; target: number }>({ source: 0, target: 0 });
  const [backupRootDir, setBackupRootDir] = useState<string | null>(null);
  const [restoreDir, setRestoreDir] = useState<string | null>(null);
  const [sourceCounts, setSourceCounts] = useState<{ contacts?: number | null; photos?: number | null; videos?: number | null; music?: number | null; sms?: number | null } | null>(
    null
  );
  const [sourceCountsMsg, setSourceCountsMsg] = useState<string | null>(null);

  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1_000_000));

  const [state, dispatch] = useReducer(wizardReducer, undefined, () => createInitialWizardState(seed));
  const stateRef = useRef(state);
  const helperAutoSetupInFlightRef = useRef<{ source: boolean; target: boolean }>({ source: false, target: false });
  const helperAutoSetupAttemptForDeviceRef = useRef<{ source: string | null; target: string | null }>({ source: null, target: null });
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    dispatch({ type: "setSeed", seed });
  }, [seed]);

  const idx = stepIndex(state.step);
  const continueCheck = canContinueFrom(state);

  const simRef = useRef<ReturnType<typeof createTransferSimulator> | null>(null);
  const transferTimer = useRef<number | null>(null);
  const transferAbortRef = useRef<AbortController | null>(null);
  const transferLogsRef = useRef<TransferLog[]>([]);
  const transferModuleResultsRef = useRef<ModuleResult[]>([]);

  const devicesById = useMemo(() => {
    const map: Record<string, DeviceInfo> = {};
    for (const d of mockDevices) map[d.id] = d;
    for (const [k, v] of Object.entries(detectedById)) map[k] = v;
    return map;
  }, [detectedById]);

  const sourceDevice = useMemo(() => devicesById[state.sourceDeviceId] ?? null, [devicesById, state.sourceDeviceId]);
  const targetDevice = useMemo(() => devicesById[state.targetDeviceId] ?? null, [devicesById, state.targetDeviceId]);

  const selectedSizeGb = useMemo(
    () => state.modules.filter((m) => m.enabled).reduce((a, b) => a + b.estimatedSizeGb, 0),
    [state.modules]
  );

  const deviceSlot = (which: "source" | "target"): DeviceSlot => {
    const status = which === "source" ? state.sourceStatus : state.targetStatus;
    const info = which === "source" ? sourceDevice : targetDevice;
    const rng = makeRng(seed + (which === "source" ? 1 : 2));
    return makeDeviceSlot(status, status === "connected" ? info : null, rng);
  };

  const sourceSlot = deviceSlot("source");
  const targetSlot = deviceSlot("target");

  useEffect(() => {
    if (state.step !== "setup_source") helperAutoSetupAttemptForDeviceRef.current.source = null;
    if (state.step !== "setup_target") helperAutoSetupAttemptForDeviceRef.current.target = null;
  }, [state.step]);

  useEffect(() => {
    if (!isTauri) return;
    if (!state.autoDetectDevices) return;
    if (state.step !== "setup_source" && state.step !== "setup_target") return;

    const which: "source" | "target" = state.step === "setup_source" ? "source" : "target";
    const deviceId = which === "source" ? state.sourceDeviceId : state.targetDeviceId;
    const status = which === "source" ? state.sourceStatus : state.targetStatus;
    const localPort = which === "source" ? SOURCE_HELPER_LOCAL_PORT : TARGET_HELPER_LOCAL_PORT;

    if (!deviceId.startsWith("adb:")) return;
    if (status !== "connected") return;
    if (helperAutoSetupInFlightRef.current[which]) return;
    if (helperAutoSetupAttemptForDeviceRef.current[which] === deviceId) return;

    helperAutoSetupAttemptForDeviceRef.current[which] = deviceId;
    helperAutoSetupInFlightRef.current[which] = true;
    setHelperAutoBusyByWhich((prev) => ({ ...prev, [which]: true }));

    let canceled = false;
    let startTimer: number | null = null;

    const run = async () => {
      try {
        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: checking helper health…" }));
        const initialHealth = await helperHealthCheck(localPort);
        if (canceled) return;
        setHelperHealthByWhich((prev) => ({ ...prev, [which]: initialHealth }));
        if (initialHealth.ok) {
          dispatch({ type: "setHelperReady", which, ready: true });
          setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: helper already reachable." }));
          return;
        }

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: installing helper…" }));
        await helperInstall(deviceId);
        if (canceled) return;

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: granting permissions…" }));
        try {
          const grants = await adbGrantHelperPermissions(deviceId);
          const okCount = grants.filter((g) => g.ok).length;
          const failCount = grants.length - okCount;
          setHelperMsgByWhich((prev) => ({
            ...prev,
            [which]: failCount === 0 ? "Auto setup: permissions granted." : `Auto setup: permissions granted (${okCount} ok, ${failCount} skipped).`
          }));
        } catch {
          // Some devices/ROMs block pm grant; fall back to in-app prompts.
          setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: permission auto-grant not supported on this device." }));
        }
        if (canceled) return;

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: launching helper…" }));
        await adbLaunchHelper(deviceId);
        if (canceled) return;

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: starting service…" }));
        await adbStartHelperService(deviceId);
        await sleep(350);
        if (canceled) return;

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: forwarding port…" }));
        await adbForwardHelperPort(deviceId, localPort);
        await sleep(150);
        if (canceled) return;

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: checking helper health…" }));
        const h = await helperHealthCheck(localPort);
        if (canceled) return;
        setHelperHealthByWhich((prev) => ({ ...prev, [which]: h }));
        if (!h.ok) {
          const detail =
            h.status === null ? h.bodyText ?? "Unknown network error." : `HTTP ${h.status}${h.bodyText ? ` — ${h.bodyText.slice(0, 200)}` : ""}`;
          throw new Error(`Helper API not reachable (${detail}).`);
        }

        dispatch({ type: "setHelperReady", which, ready: true });
        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: done." }));
      } catch (e: unknown) {
        if (canceled) return;
        setHelperMsgByWhich((prev) => ({ ...prev, [which]: `Auto setup: ${e instanceof Error ? e.message : String(e)}` }));
      } finally {
        helperAutoSetupInFlightRef.current[which] = false;
        setHelperAutoBusyByWhich((prev) => ({ ...prev, [which]: false }));
      }
    };

    // Defer work so the setup step can paint first (avoids "it runs before I get to the step" feel).
    setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: starting…" }));
    startTimer = window.setTimeout(() => void run(), 250);
    return () => {
      canceled = true;
      if (startTimer !== null) window.clearTimeout(startTimer);
    };
  }, [
    isTauri,
    state.autoDetectDevices,
    state.step,
    state.sourceDeviceId,
    state.targetDeviceId,
    state.sourceStatus,
    state.targetStatus,
    helperAutoRetrySeq.source,
    helperAutoRetrySeq.target
  ]);

  useEffect(() => {
    if (state.step !== "setup_source" && state.step !== "setup_target") return;

    const which: "source" | "target" = state.step === "setup_source" ? "source" : "target";
    const deviceId = which === "source" ? state.sourceDeviceId : state.targetDeviceId;
    const status = which === "source" ? state.sourceStatus : state.targetStatus;

    if (!deviceId) return;
    if (deviceId.startsWith("adb:")) return;
    if (deviceId.startsWith("file:") || deviceId.startsWith("disk:")) return;
    if (status !== "connected") return;
    if (helperAutoSetupInFlightRef.current[which]) return;
    if (helperAutoSetupAttemptForDeviceRef.current[which] === deviceId) return;

    helperAutoSetupAttemptForDeviceRef.current[which] = deviceId;
    helperAutoSetupInFlightRef.current[which] = true;
    setHelperAutoBusyByWhich((prev) => ({ ...prev, [which]: true }));

    let canceled = false;
    const run = async () => {
      try {
        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Demo setup: installing helper app…" }));
        await sleep(450);
        if (canceled) return;

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Demo setup: starting service…" }));
        await sleep(450);
        if (canceled) return;

        setHelperHealthByWhich((prev) => ({ ...prev, [which]: { ok: true, status: 200, version: "demo" } }));
        (["contacts", "photos_media", "sms"] as const).forEach((k) => dispatch({ type: "setPermission", which, key: k, value: "granted" }));
        dispatch({ type: "setHelperReady", which, ready: true });
        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Demo setup: ready." }));
      } finally {
        helperAutoSetupInFlightRef.current[which] = false;
        setHelperAutoBusyByWhich((prev) => ({ ...prev, [which]: false }));
      }
    };

    void run();
    return () => {
      canceled = true;
    };
  }, [
    state.step,
    state.sourceDeviceId,
    state.targetDeviceId,
    state.sourceStatus,
    state.targetStatus,
    helperAutoRetrySeq.source,
    helperAutoRetrySeq.target
  ]);

  const pickerDevices = useMemo(() => {
    if (!state.autoDetectDevices) {
      return mockDevices.map((d) => ({
        info: d,
        status: "connected" as const,
        detail: "Demo device"
      }));
    }

    return adbLastDevices.map((d) => {
      const info = adbDeviceToDeviceInfo(d);
      const status = adbStateToConnStatus(d.state);
      const detail = status === "connected" ? undefined : adbFriendlyStateLabel(d.state);
      return { info, status, detail };
    });
  }, [state.autoDetectDevices, adbLastDevices]);

  useEffect(() => {
    if (!state.autoDetectDevices) return;
    if (state.step !== "select_source" && state.step !== "select_target") return;

    let stopped = false;
    let inFlight = false;
    const applyDevices = async () => {
      if (inFlight) return;
      inFlight = true;
      setAdbScanning(true);
      const res = await adbScan().catch((e: unknown) => ({
        devices: [],
        error: e instanceof Error ? e.message : String(e),
        adb_path: null,
        raw_devices_output: null
      }));
      if (stopped) return;

      setAdbLastScanAt(Date.now());
      setAdbLastPath(res.adb_path ? String(res.adb_path) : null);
      setAdbError(res.error ? String(res.error) : null);

      const list = res.devices ?? [];
      setAdbLastDevices(list);
      setAdbLastDeviceStates(list.map((d) => ({ serial: d.serial, state: d.state })));
      setDetectedById((prev) => {
        let next = prev;
        for (const d of list) {
          const info = adbDeviceToDeviceInfo(d);
          if (!next[info.id]) next = { ...next, [info.id]: info };
        }
        return next;
      });

      const map = new Map(list.map((d) => [d.serial, d] as const));

      const applySelected = (which: "source" | "target") => {
        const s = stateRef.current;
        const currentId = which === "source" ? s.sourceDeviceId : s.targetDeviceId;
        if (!currentId.startsWith("adb:")) return;

        const serial = currentId.slice("adb:".length);
        const d = map.get(serial);
        const desiredStatus = d ? adbStateToConnStatus(d.state) : "empty";
        const currentStatus = which === "source" ? s.sourceStatus : s.targetStatus;

        if (currentStatus !== desiredStatus) dispatch({ type: "setDeviceStatus", which, status: desiredStatus });
        if (desiredStatus !== "connected") dispatch({ type: "setHelperReady", which, ready: false });
      };

      applySelected("source");
      applySelected("target");

      setAdbScanning(false);
      inFlight = false;
    };

    const loop = async () => {
      await sleep(250);
      while (!stopped) {
        try {
          await applyDevices();
        } catch {
          // ignore
        }
        await sleep(1000);
      }
    };

    void loop();
    return () => {
      stopped = true;
      setAdbScanning(false);
    };
  }, [state.step, state.autoDetectDevices]);

  useEffect(() => {
    if (!isTauri) return;
    if (state.step !== "select") return;
    if (!state.sourceDeviceId.startsWith("adb:")) return;
    if (!state.sourceHelperReady) return;

    let canceled = false;
    const run = async () => {
      try {
        setSourceCountsMsg("Reading source data…");
        const h = await helperHealthCheck(SOURCE_HELPER_LOCAL_PORT);
        if (canceled) return;
        if (!h.ok) {
          setSourceCounts(null);
          setSourceCountsMsg("Helper not reachable. Go back to set up the source phone.");
          return;
        }
        const r = await helperGetCounts(SOURCE_HELPER_LOCAL_PORT);
        if (canceled) return;
        if (!r.ok) {
          setSourceCounts(null);
          setSourceCountsMsg("Couldn’t read counts. Check permissions on the phone.");
          return;
        }
        setSourceCounts(r.counts ?? null);
        setSourceCountsMsg(null);
      } catch (e: unknown) {
        if (canceled) return;
        setSourceCounts(null);
        setSourceCountsMsg(e instanceof Error ? e.message : String(e));
      }
    };

    void run();
    return () => {
      canceled = true;
    };
  }, [isTauri, state.step, state.sourceDeviceId, state.sourceHelperReady]);

  useEffect(() => {
    if (!isTauri) return;
    if (!state.autoDetectDevices) return;
    if (state.step !== "setup_source" && state.step !== "setup_target") return;

    let stopped = false;
    const tick = async () => {
      const apply = async (which: "source" | "target", port: number) => {
        try {
          const r = await helperGetPermissions(port);
          if (!r.ok || !r.wizard) return;
          (["contacts", "photos_media", "sms"] as const).forEach((k) => {
            const v = r.wizard?.[k];
            dispatch({ type: "setPermission", which, key: k, value: v ? "granted" : "denied" });
          });
          if (!stopped) setPermSyncMsgByWhich((prev) => ({ ...prev, [which]: "Synced from helper." }));
        } catch {
          // ignore
        }
      };

      if (stateRef.current.step === "setup_source") await apply("source", SOURCE_HELPER_LOCAL_PORT);
      if (stateRef.current.step === "setup_target") await apply("target", TARGET_HELPER_LOCAL_PORT);
    };

    void tick();
    const timer = window.setInterval(() => void tick(), 1500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [isTauri, state.step, state.autoDetectDevices]);

  useEffect(() => {
    if (state.transfer.status !== "running") return;
    if (!simRef.current) return;
    if (transferTimer.current !== null) return;
    transferTimer.current = window.setInterval(() => {
      const r = simRef.current!.tick();
      if ("kind" in r) {
        if (r.kind === "failed") dispatch({ type: "transferFailed", payload: { errorMessage: r.errorMessage, report: r.report } });
        else dispatch({ type: "transferFinished", payload: { report: r.report } });
        window.clearInterval(transferTimer.current!);
        transferTimer.current = null;
        return;
      }
      dispatch({
        type: "transferTick",
        payload: { overall: r.overall, phaseLabel: r.phase.label, phaseProgress: r.phaseProgress, etaSeconds: r.etaSeconds, logsDelta: r.logsDelta }
      });
    }, 200);
    return () => {
      if (transferTimer.current !== null) window.clearInterval(transferTimer.current);
      transferTimer.current = null;
    };
  }, [state.transfer.status]);

  const goPrev = () => {
    if (state.step === "select" && state.targetDeviceId.startsWith("disk:")) return dispatch({ type: "goto", step: "select_target" });
    if (state.step === "select_target" && state.sourceDeviceId.startsWith("file:")) return dispatch({ type: "goto", step: "select_source" });
    dispatch({ type: "goto", step: steps[Math.max(0, idx - 1)]!.id });
  };
  const goNext = () => {
    if (state.step === "select_target" && state.targetDeviceId.startsWith("disk:")) return dispatch({ type: "goto", step: "select" });
    if (state.step === "setup_source" && state.sourceDeviceId.startsWith("file:")) return dispatch({ type: "goto", step: "select_target" });
    if (state.step === "setup_target" && state.targetDeviceId.startsWith("disk:")) return dispatch({ type: "goto", step: "select" });
    dispatch({ type: "goto", step: steps[Math.min(steps.length - 1, idx + 1)]!.id });
  };

  const selectDevice = (which: "source" | "target", deviceId: string) => {
    dispatch({ type: "setDeviceId", which, deviceId });
    if (!deviceId) {
      dispatch({ type: "setDeviceStatus", which, status: "empty" });
      return;
    }
    if (!deviceId.startsWith("adb:")) {
      dispatch({ type: "setDeviceStatus", which, status: "connected" });
      return;
    }

    const serial = deviceId.slice("adb:".length);
    const adbDevice = adbLastDevices.find((d) => d.serial === serial);
    dispatch({ type: "setDeviceStatus", which, status: adbDevice ? adbStateToConnStatus(adbDevice.state) : "empty" });
  };

  const selectDeviceAndAdvance = (which: "source" | "target", deviceId: string) => {
    selectDevice(which, deviceId);
    dispatch({ type: "goto", step: which === "source" ? "setup_source" : "setup_target" });
  };

  const selectDiskTargetAndAdvance = (pickedRootDir: string) => {
    const deviceId = "disk:backup";
    setBackupRootDir(pickedRootDir);
    dispatch({ type: "setDeviceId", which: "target", deviceId });
    dispatch({ type: "setDeviceStatus", which: "target", status: "connected" });
    dispatch({ type: "setHelperReady", which: "target", ready: true });
    dispatch({ type: "goto", step: "select" });
  };

  const selectFolderSourceAndAdvance = (pickedRestoreDir: string) => {
    const deviceId = "file:backup";
    setRestoreDir(pickedRestoreDir);
    dispatch({ type: "setDeviceId", which: "source", deviceId });
    dispatch({ type: "setDeviceStatus", which: "source", status: "connected" });
    dispatch({ type: "setHelperReady", which: "source", ready: true });
    dispatch({ type: "goto", step: "select_target" });
  };

  const appendTransferLog = (log: TransferLog) => {
    transferLogsRef.current = [...transferLogsRef.current, log];
    dispatch({
      type: "transferTick",
      payload: {
        overall: stateRef.current.transfer.overall,
        phaseLabel: stateRef.current.transfer.phaseLabel,
        phaseProgress: stateRef.current.transfer.phaseProgress,
        etaSeconds: stateRef.current.transfer.etaSeconds,
        logsDelta: [log]
      }
    });
  };

  const setModuleProgress = (
    key: ModuleResult["key"],
    patch: Partial<{ status: "idle" | "running" | "done" | "skipped" | "failed"; done: number; total: number | null; current: string | null; note: string | null }>
  ) => {
    dispatch({ type: "transferModuleProgress", payload: { key, patch } });
  };

  const transferTick = (payload: { overall: number; phaseLabel: string; phaseProgress: number; etaSeconds?: number; message?: string }) => {
    const logsDelta: TransferLog[] = [];
    if (payload.message) {
      const log: TransferLog = { ts: Date.now(), level: "info", message: payload.message };
      transferLogsRef.current = [...transferLogsRef.current, log];
      logsDelta.push(log);
    }
    dispatch({
      type: "transferTick",
      payload: {
        overall: payload.overall,
        phaseLabel: payload.phaseLabel,
        phaseProgress: payload.phaseProgress,
        etaSeconds: payload.etaSeconds ?? 0,
        logsDelta
      }
    });
  };

  const createBaseReport = (outcome: TransferReport["outcome"], modules: ModuleResult[]): TransferReport => ({
    createdAtIso: new Date().toISOString(),
    source: sourceSlot,
    target: targetSlot,
    verifyHashes: stateRef.current.verify,
    outcome,
    modules,
    logs: transferLogsRef.current
  });

  const runRealTransfer = async () => {
    if (!isTauri) throw new Error("Real transfer requires the desktop (Tauri) app.");
    if (transferAbortRef.current) throw new Error("Transfer already running.");

    const abort = new AbortController();
    transferAbortRef.current = abort;
    transferLogsRef.current = [...stateRef.current.transfer.logs];
    transferModuleResultsRef.current = [];

    const abortIfNeeded = () => {
      if (abort.signal.aborted) {
        const err = new Error("Canceled");
        (err as { code?: string }).code = "ABORT_ERR";
        throw err;
      }
    };

    const summarizeAdb = (text: string) => {
      const lines = text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) return null;
      return lines[lines.length - 1]!.slice(0, 240);
    };

    const joinPathMany = (base: string, ...parts: string[]) =>
      parts.reduce((acc, p) => (acc.endsWith("/") ? `${acc}${p}` : `${acc}/${p}`), base);

    const basename = (p: string) => {
      const i = p.lastIndexOf("/");
      return i >= 0 ? p.slice(i + 1) : p;
    };

    const dirname = (p: string) => {
      const i = p.lastIndexOf("/");
      return i >= 0 ? p.slice(0, i) : "";
    };

    const listRemoteFiles = async (roots: string[], exts: Set<string>, moduleKey: ModuleResult["key"], label: string) => {
      const all: string[] = [];
      for (const root of roots) {
        abortIfNeeded();
        setModuleProgress(moduleKey, { status: "running", current: `Scanning ${root}…`, note: null });
        transferTick({ overall: stateRef.current.transfer.overall, phaseLabel: label, phaseProgress: stateRef.current.transfer.phaseProgress });

        // Use shell so missing roots don’t fail the whole command.
        const out = await adbShell(stateRef.current.sourceDeviceId, ["sh", "-c", `find ${root} -type f 2>/dev/null || true`], 120);
        const lines = out
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l.startsWith("/") && l.length > root.length + 1);
        for (const p of lines) {
          const lower = p.toLowerCase();
          const dot = lower.lastIndexOf(".");
          const ext = dot >= 0 ? lower.slice(dot + 1) : "";
          if (!exts.has(ext)) continue;
          if (lower.includes("/android/data/")) continue;
          if (lower.includes("/.thumbnails/")) continue;
          all.push(p);
        }
      }
      // Dedupe while keeping order.
      const seen = new Set<string>();
      const uniq: string[] = [];
      for (const p of all) {
        if (seen.has(p)) continue;
        seen.add(p);
        uniq.push(p);
      }
      appendTransferLog({ ts: Date.now(), level: "info", message: `${label}: Found ${uniq.length.toLocaleString()} files on source.` });
      return uniq;
    };

    const pullFiles = async (
      files: string[],
      localBase: string,
      moduleKey: ModuleResult["key"],
      label: string,
      overallFrom: number,
      overallTo: number
    ): Promise<{ copied: number; failed: number }> => {
      await mkdirAll(localBase);
      setModuleProgress(moduleKey, { total: files.length, done: 0, current: null, note: files.length ? "Copying files…" : "No files found." });
      if (files.length === 0) return { copied: 0, failed: 0 };

      let copied = 0;
      let failed = 0;
      for (let i = 0; i < files.length; i += 1) {
        abortIfNeeded();
        const remote = files[i]!;
        const rel = remote.startsWith("/sdcard/") ? remote.slice("/sdcard/".length) : remote.replace(/^\//, "");
        const local = joinPathMany(localBase, rel);
        setModuleProgress(moduleKey, { done: i, current: basename(remote) });

        const frac = (i + 1) / files.length;
        transferTick({
          overall: overallFrom + (overallTo - overallFrom) * frac,
          phaseLabel: label,
          phaseProgress: Math.max(0.05, Math.min(0.95, frac))
        });

        try {
          await adbPull(stateRef.current.sourceDeviceId, remote, local, 8 * 60 * 60);
          copied += 1;
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          appendTransferLog({ ts: Date.now(), level: "warn", message: `${label}: Skipped ${remote} — ${msg}` });
          failed += 1;
        }
        setModuleProgress(moduleKey, { done: i + 1 });
      }
      setModuleProgress(moduleKey, { current: null, note: `Copied ${copied.toLocaleString()} files.` });
      return { copied, failed };
    };

    const pushFiles = async (
      localBase: string,
      remoteBase: string,
      filesRel: string[],
      moduleKey: ModuleResult["key"],
      label: string,
      overallFrom: number,
      overallTo: number
    ) => {
      const created = new Set<string>();
      setModuleProgress(moduleKey, { current: "Preparing target folders…", note: remoteBase });
      await adbShell(stateRef.current.targetDeviceId, ["mkdir", "-p", remoteBase], 10);
      created.add(remoteBase);

      for (let i = 0; i < filesRel.length; i += 1) {
        abortIfNeeded();
        const rel = filesRel[i]!;
        const local = joinPathMany(localBase, rel);
        const remote = joinPathMany(remoteBase, rel);
        const rdir = dirname(remote);
        if (rdir && !created.has(rdir)) {
          await adbShell(stateRef.current.targetDeviceId, ["mkdir", "-p", rdir], 10);
          created.add(rdir);
        }

        setModuleProgress(moduleKey, { current: basename(rel), done: i, total: filesRel.length, note: "Pushing files…" });
        const frac = (i + 1) / filesRel.length;
        transferTick({
          overall: overallFrom + (overallTo - overallFrom) * frac,
          phaseLabel: label,
          phaseProgress: Math.max(0.05, Math.min(0.95, frac))
        });

        try {
          await adbPush(stateRef.current.targetDeviceId, local, remote, 8 * 60 * 60);
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          appendTransferLog({ ts: Date.now(), level: "warn", message: `${label}: Skipped push ${rel} — ${msg}` });
        }
        setModuleProgress(moduleKey, { done: i + 1 });
      }
      setModuleProgress(moduleKey, { current: null, note: `Pushed to ${remoteBase}` });
    };

    const pullDirChunked = async (
      moduleKey: ModuleResult["key"],
      remoteDir: string,
      localDir: string,
      overallFrom: number,
      overallTo: number,
      label: string
    ) => {
      abortIfNeeded();
      await mkdirAll(localDir);

      transferTick({
        overall: overallFrom,
        phaseLabel: label,
        phaseProgress: 0.05,
        message: `Listing ${remoteDir}…`
      });
      setModuleProgress(moduleKey, { status: "running", current: `Listing ${remoteDir}`, note: null });

      let entries: string[] | null = null;
      try {
        const out = await adbShell(stateRef.current.sourceDeviceId, ["ls", "-1A", remoteDir], 10);
        const lines = out
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l.length > 0 && l !== "." && l !== ".." && !l.startsWith("ls:") && !l.startsWith("adb:") && !l.startsWith("error:"));
        entries = lines.length > 0 ? lines : null;
      } catch {
        entries = null;
      }

      if (!entries) {
        transferTick({
          overall: overallFrom + (overallTo - overallFrom) * 0.15,
          phaseLabel: label,
          phaseProgress: 0.2,
          message: `Pulling ${remoteDir}…`
        });
        setModuleProgress(moduleKey, { current: `Pulling ${remoteDir}`, total: null, done: 0, note: "Copying…" });
        const out = await adbPull(stateRef.current.sourceDeviceId, remoteDir, localDir, 8 * 60 * 60);
        const tail = summarizeAdb(out);
        if (tail) appendTransferLog({ ts: Date.now(), level: "info", message: `adb pull: ${tail}` });
        transferTick({ overall: overallTo, phaseLabel: label, phaseProgress: 0.95, message: `Pulled ${remoteDir}.` });
        setModuleProgress(moduleKey, { current: null, note: `Pulled ${remoteDir}`, done: 1, total: 1 });
        return;
      }

      const total = entries.length;
      setModuleProgress(moduleKey, { total, done: 0, note: `Found ${total} items in ${remoteDir}` });
      for (let i = 0; i < entries.length; i += 1) {
        abortIfNeeded();
        const entry = entries[i]!;
        const remote = `${remoteDir}/${entry}`;
        const local = joinPath(localDir, entry);
        const frac = total <= 1 ? 1 : i / (total - 1);
        const overall = overallFrom + (overallTo - overallFrom) * frac;

        transferTick({
          overall,
          phaseLabel: label,
          phaseProgress: Math.max(0.05, Math.min(0.95, frac)),
          message: `Pulling ${remoteDir} (${i + 1}/${total}): ${entry}`
        });
        setModuleProgress(moduleKey, { done: i, current: `${entry}` });

        try {
          const out = await adbPull(stateRef.current.sourceDeviceId, remote, local, 8 * 60 * 60);
          const tail = summarizeAdb(out);
          if (tail) appendTransferLog({ ts: Date.now(), level: "info", message: `adb pull: ${tail}` });
          setModuleProgress(moduleKey, { done: i + 1 });
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          const missing = msg.includes("failed to stat remote object") || msg.includes("No such file") || msg.includes("does not exist");
          if (missing && i === 0) {
            appendTransferLog({ ts: Date.now(), level: "warn", message: `${label}: Directory listing looked wrong; falling back to pulling ${remoteDir} as a whole…` });
            setModuleProgress(moduleKey, { current: `Pulling ${remoteDir}`, total: null, done: 0, note: "Fallback mode…" });
            const out = await adbPull(stateRef.current.sourceDeviceId, remoteDir, localDir, 8 * 60 * 60);
            const tail = summarizeAdb(out);
            if (tail) appendTransferLog({ ts: Date.now(), level: "info", message: `adb pull: ${tail}` });
            transferTick({ overall: overallTo, phaseLabel: label, phaseProgress: 0.95, message: `Pulled ${remoteDir}.` });
            setModuleProgress(moduleKey, { current: null, note: `Pulled ${remoteDir}`, done: 1, total: 1 });
            return;
          }
          appendTransferLog({ ts: Date.now(), level: missing ? "warn" : "error", message: `${label}: Skipped ${remote} — ${msg}` });
          setModuleProgress(moduleKey, { note: missing ? `Skipped ${entry}` : `Failed on ${entry}` });
          if (!missing) throw e;
        }
      }

      transferTick({ overall: overallTo, phaseLabel: label, phaseProgress: 0.95, message: `Pulled ${remoteDir}.` });
      setModuleProgress(moduleKey, { current: null, note: `Pulled ${remoteDir}`, done: total });
    };

    const pushDirChunked = async (moduleKey: ModuleResult["key"], localDir: string, remoteDir: string, overallFrom: number, overallTo: number, label: string) => {
      abortIfNeeded();
      transferTick({ overall: overallFrom, phaseLabel: label, phaseProgress: 0.2, message: `Preparing target folder ${remoteDir}…` });
      setModuleProgress(moduleKey, { status: "running", current: "Preparing target folder…", note: remoteDir });
      await adbShell(stateRef.current.targetDeviceId, ["mkdir", "-p", remoteDir], 10);
      abortIfNeeded();

      transferTick({ overall: overallFrom + (overallTo - overallFrom) * 0.15, phaseLabel: label, phaseProgress: 0.35, message: `Pushing ${label.toLowerCase()}…` });
      setModuleProgress(moduleKey, { current: "Pushing…" });
      const out = await adbPush(stateRef.current.targetDeviceId, localDir, remoteDir, 8 * 60 * 60);
      const tail = summarizeAdb(out);
      if (tail) appendTransferLog({ ts: Date.now(), level: "info", message: `adb push: ${tail}` });
      transferTick({ overall: overallTo, phaseLabel: label, phaseProgress: 0.95, message: `Pushed to ${remoteDir}.` });
      setModuleProgress(moduleKey, { current: null, note: `Pushed to ${remoteDir}` });
    };

    const enabled = stateRef.current.modules.filter((m) => m.enabled);
    if (enabled.length === 0) throw new Error("Select at least one category.");

    dispatch({ type: "startTransfer" });
    simRef.current = null;

    try {
      transferTick({ overall: 0.03, phaseLabel: "Preparing", phaseProgress: 0.1, message: "Preparing transfer…" });
      abortIfNeeded();

      const sourceId = stateRef.current.sourceDeviceId;
      const targetId = stateRef.current.targetDeviceId;

      const safeIso = new Date().toISOString().replaceAll(":", "-");
      const isDiskTarget = targetId.startsWith("disk:");
      const isFileSource = sourceId.startsWith("file:");
      const outDir = isDiskTarget ? joinPath(backupRootDir ?? "", `phone-transfer-backup-${safeIso}`) : null;

      if (isDiskTarget) {
        if (!backupRootDir) throw new Error("Choose a backup destination folder.");
        await mkdirAll(outDir!);
        await writeTextFile(
          joinPath(outDir!, "manifest.json"),
          JSON.stringify(
            {
              schemaVersion: 1,
              createdAt: Date.now(),
              modules: enabled.map((m) => m.key),
              sourceDeviceId: sourceId
            },
            null,
            2
          )
        );
      }
      if (isFileSource && !restoreDir) throw new Error("Choose a backup folder to restore from.");

      const temp = await tempDir();
      const stagingRoot = joinPath(temp, `phone-transfer-staging-${safeIso}`);

      const moduleChunk = enabled.length > 0 ? 0.85 / enabled.length : 0.85;
      let baseOverall = 0.08;

      const recordModule = (key: ModuleResult["key"], label: string, status: ModuleResult["status"], details: string) => {
        transferModuleResultsRef.current = [...transferModuleResultsRef.current, { key, label, status, details }];
        setModuleProgress(key, {
          status: status === "transferred" ? "done" : status === "failed" ? "failed" : "skipped",
          note: details
        });
      };

      for (const mod of enabled) {
        abortIfNeeded();
        transferTick({ overall: baseOverall, phaseLabel: mod.label, phaseProgress: 0.05, message: `${mod.label}: starting…` });
        setModuleProgress(mod.key, { status: "running", done: 0, total: null, current: "Starting…", note: null });

        try {
          if (mod.key === "contacts") {
            transferTick({ overall: baseOverall + moduleChunk * 0.15, phaseLabel: mod.label, phaseProgress: 0.2, message: "Reading contacts from source…" });
            setModuleProgress(mod.key, { current: "Reading from source…" });

            let contactsJsonText: string;
            if (sourceId.startsWith("adb:")) {
              if (!stateRef.current.sourceHelperReady) throw new Error("Source helper app is not ready.");
              const h = await helperHealthCheck(SOURCE_HELPER_LOCAL_PORT);
              if (!h.ok) throw new Error("Source helper API not reachable. Go back and re-run helper setup (service + port forward).");
              const exp = await helperExportContacts(SOURCE_HELPER_LOCAL_PORT);
              if (!exp.ok || !exp.runAsPath) throw new Error(exp.error ?? "Export contacts failed.");
              if (typeof exp.count === "number") setModuleProgress(mod.key, { total: exp.count, note: `Found ${exp.count.toLocaleString()} contacts` });
              contactsJsonText = await adbRunAsCat(sourceId, exp.runAsPath);
            } else if (isFileSource) {
              const p = joinPath(restoreDir!, "contacts.json");
              contactsJsonText = await readTextFile(p);
            } else {
              await sleep(200);
              contactsJsonText = JSON.stringify(
                { createdAt: Date.now(), count: 2, contacts: [{ id: "demo-1", displayName: "Demo Contact 1" }, { id: "demo-2", displayName: "Demo Contact 2" }] },
                null,
                2
              );
            }

            abortIfNeeded();
            transferTick({ overall: baseOverall + moduleChunk * 0.55, phaseLabel: mod.label, phaseProgress: 0.65, message: "Writing contacts to target…" });
            setModuleProgress(mod.key, { current: "Writing to target…" });

            if (targetId.startsWith("adb:")) {
              if (!stateRef.current.targetHelperReady) throw new Error("Target helper app is not ready.");
              const h = await helperHealthCheck(TARGET_HELPER_LOCAL_PORT);
              if (!h.ok) throw new Error("Target helper API not reachable. Go back and re-run helper setup (service + port forward).");
              const imp = await helperImportContacts(TARGET_HELPER_LOCAL_PORT, contactsJsonText);
              if (!imp.ok) throw new Error(imp.error ?? "Import contacts failed.");
              setModuleProgress(mod.key, { done: (imp.inserted ?? 0) + (imp.skipped ?? 0) });
              recordModule(mod.key, mod.label, "transferred", `Inserted ${imp.inserted ?? "?"}, skipped ${imp.skipped ?? "?"}.`);
              transferTick({
                overall: baseOverall + moduleChunk * 0.9,
                phaseLabel: mod.label,
                phaseProgress: 0.95,
                message: `Imported contacts (inserted ${imp.inserted ?? "?"}, skipped ${imp.skipped ?? "?"}).`
              });
            } else if (isDiskTarget) {
              const outPath = joinPath(outDir!, "contacts.json");
              await writeTextFile(outPath, contactsJsonText);
              setModuleProgress(mod.key, { done: 1, total: 1 });
              recordModule(mod.key, mod.label, "transferred", `Saved to ${outPath}.`);
              transferTick({ overall: baseOverall + moduleChunk * 0.9, phaseLabel: mod.label, phaseProgress: 0.95, message: `Saved contacts to ${outPath}.` });
            } else {
              await sleep(250);
              setModuleProgress(mod.key, { done: 1, total: 1 });
              recordModule(mod.key, mod.label, "transferred", "Demo write (simulated).");
            }
          } else if (mod.key === "sms") {
            if (sourceId.startsWith("adb:") && isDiskTarget) {
              transferTick({ overall: baseOverall + moduleChunk * 0.25, phaseLabel: mod.label, phaseProgress: 0.3, message: "Exporting SMS from source…" });
              setModuleProgress(mod.key, { current: "Exporting from source…" });
              if (!stateRef.current.sourceHelperReady) throw new Error("Source helper app is not ready.");
              const h = await helperHealthCheck(SOURCE_HELPER_LOCAL_PORT);
              if (!h.ok) throw new Error("Source helper API not reachable. Go back and re-run helper setup (service + port forward).");
              const exp = await helperExportSms(SOURCE_HELPER_LOCAL_PORT);
              if (!exp.ok || !exp.runAsPath) throw new Error(exp.error ?? "Export SMS failed.");
              if (typeof exp.count === "number") setModuleProgress(mod.key, { total: exp.count, note: `Found ${exp.count.toLocaleString()} messages` });
              const smsJson = await adbRunAsCat(sourceId, exp.runAsPath);
              const outPath = joinPath(outDir!, "sms.json");
              await writeTextFile(outPath, smsJson);
              setModuleProgress(mod.key, { done: exp.count ?? 1, current: null });
              recordModule(mod.key, mod.label, "transferred", `Saved to ${outPath}.`);
              transferTick({ overall: baseOverall + moduleChunk * 0.9, phaseLabel: mod.label, phaseProgress: 0.95, message: `Saved SMS to ${outPath}.` });
            } else if (sourceId.startsWith("adb:") && targetId.startsWith("adb:")) {
              recordModule(mod.key, mod.label, "skipped", "SMS transfer to a phone is not implemented yet.");
            } else if (isFileSource && targetId.startsWith("adb:")) {
              recordModule(mod.key, mod.label, "skipped", "SMS restore to a phone is not implemented yet.");
            } else {
              recordModule(mod.key, mod.label, "skipped", "SMS backup/restore currently supported only for Phone → Disk.");
            }
          } else if (mod.key === "photos" || mod.key === "videos" || mod.key === "music") {
            const remotePaths =
              mod.key === "photos"
                ? ["/sdcard/DCIM", "/sdcard/Pictures"]
                : mod.key === "videos"
                  ? ["/sdcard/Movies"]
                  : ["/sdcard/Music"];

            const localBase = isDiskTarget ? joinPath(outDir!, mod.key) : isFileSource ? joinPath(restoreDir!, mod.key) : joinPath(stagingRoot, mod.key);
            const remoteBaseParent =
              mod.key === "photos"
                ? "/sdcard/Pictures/PhoneTransfer"
                : mod.key === "videos"
                  ? "/sdcard/Movies/PhoneTransfer"
                  : "/sdcard/Music/PhoneTransfer";

            const exts =
              mod.key === "photos"
                ? new Set(["jpg", "jpeg", "png", "webp", "heic", "heif", "gif", "bmp", "dng"])
                : mod.key === "videos"
                  ? new Set(["mp4", "m4v", "mov", "mkv", "webm", "3gp"])
                  : new Set(["mp3", "m4a", "aac", "flac", "ogg", "wav", "opus"]);

            if (sourceId.startsWith("adb:") && (targetId.startsWith("adb:") || isDiskTarget)) {
              // File-based progress: enumerate files and pull them individually.
              transferTick({ overall: baseOverall + moduleChunk * 0.12, phaseLabel: mod.label, phaseProgress: 0.15, message: `Scanning ${mod.label.toLowerCase()} files…` });
              const files = await listRemoteFiles(remotePaths, exts, mod.key, mod.label);
              setModuleProgress(mod.key, { total: files.length, done: 0, current: null, note: `Found ${files.length.toLocaleString()} files` });
              const pulled = await pullFiles(files, localBase, mod.key, mod.label, baseOverall + moduleChunk * 0.18, baseOverall + moduleChunk * 0.72);
              if (files.length > 0 && pulled.copied === 0) {
                throw new Error("No files could be copied from the source. Check USB connection and that ADB can access /sdcard.");
              }
            } else if (isFileSource) {
              // Using a restore folder, expect localBase to exist.
              const ok = await pathExists(localBase);
              if (!ok) throw new Error(`Missing backup folder: ${localBase}`);
            } else {
              // Demo source.
              await mkdirAll(localBase);
              await writeTextFile(joinPath(localBase, "README.txt"), `Demo ${mod.label} placeholder.\n`);
            }

            abortIfNeeded();
            if (isDiskTarget) {
              setModuleProgress(mod.key, { status: "done", current: null, note: `Saved under ${localBase}` });
              recordModule(mod.key, mod.label, "transferred", `Saved under ${localBase}.`);
            } else if (targetId.startsWith("adb:")) {
              // Push to target (file-based, using the same relative layout as pulled/backup).
              transferTick({ overall: baseOverall + moduleChunk * 0.76, phaseLabel: mod.label, phaseProgress: 0.78, message: `Preparing ${mod.label.toLowerCase()} restore…` });

              // Enumerate local relative files using the original remote-style paths we pulled:
              // we stored them under localBase/<relative-from-sdcard>.
              // Since we don’t have a native file-walk yet, use a conservative push:
              // - If coming from a backup folder, use adb push folder as before.
              if (isFileSource || !sourceId.startsWith("adb:")) {
                transferTick({ overall: baseOverall + moduleChunk * 0.8, phaseLabel: mod.label, phaseProgress: 0.85, message: `Pushing ${mod.label.toLowerCase()} folder…` });
                await adbShell(targetId, ["mkdir", "-p", remoteBaseParent], 10);
                const out = await adbPush(targetId, localBase, remoteBaseParent, 8 * 60 * 60);
                const tail = summarizeAdb(out);
                if (tail) appendTransferLog({ ts: Date.now(), level: "info", message: `adb push: ${tail}` });
              } else {
                // For phone→phone staging, fall back to folder push (still OK; per-file progress is on the pull side).
                transferTick({ overall: baseOverall + moduleChunk * 0.8, phaseLabel: mod.label, phaseProgress: 0.85, message: `Pushing ${mod.label.toLowerCase()} folder…` });
                await adbShell(targetId, ["mkdir", "-p", remoteBaseParent], 10);
                const out = await adbPush(targetId, localBase, remoteBaseParent, 8 * 60 * 60);
                const tail = summarizeAdb(out);
                if (tail) appendTransferLog({ ts: Date.now(), level: "info", message: `adb push: ${tail}` });
              }

              recordModule(mod.key, mod.label, "transferred", `Pushed to ${remoteBaseParent}/${mod.key}.`);
            } else {
              setModuleProgress(mod.key, { status: "done", current: null, note: "Demo write (simulated)." });
              recordModule(mod.key, mod.label, "transferred", "Demo write (simulated).");
            }
          } else {
            recordModule(mod.key, mod.label, "skipped", "Not implemented yet.");
          }
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          setModuleProgress(mod.key, { status: "failed", current: null, note: msg });
          recordModule(mod.key, mod.label, "failed", msg);
          appendTransferLog({ ts: Date.now(), level: "error", message: `${mod.label}: ${msg}` });
        }

        baseOverall += moduleChunk;
      }

      abortIfNeeded();
      transferTick({ overall: 0.92, phaseLabel: "Finalizing", phaseProgress: 0.5, message: "Finalizing…" });
      await sleep(250);

      const modules = transferModuleResultsRef.current;
      const anyFailed = modules.some((m) => m.status === "failed");
      const anySkipped = modules.some((m) => m.status === "skipped");
      const outcome: TransferReport["outcome"] = anyFailed || anySkipped ? (modules.every((m) => m.status !== "transferred") ? "failed" : "partial") : "success";

      const report = createBaseReport(outcome, modules);
      dispatch({ type: "transferFinished", payload: { report } });
    } catch (e: unknown) {
      const isAbort = e instanceof Error && (e as { code?: string }).code === "ABORT_ERR";
      const message = e instanceof Error ? e.message : String(e);
      const errorLog: TransferLog = { ts: Date.now(), level: isAbort ? "warn" : "error", message: isAbort ? "Canceled by user." : message };
      transferLogsRef.current = [...transferLogsRef.current, errorLog];
      const report = createBaseReport(isAbort ? "canceled" : "failed", transferModuleResultsRef.current);
      if (isAbort) dispatch({ type: "cancelTransfer", payload: { report } });
      else dispatch({ type: "transferFailed", payload: { errorMessage: message, report } });
    } finally {
      transferAbortRef.current = null;
    }
  };

  const startTransfer = () => {
    if (!isTauri) {
      dispatch({ type: "startTransfer" });
      simRef.current = createTransferSimulator({
        seed: seed + 1234,
        source: sourceSlot,
        target: targetSlot,
        verifyHashes: state.verify,
        modules: state.modules,
        logs: state.transfer.logs
      });
      return;
    }

    void runRealTransfer();
  };

  const cancelTransfer = () => {
    if (transferAbortRef.current) {
      appendTransferLog({ ts: Date.now(), level: "warn", message: "Cancel requested…" });
      transferAbortRef.current.abort();
      return;
    }
    if (!simRef.current) return;
    const r = simRef.current.cancel();
    if (r.kind === "finished") dispatch({ type: "cancelTransfer", payload: { report: r.report } });
  };

  const downloadReport = () => {
    const report = state.transfer.report;
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `phone-transfer-report-${new Date().toISOString().replaceAll(":", "-")}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const stepContent = (
    <>
      {state.step === "welcome" ? <WelcomeScreen onStart={() => dispatch({ type: "goto", step: "select_source" })} /> : null}

      {state.step === "select_source" ? (
        <>
          <DevicePicker
            title="Select the source phone"
            devices={pickerDevices}
            selectedId={state.sourceDeviceId}
            onSelect={(id) => selectDeviceAndAdvance("source", id)}
            emptyHint={adbScanning ? "Scanning for connected phones…" : "Connect the phone you’re transferring from."}
            extras={
              <button
                type="button"
                onClick={async () => {
                  if (!isTauri) return;
                  const dir = await pickFolder();
                  if (!dir) return;
                  selectFolderSourceAndAdvance(dir);
                }}
                className="w-full overflow-hidden rounded-2xl bg-white text-left ring-1 ring-slate-200/70 transition hover:ring-slate-300/70"
              >
                <div className="bg-slate-50 px-6 py-6 ring-1 ring-inset ring-slate-200/60">
                  <div className="flex items-start justify-between gap-3">
                    <div className="text-xs font-semibold text-slate-500">Backup</div>
                    <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-200/70">Restore</span>
                  </div>
                  <div className="mt-4 grid place-items-center">
                    <div className="grid h-20 w-20 place-items-center rounded-3xl bg-white ring-1 ring-slate-200/70">
                      <LogoMark />
                    </div>
                  </div>
                </div>
                <div className="px-6 pb-6 pt-5">
                  <div className="truncate text-sm font-semibold text-slate-900">Restore from a backup folder</div>
                  <div className="mt-1 text-xs text-slate-600">Choose a folder like `phone-transfer-backup-…`.</div>
                  {state.sourceDeviceId.startsWith("file:") && restoreDir ? (
                    <div className="mt-2 truncate text-xs text-slate-500">Selected: {restoreDir}</div>
                  ) : null}
                </div>
              </button>
            }
          />
          <TipRow>
            <Tip>Keep the phone unlocked.</Tip>
            <Tip>Approve the USB debugging prompt.</Tip>
          </TipRow>
        </>
      ) : null}

      {state.step === "setup_source" ? (
        <div className="space-y-6">
          <SimpleSetupCard
            title="Source phone"
            device={sourceDevice}
            connected={state.sourceStatus === "connected"}
            helperBusy={helperAutoBusyByWhich.source}
            helperReady={state.sourceHelperReady}
            helperMsg={helperMsgByWhich.source}
            helperHealth={helperHealthByWhich.source}
            onRetry={() => {
              dispatch({ type: "setHelperReady", which: "source", ready: false });
              setHelperHealthByWhich((prev) => ({ ...prev, source: null }));
              setHelperMsgByWhich((prev) => ({ ...prev, source: "Retrying setup…" }));
              helperAutoSetupAttemptForDeviceRef.current.source = null;
              setHelperAutoRetrySeq((prev) => ({ ...prev, source: prev.source + 1 }));
            }}
            advanced={
              isTauri && state.sourceStatus === "connected" && state.sourceDeviceId.startsWith("adb:") ? (
                <HelperControls
                  title="Advanced helper controls"
                  enabled
                  deviceId={state.sourceDeviceId}
                  localPort={SOURCE_HELPER_LOCAL_PORT}
                  externalBusy={helperAutoBusyByWhich.source}
                  onMessage={(m) => setHelperMsgByWhich((prev) => ({ ...prev, source: m }))}
                  onHealth={(h) => {
                    setHelperHealthByWhich((prev) => ({ ...prev, source: h }));
                    if (h?.ok) dispatch({ type: "setHelperReady", which: "source", ready: true });
                  }}
                />
              ) : null
            }
          />
        </div>
      ) : null}

      {state.step === "select_target" ? (
        <>
          <DevicePicker
            title="Select the target phone"
            devices={pickerDevices.filter((d) => d.info.id !== state.sourceDeviceId)}
            selectedId={state.targetDeviceId}
            onSelect={(id) => selectDeviceAndAdvance("target", id)}
            emptyHint={adbScanning ? "Scanning for connected phones…" : "Connect the phone you’re transferring to."}
            extras={
              <button
                type="button"
                onClick={async () => {
                  if (!isTauri) return;
                  const dir = await pickFolder();
                  if (!dir) return;
                  selectDiskTargetAndAdvance(dir);
                }}
                className="w-full overflow-hidden rounded-2xl bg-white text-left ring-1 ring-slate-200/70 transition hover:ring-slate-300/70"
              >
                <div className="bg-slate-50 px-6 py-6 ring-1 ring-inset ring-slate-200/60">
                  <div className="flex items-start justify-between gap-3">
                    <div className="text-xs font-semibold text-slate-500">Backup</div>
                    <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-200/70">Disk</span>
                  </div>
                  <div className="mt-4 grid place-items-center">
                    <div className="grid h-20 w-20 place-items-center rounded-3xl bg-white ring-1 ring-slate-200/70">
                      <LogoMark />
                    </div>
                  </div>
                </div>
                <div className="px-6 pb-6 pt-5">
                  <div className="truncate text-sm font-semibold text-slate-900">Save a backup to this computer</div>
                  <div className="mt-1 text-xs text-slate-600">Export contacts to a folder instead of restoring to a phone.</div>
                  {state.targetDeviceId.startsWith("disk:") && backupRootDir ? (
                    <div className="mt-2 truncate text-xs text-slate-500">Selected: {backupRootDir}</div>
                  ) : null}
                </div>
              </button>
            }
          />
          <TipRow>
            <Tip>Keep the phone unlocked.</Tip>
            <Tip>Approve the USB debugging prompt.</Tip>
          </TipRow>
        </>
      ) : null}

      {state.step === "setup_target" ? (
        <div className="space-y-6">
          <SimpleSetupCard
            title="Target phone"
            device={targetDevice}
            connected={state.targetStatus === "connected"}
            helperBusy={helperAutoBusyByWhich.target}
            helperReady={state.targetHelperReady}
            helperMsg={helperMsgByWhich.target}
            helperHealth={helperHealthByWhich.target}
            onRetry={() => {
              dispatch({ type: "setHelperReady", which: "target", ready: false });
              setHelperHealthByWhich((prev) => ({ ...prev, target: null }));
              setHelperMsgByWhich((prev) => ({ ...prev, target: "Retrying setup…" }));
              helperAutoSetupAttemptForDeviceRef.current.target = null;
              setHelperAutoRetrySeq((prev) => ({ ...prev, target: prev.target + 1 }));
            }}
            advanced={
              isTauri && state.targetStatus === "connected" && state.targetDeviceId.startsWith("adb:") ? (
                <HelperControls
                  title="Advanced helper controls"
                  enabled
                  deviceId={state.targetDeviceId}
                  localPort={TARGET_HELPER_LOCAL_PORT}
                  externalBusy={helperAutoBusyByWhich.target}
                  onMessage={(m) => setHelperMsgByWhich((prev) => ({ ...prev, target: m }))}
                  onHealth={(h) => {
                    setHelperHealthByWhich((prev) => ({ ...prev, target: h }));
                    if (h?.ok) dispatch({ type: "setHelperReady", which: "target", ready: true });
                  }}
                />
              ) : null
            }
          />
        </div>
      ) : null}

      {state.step === "select" ? (
        <div className="grid gap-4">
          {isTauri && state.sourceDeviceId.startsWith("adb:") ? (
            <div className="rounded-2xl bg-white p-6 ring-1 ring-slate-200/70">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900">Source data</div>
                  <div className="mt-1 text-sm text-slate-600">
                    {sourceCountsMsg ?? sourceCounts ? "Showing what’s on the source phone (best-effort)." : "Connect and set up the source helper to see counts."}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  disabled={!state.sourceHelperReady}
                  onClick={async () => {
                    setSourceCountsMsg("Refreshing…");
                    try {
                      const r = await helperGetCounts(SOURCE_HELPER_LOCAL_PORT);
                      if (!r.ok) throw new Error(r.bodyText ?? "Failed to fetch counts.");
                      setSourceCounts(r.counts ?? null);
                      setSourceCountsMsg(null);
                    } catch (e: unknown) {
                      setSourceCounts(null);
                      setSourceCountsMsg(e instanceof Error ? e.message : String(e));
                    }
                  }}
                >
                  Refresh
                </Button>
              </div>
              {sourceCounts ? (
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200/70">
                    <div className="text-[11px] font-semibold text-slate-500">Photos</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">{typeof sourceCounts.photos === "number" ? sourceCounts.photos.toLocaleString() : "—"}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200/70">
                    <div className="text-[11px] font-semibold text-slate-500">Videos</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">{typeof sourceCounts.videos === "number" ? sourceCounts.videos.toLocaleString() : "—"}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200/70">
                    <div className="text-[11px] font-semibold text-slate-500">Music</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">{typeof sourceCounts.music === "number" ? sourceCounts.music.toLocaleString() : "—"}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200/70">
                    <div className="text-[11px] font-semibold text-slate-500">Contacts</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">{typeof sourceCounts.contacts === "number" ? sourceCounts.contacts.toLocaleString() : "—"}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200/70">
                    <div className="text-[11px] font-semibold text-slate-500">SMS</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">{typeof sourceCounts.sms === "number" ? sourceCounts.sms.toLocaleString() : "—"}</div>
                  </div>
                </div>
              ) : sourceCountsMsg ? (
                <div className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700 ring-1 ring-slate-200/70">{sourceCountsMsg}</div>
              ) : null}
            </div>
          ) : null}
          {state.modules.map((m) => (
            <ToggleRow
              key={m.key}
              checked={m.enabled}
              onChange={() => dispatch({ type: "toggleModule", key: m.key })}
              label={m.label}
              description={(() => {
                const byKey: Record<string, number | null | undefined> = {
                  photos: sourceCounts?.photos,
                  videos: sourceCounts?.videos,
                  music: sourceCounts?.music,
                  contacts: sourceCounts?.contacts,
                  sms: sourceCounts?.sms
                };
                const actual = byKey[m.key];
                if (typeof actual === "number") return `${actual.toLocaleString()} on source • ~${m.estimatedSizeGb.toFixed(1)} GB`;
                return `~${m.estimatedItems.toLocaleString()} items • ~${m.estimatedSizeGb.toFixed(1)} GB`;
              })()}
            />
          ))}
          <div className="rounded-2xl bg-slate-50 px-5 py-4 ring-1 ring-slate-200/70">
            <div className="text-sm text-slate-700">
              Estimated selected size: <span className="font-semibold text-slate-900">{selectedSizeGb.toFixed(1)} GB</span>
            </div>
          </div>
        </div>
      ) : null}

      {state.step === "progress" ? (
        <div className="space-y-6">
          <div className="flex items-start justify-between gap-6">
            <div className="text-sm text-slate-600">Keep both devices connected during transfer.</div>
            {state.transfer.status === "idle" || state.transfer.status === "failed" || state.transfer.status === "completed" ? (
              <Button variant="primary" onClick={startTransfer}>
                Start
              </Button>
            ) : (
              <Button variant="danger" onClick={cancelTransfer}>
                Cancel
              </Button>
            )}
          </div>
          <div className="rounded-2xl bg-white p-6 ring-1 ring-slate-200/70">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm font-semibold text-slate-900">{state.transfer.phaseLabel}</div>
              <div className="text-xs font-semibold text-slate-500">
                {state.transfer.status === "running" ? etaLabel(state.transfer.etaSeconds) : state.transfer.status.toUpperCase()}
              </div>
            </div>
            <div className="mt-4">
              <Progress value={state.transfer.overall} />
            </div>
            <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(280px,360px)_1fr_minmax(280px,360px)]">
              <EndpointCard
                title="Source"
                device={sourceDevice}
                kind={state.sourceDeviceId.startsWith("file:") ? "folder" : "phone"}
                status={state.sourceDeviceId.startsWith("file:") ? "Backup folder" : state.sourceStatus === "connected" ? "Connected" : "Not connected"}
              />
              <div className="rounded-2xl bg-slate-50 p-5 ring-1 ring-slate-200/70">
                <div className="text-xs font-semibold text-slate-500">Progress</div>
                <div className="mt-2 space-y-3">
                  {state.modules
                    .filter((m) => m.enabled)
                    .map((m) => {
                      const mp = state.transfer.moduleProgress[m.key];
                      const total = mp?.total ?? null;
                      const done = mp?.done ?? 0;
                      const frac = total && total > 0 ? Math.min(1, done / total) : mp?.status === "done" ? 1 : 0;
                      const status = mp?.status ?? "idle";
                      const statusLabel =
                        status === "running" ? "Working" : status === "done" ? "Done" : status === "failed" ? "Blocked" : status === "skipped" ? "Skipped" : "Queued";
                      const tone =
                        status === "done" ? "text-emerald-700" : status === "failed" ? "text-rose-700" : status === "running" ? "text-slate-700" : "text-slate-500";
                      return (
                        <div key={m.key} className="rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200/70">
                          <div className="flex items-start justify-between gap-4">
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900">{m.label}</div>
                              <div className="mt-1 truncate text-xs text-slate-600">{mp?.current ?? mp?.note ?? "Waiting…"}</div>
                            </div>
                            <div className={`text-xs font-semibold ${tone}`}>{statusLabel}</div>
                          </div>
                          <div className="mt-3">
                            <Progress value={frac} />
                          </div>
                          <div className="mt-2 flex items-center justify-between text-[11px] font-semibold text-slate-500">
                            <div>{total ? `${total.toLocaleString()} on source` : "—"}</div>
                            <div>{total ? `${done.toLocaleString()} transferred` : status === "running" ? "Working…" : status === "done" ? "Done" : "—"}</div>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
              <EndpointCard
                title="Target"
                device={targetDevice}
                kind={state.targetDeviceId.startsWith("disk:") ? "folder" : "phone"}
                status={state.targetDeviceId.startsWith("disk:") ? "Backup folder" : state.targetStatus === "connected" ? "Connected" : "Not connected"}
              />
            </div>
          </div>
          {state.transfer.errorMessage ? (
            <div className="rounded-2xl border border-rose-200/70 bg-rose-50 px-5 py-4 text-sm text-rose-800">
              <div className="font-semibold">Transfer issue</div>
              <div className="mt-1">{state.transfer.errorMessage}</div>
            </div>
          ) : null}
          <details className="group">
            <summary className="cursor-pointer list-none rounded-xl px-2 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100">
              Advanced details
              <span className="ml-2 text-xs font-semibold text-slate-500">Logs</span>
            </summary>
            <div className="mt-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200/70">
              <LogPanel logs={state.transfer.logs} />
            </div>
          </details>
          <div className="flex justify-end">
            <Button variant="secondary" onClick={() => dispatch({ type: "goto", step: "results" })} disabled={!state.transfer.report}>
              View results
            </Button>
          </div>
        </div>
      ) : null}

      {state.step === "results" ? (
        <div className="space-y-6">
          {state.transfer.report ? <ResultsPanel report={state.transfer.report} /> : <div className="text-sm text-slate-600">No report yet.</div>}
          <ToggleRow
            checked={state.removeHelperAfter}
            onChange={() => dispatch({ type: "toggleRemoveHelperAfter" })}
            label="Remove helper app from both phones"
            description="Recommended after a successful transfer."
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={downloadReport} disabled={!state.transfer.report}>
              Save report
            </Button>
            <Button variant="primary" onClick={() => dispatch({ type: "reset" })}>
              Start over
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );

  return (
    <div className="min-h-screen bg-slate-50 px-6 py-10">
      <main className={["mx-auto w-full", state.step === "progress" ? "max-w-[1200px]" : "max-w-[900px]"].join(" ")}>
        <section className="w-full rounded-3xl bg-white p-8 shadow-sm ring-1 ring-slate-200/70">
          <div className="space-y-8">
            <header className="flex items-start justify-between gap-6">
              <div className="max-w-[70ch]">
                <div className="inline-flex items-center gap-3">
                  <div className="grid h-9 w-9 place-items-center rounded-xl bg-slate-50 ring-1 ring-slate-200/70">
                    <LogoMark />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">Phone Transfer</div>
                    <div className="text-xs text-slate-500">{steps[idx]?.label ?? "Step"}</div>
                  </div>
                </div>
                <h1 className="mt-5 text-3xl font-semibold tracking-tight text-slate-900">{steps[idx]?.label ?? "Transfer"}</h1>
                <p className="mt-2 text-base text-slate-600">{stepSubtitle(state.step)}</p>
              </div>
              <button
                type="button"
                className="mt-1 rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                onClick={() => setHelpOpen(true)}
              >
                Help
              </button>
            </header>

            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={state.step}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                className="space-y-8"
              >
                {stepContent}
              </motion.div>
            </AnimatePresence>

            <div className="flex flex-col gap-3 border-t border-slate-200/70 pt-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm text-slate-600">{continueCheck.ok ? "Ready" : continueCheck.reason}</div>
              <div className="flex items-center justify-end gap-2">
                <Button variant="secondary" disabled={idx === 0} onClick={goPrev}>
                  Back
                </Button>
                <Button variant="primary" disabled={idx === steps.length - 1 || !continueCheck.ok} onClick={goNext}>
                  Continue
                </Button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <button
        type="button"
        className="fixed bottom-6 right-6 z-20 inline-flex items-center gap-2 rounded-full bg-white/90 px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200/70 backdrop-blur transition hover:bg-white focus:outline-none focus:ring-2 focus:ring-sky-400/50"
        onClick={() => setDemoOpen(true)}
      >
        <span className="grid h-6 w-6 place-items-center rounded-full bg-slate-50 ring-1 ring-slate-200/70" aria-hidden="true">
          <GearIcon />
        </span>
        Demo
      </button>

      <Drawer open={demoOpen} title={`Demo — ${steps[idx]?.label ?? "Step"}`} onClose={() => setDemoOpen(false)}>
        <div className="space-y-6">
          <div className="text-sm text-slate-600">
            Demo controls for UI testing. These do not appear in the customer-facing flow.
          </div>
          <DemoDrawerContent
            step={state.step}
            state={state}
            dispatch={dispatch}
            onReroll={() => setSeed(Math.floor(Math.random() * 1_000_000))}
            adbDebug={{
              error: adbError,
              lastScanAt: adbLastScanAt,
              adbPath: adbLastPath,
              devices: adbLastDeviceStates
            }}
          />
        </div>
      </Drawer>

      <Dialog open={helpOpen} title="Help" onClose={() => setHelpOpen(false)}>
        <div className="space-y-3 text-sm text-slate-700">
          <div className="font-semibold text-slate-900">Quick checklist</div>
          <ul className="list-disc space-y-1 pl-5">
            <li>Use a reliable cable and keep both phones unlocked.</li>
            <li>If a phone shows “Unauthorized”, approve the prompt on the phone.</li>
            <li>If a phone shows “Not ready”, reconnect and try a different cable/port.</li>
          </ul>
          <div className="rounded-2xl bg-slate-50 px-5 py-4 ring-1 ring-slate-200/70">
            <div className="text-sm font-semibold text-slate-900">Support note</div>
            <div className="mt-1 text-sm text-slate-700">This screen is designed to be safe and calm in front of a customer.</div>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

function etaLabel(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "Estimating time remaining";
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes <= 1 ? "About 1 minute remaining" : `About ${minutes} minutes remaining`;
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms));
}

function HelperControls({
  title,
  enabled,
  deviceId,
  localPort,
  externalBusy,
  onMessage,
  onHealth
}: {
  title: string;
  enabled: boolean;
  deviceId: string;
  localPort: number;
  externalBusy?: boolean;
  onMessage: (m: string | null) => void;
  onHealth: (h: { ok: boolean; status: number | null; version?: string; bodyText?: string } | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [debugText, setDebugText] = useState<string | null>(null);
  const isBusy = busy || !!externalBusy;

  const run = async (label: string, fn: () => Promise<void>) => {
    onMessage(null);
    setBusy(true);
    try {
      await fn();
      onMessage(`${label}: done.`);
    } catch (e: unknown) {
      onMessage(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const runHealth = async () => {
    const h = await helperHealthCheck(localPort);
    onHealth(h);
    if (!h.ok) {
      const detail =
        h.status === null ? h.bodyText ?? "Unknown network error." : `HTTP ${h.status}${h.bodyText ? ` — ${h.bodyText.slice(0, 200)}` : ""}`;
      throw new Error(`Helper API not reachable (${detail}). Make sure the service is running and the port is forwarded.`);
    }
  };

  const autoSetup = async () => {
    onMessage(null);
    setBusy(true);
    try {
      onMessage("Auto setup: installing helper…");
      await helperInstall(deviceId);

      onMessage("Auto setup: launching helper…");
      await adbLaunchHelper(deviceId);

      onMessage("Auto setup: starting service…");
      await adbStartHelperService(deviceId);
      await sleep(350);

      onMessage("Auto setup: forwarding port…");
      await adbForwardHelperPort(deviceId, localPort);
      await sleep(150);

      onMessage("Auto setup: checking health…");
      await runHealth();

      onMessage("Auto setup: done.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200/70">
      <div className="text-sm font-semibold text-slate-900">{title}</div>
      <div className="mt-1 text-xs font-semibold text-slate-500">{enabled ? `Device: ${deviceId}` : "Not connected (needs USB debugging + authorized ADB)"}</div>
      <div className="mt-1 text-xs font-semibold text-slate-500">Local port: {localPort} → device port: {HELPER_REMOTE_PORT}</div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="primary" disabled={!enabled || isBusy} onClick={() => run("Auto setup", autoSetup)}>
          Auto setup
        </Button>
        <Button
          variant="secondary"
          disabled={!enabled || isBusy}
          onClick={() => run("Install helper", () => helperInstall(deviceId))}
        >
          Install
        </Button>
        <Button variant="secondary" disabled={!enabled || isBusy} onClick={() => run("Launch helper", () => adbLaunchHelper(deviceId))}>
          Launch
        </Button>
        <Button
          variant="secondary"
          disabled={!enabled || isBusy}
          onClick={() => run("Start service", () => adbStartHelperService(deviceId))}
        >
          Start service
        </Button>
        <Button variant="secondary" disabled={!enabled || isBusy} onClick={() => run("Forward port", () => adbForwardHelperPort(deviceId, localPort))}>
          Forward port
        </Button>
        <Button
          variant="secondary"
          disabled={isBusy}
          onClick={() =>
            run("Health check", runHealth)
          }
        >
          Check health
        </Button>
        <Button
          variant="secondary"
          disabled={!enabled || isBusy}
          onClick={() =>
            run("Debug", async () => {
              const forwards = await adbForwardList(deviceId).catch((e: unknown) => `forward --list failed: ${e instanceof Error ? e.message : String(e)}`);
              const logs = await adbLogcat(deviceId, "PhoneTransferHelper:I *:S", 200).catch(
                (e: unknown) => `logcat failed: ${e instanceof Error ? e.message : String(e)}`
              );
              setDebugText(`adb forward --list\n${forwards}\n\nlogcat (PhoneTransferHelper)\n${logs}`);
            })
          }
        >
          Debug
        </Button>
      </div>
      {debugText ? (
        <pre className="mt-3 max-h-64 overflow-auto rounded-xl bg-white p-3 text-xs leading-5 text-slate-800 ring-1 ring-slate-200/70">{debugText}</pre>
      ) : null}
    </div>
  );
}

function EndpointCard({
  title,
  device,
  kind,
  status
}: {
  title: string;
  device: DeviceInfo | null;
  kind: "phone" | "folder";
  status: string;
}) {
  const name = device?.name ?? (kind === "folder" ? "Backup folder" : "No device selected");
  const sub = device?.model ?? (kind === "folder" ? "Disk" : "—");
  return (
    <div className="rounded-2xl bg-white p-5 ring-1 ring-slate-200/70">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-xs font-semibold text-slate-500">{title}</div>
          <div className="mt-2 text-sm font-semibold text-slate-900">{name}</div>
          <div className="mt-1 text-xs text-slate-600">{sub}</div>
        </div>
        <div className="rounded-full bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-200/70">{status}</div>
      </div>
    </div>
  );
}
