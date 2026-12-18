import { useEffect } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { adbShell } from "../native/adb";
import { adbForwardHelperPort, helperGetChargingDiagnostic, helperResetChargingDiagnostic, helperStartChargingDiagnostic, SOURCE_HELPER_LOCAL_PORT, type BatteryDiagnosticStatus, type ChargingDiagnosticStatus } from "../native/helper";
import { buildDeviceHealthSuite, renderDeviceHealthSuiteText } from "./healthSuite";
import { buildDiagnosticsExport } from "./export";
import type { Action, WizardState } from "../wizard/state";
import type { CloneSetupProbeResult, CloneTaskKey } from "../model/types";

type DiagnosticsControllerParams = {
  isTauri: boolean;
  workflowMode: "transfer" | "diagnostics" | null;
  diagnosticsTrack: "battery" | "health";
  state: WizardState;
  stateRef: MutableRefObject<WizardState>;
  dispatch: Dispatch<Action>;
  batteryDiagSource: BatteryDiagnosticStatus | null;
  helperLinkFailures: number;
  diagnosticsAutoRunHealth: boolean;
  healthAutoRunKeyRef: MutableRefObject<string | null>;
  cloneAutoVerifyKeyRef: MutableRefObject<string | null>;
  setDeviceHealthSuite: Dispatch<SetStateAction<ReturnType<typeof buildDeviceHealthSuite> | null>>;
  deviceHealthSuite: ReturnType<typeof buildDeviceHealthSuite> | null;
  setDeviceHealthBusy: Dispatch<SetStateAction<boolean>>;
  setDeviceHealthMsg: Dispatch<SetStateAction<string | null>>;
  setChargingDiag: Dispatch<SetStateAction<ChargingDiagnosticStatus | null>>;
  chargingDiag: ChargingDiagnosticStatus | null;
  setChargingDiagBusy: Dispatch<SetStateAction<boolean>>;
  setChargingDiagMsg: Dispatch<SetStateAction<string | null>>;
  setCloneAssistBusyKey: Dispatch<SetStateAction<CloneTaskKey | "verify_all" | null>>;
  setCloneAssistMsg: Dispatch<SetStateAction<string | null>>;
  setCloneProbeByKey: Dispatch<SetStateAction<Partial<Record<CloneTaskKey, CloneSetupProbeResult>>>>;
};

export function useDiagnosticsController(params: DiagnosticsControllerParams) {
  const {
    isTauri,
    workflowMode,
    diagnosticsTrack,
    state,
    stateRef,
    dispatch,
    batteryDiagSource,
    helperLinkFailures,
    diagnosticsAutoRunHealth,
    healthAutoRunKeyRef,
    cloneAutoVerifyKeyRef,
    setDeviceHealthSuite,
    deviceHealthSuite,
    setDeviceHealthBusy,
    setDeviceHealthMsg,
    setChargingDiag,
    chargingDiag,
    setChargingDiagBusy,
    setChargingDiagMsg,
    setCloneAssistBusyKey,
    setCloneAssistMsg,
    setCloneProbeByKey
  } = params;

  const runDeviceHealthSuite = async (goToResults = false) => {
    if (!isTauri) return;
    const sourceId = state.sourceDeviceId;
    if (!sourceId.startsWith("adb:")) {
      setDeviceHealthMsg("Device health suite requires a connected Android phone.");
      return;
    }
    setDeviceHealthBusy(true);
    setDeviceHealthMsg("Collecting storage, thermal, charging, USB-link, sensor, and radio signals…");
    try {
      const [storageDfText, batteryDumpsysText, currentNowText, sensorServiceText, wifiText, bluetoothText, telephonyText] = await Promise.all([
        adbShell(sourceId, ["sh", "-c", "df /data 2>/dev/null || df /storage/emulated 2>/dev/null"], 20).catch(() => ""),
        adbShell(sourceId, ["dumpsys", "battery"], 20).catch(() => ""),
        adbShell(sourceId, ["sh", "-c", "cat /sys/class/power_supply/battery/current_now 2>/dev/null"], 20).catch(() => ""),
        adbShell(sourceId, ["dumpsys", "sensorservice"], 20).catch(() => ""),
        adbShell(sourceId, ["dumpsys", "wifi"], 20).catch(() => ""),
        adbShell(sourceId, ["dumpsys", "bluetooth_manager"], 20).catch(() => ""),
        adbShell(sourceId, ["dumpsys", "telephony.registry"], 20).catch(() => "")
      ]);
      const suite = buildDeviceHealthSuite({
        storageDfText,
        batteryDumpsysText,
        currentNowText,
        sensorServiceText,
        wifiText,
        bluetoothText,
        telephonyText,
        usbConnected: !!batteryDiagSource?.usbConnected,
        linkFailures: helperLinkFailures
      });
      setDeviceHealthSuite(suite);
      setDeviceHealthMsg(
        suite.overall === "pass"
          ? "Device health suite passed."
          : suite.overall === "warn"
            ? "Device health suite completed with warnings."
            : suite.overall === "fail"
              ? "Device health suite found failing checks."
              : "Device health suite completed with limited data."
      );
      if (goToResults && workflowMode === "diagnostics") dispatch({ type: "goto", step: "results" });
    } catch (e: unknown) {
      setDeviceHealthMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setDeviceHealthBusy(false);
    }
  };

  const downloadDeviceHealthSuite = () => {
    if (!deviceHealthSuite) return;
    const text = renderDeviceHealthSuiteText(deviceHealthSuite);
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `phone-device-health-${new Date().toISOString().replaceAll(":", "-")}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const startChargingDiagnostic = async () => {
    if (!isTauri) return;
    const sourceId = state.sourceDeviceId;
    if (!sourceId.startsWith("adb:")) {
      setChargingDiagMsg("Charging diagnostic requires a connected Android phone.");
      return;
    }
    setChargingDiagBusy(true);
    setChargingDiagMsg("Starting automated charging diagnostic…");
    try {
      const started = await helperStartChargingDiagnostic(SOURCE_HELPER_LOCAL_PORT, 60);
      if (!started.ok) throw new Error(started.error ?? "Charging diagnostic start failed.");
      setChargingDiag(started);
      setChargingDiagMsg(started.instruction ?? "Charging diagnostic started.");
      dispatch({ type: "goto", step: "progress" });
    } catch (e: unknown) {
      setChargingDiagMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setChargingDiagBusy(false);
    }
  };

  const resetChargingDiagnostic = async () => {
    setChargingDiagBusy(true);
    try {
      const r = await helperResetChargingDiagnostic(SOURCE_HELPER_LOCAL_PORT);
      setChargingDiag(r.ok ? r : null);
      setChargingDiagMsg(r.ok ? "Charging diagnostic reset." : r.error ?? "Charging diagnostic reset failed.");
    } catch (e: unknown) {
      setChargingDiagMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setChargingDiagBusy(false);
    }
  };

  const downloadDiagnosticsJson = () => {
    if (workflowMode !== "diagnostics") return;
    const payload = buildDiagnosticsExport({
      sourceDeviceId: state.sourceDeviceId,
      battery: batteryDiagSource,
      healthSuite: deviceHealthSuite,
      chargingWallTest: chargingDiag
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `phone-diagnostics-${new Date().toISOString().replaceAll(":", "-")}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const verifyCloneTask = async (targetId: string, key: CloneTaskKey): Promise<CloneSetupProbeResult> => {
    const checkedAtIso = new Date().toISOString();
    const mk = (status: CloneSetupProbeResult["status"], detail: string): CloneSetupProbeResult => ({ status, detail, checkedAtIso });
    if (key === "accounts") {
      const out = await adbShell(targetId, ["dumpsys", "account"], 25).catch((e: unknown) => `ERROR:${e instanceof Error ? e.message : String(e)}`);
      if (out.startsWith("ERROR:")) return mk("error", out.slice("ERROR:".length));
      return /com\.google/i.test(out) ? mk("confirmed", "Google account entry detected.") : mk("not_detected", "Google account entry not detected yet.");
    }
    if (key === "lock_screen") {
      const out = await adbShell(targetId, ["locksettings", "get-disabled"], 20).catch((e: unknown) => `ERROR:${e instanceof Error ? e.message : String(e)}`);
      if (out.startsWith("ERROR:")) return mk("error", out.slice("ERROR:".length));
      const lower = out.toLowerCase();
      if (lower.includes("true")) return mk("not_detected", "Lock screen appears disabled.");
      if (lower.includes("false")) return mk("confirmed", "Lock screen appears enabled.");
      return mk("unsupported", "Could not determine lock screen state on this device.");
    }
    if (key === "default_apps") {
      const hasRoleHolder = async (role: string) => {
        const out = await adbShell(targetId, ["cmd", "role", "get-role-holders", role], 20).catch((e: unknown) => `ERROR:${e instanceof Error ? e.message : String(e)}`);
        if (out.startsWith("ERROR:")) return { ok: false, error: out.slice("ERROR:".length) };
        return { ok: /[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+/.test(out), error: "" };
      };
      const [sms, dialer, browser] = await Promise.all([
        hasRoleHolder("android.app.role.SMS"),
        hasRoleHolder("android.app.role.DIALER"),
        hasRoleHolder("android.app.role.BROWSER")
      ]);
      const roleErrors = [sms, dialer, browser].map((r) => r.error).filter(Boolean);
      if (roleErrors.length > 0) return mk("error", roleErrors[0]!);
      return sms.ok && dialer.ok && browser.ok
        ? mk("confirmed", "Default SMS, dialer, and browser roles are set.")
        : mk("not_detected", "One or more default app roles are not set.");
    }
    if (key === "accessibility") {
      const out = await adbShell(targetId, ["settings", "get", "secure", "enabled_accessibility_services"], 20).catch((e: unknown) => `ERROR:${e instanceof Error ? e.message : String(e)}`);
      if (out.startsWith("ERROR:")) return mk("error", out.slice("ERROR:".length));
      const normalized = out.trim().toLowerCase();
      if (!normalized || normalized === "null") return mk("not_detected", "No enabled accessibility services detected.");
      return mk("confirmed", "Accessibility services are enabled.");
    }
    if (key === "messaging") {
      const out = await adbShell(targetId, ["cmd", "role", "get-role-holders", "android.app.role.SMS"], 20).catch((e: unknown) => `ERROR:${e instanceof Error ? e.message : String(e)}`);
      if (out.startsWith("ERROR:")) return mk("error", out.slice("ERROR:".length));
      return /[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+/.test(out) ? mk("confirmed", "Default SMS app role is set.") : mk("not_detected", "No default SMS app role detected.");
    }
    return mk("unsupported", "Auto-verification is not available for this task.");
  };

  const autoVerifyCloneSetup = async () => {
    const report = stateRef.current.transfer.report;
    const targetId = stateRef.current.targetDeviceId;
    if (!report?.cloneSetup) return;
    if (!targetId.startsWith("adb:")) {
      setCloneAssistMsg("Connect a target Android phone to run auto-verify.");
      return;
    }
    setCloneAssistBusyKey("verify_all");
    setCloneAssistMsg("Checking account/setup status from target phone…");
    try {
      let confirmed = 0;
      for (const task of report.cloneSetup.tasks) {
        const probe = await verifyCloneTask(targetId, task.key);
        setCloneProbeByKey((prev) => ({ ...prev, [task.key]: probe }));
        if (probe.status === "confirmed" && !task.done) {
          dispatch({ type: "setCloneTaskDone", key: task.key, done: true });
          confirmed += 1;
        }
      }
      setCloneAssistMsg(confirmed > 0 ? `Auto-marked ${confirmed} task${confirmed === 1 ? "" : "s"} as done.` : "No additional tasks could be auto-confirmed yet.");
    } catch (e: unknown) {
      setCloneAssistMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setCloneAssistBusyKey(null);
    }
  };

  const openCloneTaskScreen = async (key: CloneTaskKey) => {
    const targetId = state.targetDeviceId;
    if (!targetId.startsWith("adb:")) {
      setCloneAssistMsg("Connect a target Android phone to use assisted setup.");
      return;
    }
    const actionByKey: Record<CloneTaskKey, string> = {
      accounts: "android.settings.ADD_ACCOUNT_SETTINGS",
      lock_screen: "android.settings.SECURITY_SETTINGS",
      notifications: "android.settings.NOTIFICATION_SETTINGS",
      accessibility: "android.settings.ACCESSIBILITY_SETTINGS",
      default_apps: "android.settings.MANAGE_DEFAULT_APPS_SETTINGS",
      messaging: "android.settings.MANAGE_DEFAULT_APPS_SETTINGS"
    };
    setCloneAssistBusyKey(key);
    setCloneAssistMsg("Opening settings screen on target phone…");
    try {
      await adbShell(targetId, ["am", "start", "-a", actionByKey[key]], 20);
      setCloneAssistMsg("Settings screen opened. Complete the step on phone, then run auto-verify.");
      const probe = await verifyCloneTask(targetId, key);
      setCloneProbeByKey((prev) => ({ ...prev, [key]: probe }));
      if (probe.status === "confirmed") {
        dispatch({ type: "setCloneTaskDone", key, done: true });
        setCloneAssistMsg("Task auto-confirmed as done.");
      }
    } catch (e: unknown) {
      setCloneAssistMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setCloneAssistBusyKey(null);
    }
  };

  const analyzeAppMigration = async (setAppMigrationBusy: Dispatch<SetStateAction<boolean>>, setAppMigrationMsg: Dispatch<SetStateAction<string | null>>) => {
    if (!isTauri) return;
    const sourceId = state.sourceDeviceId;
    const targetId = state.targetDeviceId;
    if (!sourceId.startsWith("adb:") || !targetId.startsWith("adb:")) {
      setAppMigrationMsg("App migration analysis requires two connected Android phones.");
      return;
    }
    setAppMigrationBusy(true);
    setAppMigrationMsg("Analyzing installed apps on source and target…");
    const parsePackages = (raw: string) =>
      raw
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.startsWith("package:"))
        .map((l) => l.slice("package:".length).trim())
        .filter((p) => p.length > 0)
        .filter((p) => p !== "dev.madsens.phonetransfer.helper");
    try {
      const [sourceRaw, targetRaw] = await Promise.all([
        adbShell(sourceId, ["pm", "list", "packages", "-3"], 20),
        adbShell(targetId, ["pm", "list", "packages", "-3"], 20)
      ]);
      const sourcePkgs = [...new Set(parsePackages(sourceRaw))].sort();
      const targetSet = new Set(parsePackages(targetRaw));
      const missing = sourcePkgs.filter((p) => !targetSet.has(p)).sort();
      dispatch({
        type: "setAppMigration",
        payload: {
          analyzedAtIso: new Date().toISOString(),
          sourcePackageCount: sourcePkgs.length,
          targetPackageCount: targetSet.size,
          missingPackages: missing
        }
      });
      setAppMigrationMsg(missing.length === 0 ? "No missing apps detected." : `Found ${missing.length} missing app${missing.length === 1 ? "" : "s"} on target.`);
    } catch (e: unknown) {
      setAppMigrationMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setAppMigrationBusy(false);
    }
  };

  useEffect(() => {
    if (!diagnosticsAutoRunHealth) return;
    if (workflowMode !== "diagnostics") return;
    if (state.step !== "results") return;
    if (diagnosticsTrack !== "health") return;
    if (!state.sourceDeviceId.startsWith("adb:")) return;
    if (deviceHealthSuite) return;
    const key = `${state.sourceDeviceId}|${batteryDiagSource?.phase ?? "idle"}|${batteryDiagSource?.dropPct ?? 0}`;
    if (healthAutoRunKeyRef.current === key) return;
    healthAutoRunKeyRef.current = key;
    void runDeviceHealthSuite();
  }, [workflowMode, diagnosticsTrack, state.step, state.sourceDeviceId, batteryDiagSource?.phase, batteryDiagSource?.dropPct, deviceHealthSuite, diagnosticsAutoRunHealth]);

  useEffect(() => {
    if (!isTauri) return;
    if (workflowMode !== "diagnostics") return;
    if (diagnosticsTrack !== "health") return;
    if (!state.sourceDeviceId.startsWith("adb:")) return;
    let canceled = false;
    const tick = async () => {
      try {
        const sourceId = stateRef.current.sourceDeviceId;
        if (sourceId.startsWith("adb:")) {
          await adbForwardHelperPort(sourceId, SOURCE_HELPER_LOCAL_PORT).catch(() => {});
        }
        const s = await helperGetChargingDiagnostic(SOURCE_HELPER_LOCAL_PORT);
        if (canceled) return;
        if (s.ok) {
          setChargingDiag(s);
          setChargingDiagMsg(s.instruction ?? null);
        }
      } catch (e: unknown) {
        if (!canceled) setChargingDiagMsg(e instanceof Error ? e.message : String(e));
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 1000);
    return () => {
      canceled = true;
      window.clearInterval(id);
    };
  }, [isTauri, workflowMode, diagnosticsTrack, state.sourceDeviceId]);

  useEffect(() => {
    if (workflowMode !== "transfer") return;
    if (state.step !== "results") return;
    if (!state.targetDeviceId.startsWith("adb:")) return;
    const report = state.transfer.report;
    if (!report?.cloneSetup) return;
    const key = `${state.targetDeviceId}|${report.createdAtIso}`;
    if (cloneAutoVerifyKeyRef.current === key) return;
    cloneAutoVerifyKeyRef.current = key;
    void autoVerifyCloneSetup();
  }, [workflowMode, state.step, state.targetDeviceId, state.transfer.report?.createdAtIso]);

  return {
    runDeviceHealthSuite,
    downloadDeviceHealthSuite,
    startChargingDiagnostic,
    resetChargingDiagnostic,
    downloadDiagnosticsJson,
    autoVerifyCloneSetup,
    openCloneTaskScreen,
    analyzeAppMigration
  };
}
