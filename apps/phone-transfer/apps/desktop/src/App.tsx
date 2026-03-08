import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { DeviceConnectionStatus, DeviceInfo, DeviceSlot } from "./model/types";
import type { CloneSetupProbeResult, CloneTaskKey } from "./model/types";
import { steps } from "./wizard/steps";
import type { StepId } from "./wizard/steps";
import { DevicePicker, IosToolsPage, WelcomeScreen } from "./wizard/Panels";
import { HelperControls } from "./wizard/advancedTools";
import { STEP_TRANSITION, SetupConnectionCard, adbFriendlyStateLabel, adbStateToConnStatus } from "./wizard/setupCards";
import { canContinueFrom, createInitialWizardState, stepSubtitle, wizardReducer } from "./wizard/state";
import { buildEffectiveContinueCheck } from "./wizard/continueCheck";
import { useTransferController } from "./transfer/useTransferController";
import { buildDeviceHealthSuite } from "./diagnostics/healthSuite";
import { resetBatteryDiagnosticFlow, runBatteryDiagnosticFlow } from "./diagnostics/batteryFlow";
import { useDiagnosticsController } from "./diagnostics/useDiagnosticsController";
import { useBatteryDiagnosticPolling } from "./diagnostics/useBatteryDiagnosticPolling";
import { HELPER_MIN_SDK, estimateApiLevel } from "./helper/compat";
import { useHelperAutoSetup } from "./helper/useHelperAutoSetup";
import { useHelperHeartbeat } from "./helper/useHelperHeartbeat";
import { useHelperPermissionSync } from "./helper/useHelperPermissionSync";
import { useHelperSessionState } from "./helper/useHelperSessionState";
import { useSourceCounts } from "./helper/useSourceCounts";
import { useAdbDeviceScan } from "./native/useAdbDeviceScan";
import { readBackupEncryptionMeta } from "./backup/encryption";
import { useIosTools } from "./ios/useIosTools";
import { useAppPreferences } from "./settings/useAppPreferences";
import { DiagnosticsWorkflowContent } from "./workflows/DiagnosticsWorkflowContent";
import { TransferWorkflowContent } from "./workflows/TransferWorkflowContent";
import { LogoMark } from "./ui/icons";
import { Button, Dialog, Drawer, Tip, ToggleRow } from "./ui/primitives";
import { adbDeviceId, adbDeviceToDeviceInfo, adbShell, getTauriInvoke } from "./native/adb";
import type { AdbDevice } from "./native/adb";
import { pickFolder } from "./native/fs";
import {
  helperGetCounts,
  type BatteryDiagnosticStatus,
  type ChargingDiagnosticStatus,
  SOURCE_HELPER_LOCAL_PORT,
  TARGET_HELPER_LOCAL_PORT
} from "./native/helper";

export default function App() {
  const [workflowMode, setWorkflowMode] = useState<"transfer" | "diagnostics" | null>(null);
  const [diagnosticsTrack, setDiagnosticsTrack] = useState<"battery" | "health">("battery");
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"general" | "ios" | "transfer" | "diagnostics" | "advanced">("general");
  const [adbError, setAdbError] = useState<string | null>(null);
  const [adbScanning, setAdbScanning] = useState(false);
  const [detectedById, setDetectedById] = useState<Record<string, DeviceInfo>>({});
  const [adbLastScanAt, setAdbLastScanAt] = useState<number | null>(null);
  const [adbLastDevices, setAdbLastDevices] = useState<AdbDevice[]>([]);
  const [adbLastDeviceStates, setAdbLastDeviceStates] = useState<Array<{ serial: string; state: string }>>([]);
  const [adbLastPath, setAdbLastPath] = useState<string | null>(null);
  const isTauri = useMemo(() => !!getTauriInvoke(), []);
  const {
    helperMsgByWhich,
    setHelperMsgByWhich,
    setHelperMsg,
    helperHealthByWhich,
    setHelperHealthByWhich,
    setHelperHealth,
    permSyncMsgByWhich,
    setPermSyncMsgByWhich,
    helperAutoBusyByWhich,
    setHelperAutoBusyByWhich,
    helperAutoRetrySeq,
    helperLinkByWhich,
    setHelperLinkByWhich,
    helperLinkRef,
    helperAutoSetupInFlightRef,
    helperAutoSetupAttemptForDeviceRef,
    retryHelperSetup,
    resetHelperSessionState
  } = useHelperSessionState();
  const [backupRootDir, setBackupRootDir] = useState<string | null>(null);
  const [restoreDir, setRestoreDir] = useState<string | null>(null);
  const [sourceCounts, setSourceCounts] = useState<{ contacts?: number | null; photos?: number | null; videos?: number | null; music?: number | null; sms?: number | null } | null>(
    null
  );
  const [sourceCountsMsg, setSourceCountsMsg] = useState<string | null>(null);
  const [backupEncryptEnabled, setBackupEncryptEnabled] = useState(false);
  const [backupEncryptPassphrase, setBackupEncryptPassphrase] = useState("");
  const [backupRestorePassphrase, setBackupRestorePassphrase] = useState("");
  const [sourceBackupEncrypted, setSourceBackupEncrypted] = useState(false);
  const {
    iosMockEnabled,
    setIosMockEnabled,
    iosShowRawOutput,
    setIosShowRawOutput,
    iosAllowWipeRestore,
    setIosAllowWipeRestore,
    iosBackupEncryptedDefault,
    setIosBackupEncryptedDefault,
    iosScanIntervalSec,
    setIosScanIntervalSec,
    iosAutoRefreshOnOpen,
    setIosAutoRefreshOnOpen,
    transferAutoOpenResults,
    setTransferAutoOpenResults,
    transferDefaultCleanupMode,
    setTransferDefaultCleanupMode,
    transferDefaultComplianceMode,
    setTransferDefaultComplianceMode,
    diagnosticsAutoRunHealth,
    setDiagnosticsAutoRunHealth,
    uiReducedMotion,
    setUiReducedMotion,
    uiCompactMode,
    setUiCompactMode,
    uiAdvancedLogsExpanded,
    setUiAdvancedLogsExpanded,
    advancedLogsOpen,
    setAdvancedLogsOpen,
    confirmResetSession,
    setConfirmResetSession
  } = useAppPreferences();
  const [cleanupModeEnabled, setCleanupModeEnabled] = useState(transferDefaultCleanupMode);
  const [cleanupRemoveTransferFolders, setCleanupRemoveTransferFolders] = useState(false);
  const [complianceModeEnabled, setComplianceModeEnabled] = useState(transferDefaultComplianceMode);
  const [appMigrationBusy, setAppMigrationBusy] = useState(false);
  const [appMigrationMsg, setAppMigrationMsg] = useState<string | null>(null);
  const [batteryDiagByWhich, setBatteryDiagByWhich] = useState<{ source: BatteryDiagnosticStatus | null; target: BatteryDiagnosticStatus | null }>({
    source: null,
    target: null
  });
  const [batteryDiagMsgByWhich, setBatteryDiagMsgByWhich] = useState<{ source: string | null; target: string | null }>({ source: null, target: null });
  const [batteryTargetDropByWhich, setBatteryTargetDropByWhich] = useState<{ source: 3 | 5 | 10; target: 3 | 5 | 10 }>({ source: 5, target: 5 });
  const [batteryRunModeByWhich, setBatteryRunModeByWhich] = useState<{
    source: "auto" | "force_drain" | "metadata_only";
    target: "auto" | "force_drain" | "metadata_only";
  }>({ source: "auto", target: "auto" });
  const [batteryRunTriggeredByWhich, setBatteryRunTriggeredByWhich] = useState<{ source: boolean; target: boolean }>({ source: false, target: false });
  const [deviceHealthSuite, setDeviceHealthSuite] = useState<ReturnType<typeof buildDeviceHealthSuite> | null>(null);
  const [deviceHealthBusy, setDeviceHealthBusy] = useState(false);
  const [deviceHealthMsg, setDeviceHealthMsg] = useState<string | null>(null);
  const [chargingDiag, setChargingDiag] = useState<ChargingDiagnosticStatus | null>(null);
  const [chargingDiagBusy, setChargingDiagBusy] = useState(false);
  const [chargingDiagMsg, setChargingDiagMsg] = useState<string | null>(null);
  const [cloneAssistBusyKey, setCloneAssistBusyKey] = useState<CloneTaskKey | "verify_all" | null>(null);
  const [cloneAssistMsg, setCloneAssistMsg] = useState<string | null>(null);
  const [cloneProbeByKey, setCloneProbeByKey] = useState<Partial<Record<CloneTaskKey, CloneSetupProbeResult>>>({});
  const [cloneAssistIssuesOnly, setCloneAssistIssuesOnly] = useState(false);

  const [state, dispatch] = useReducer(wizardReducer, undefined, () => createInitialWizardState());
  const stateRef = useRef(state);
  const healthAutoRunKeyRef = useRef<string | null>(null);
  const cloneAutoVerifyKeyRef = useRef<string | null>(null);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const activeSteps = useMemo<readonly { id: StepId; label: string }[]>(() => {
    if (workflowMode !== "diagnostics") return steps;
    if (diagnosticsTrack === "health") {
      return [
        { id: "welcome", label: "Welcome" },
        { id: "select_source", label: "Choose phone" },
        { id: "setup_source", label: "Set up helper app" },
        { id: "select", label: "Choose diagnostic" },
        { id: "progress", label: "Charging guidance" }
      ] as const;
    }
    return [
      { id: "welcome", label: "Welcome" },
      { id: "select_source", label: "Choose phone" },
      { id: "setup_source", label: "Set up helper app" },
      { id: "select", label: "Choose diagnostic" },
      { id: "progress", label: "Unplug and reconnect" },
      { id: "results", label: "Result" }
    ] as const;
  }, [workflowMode, diagnosticsTrack]);
  const idx = useMemo(() => {
    const current = activeSteps.findIndex((s) => s.id === state.step);
    return current >= 0 ? current : 0;
  }, [activeSteps, state.step]);
  const continueCheck = canContinueFrom(state);
  const effectiveContinueCheck = useMemo(() => {
    if (workflowMode === "diagnostics" && diagnosticsTrack === "health" && state.step === "progress") {
      if (chargingDiag?.phase === "completed") return { ok: true };
      return { ok: false, reason: chargingDiag?.instruction ?? "Charging diagnostic in progress…" };
    }
    return buildEffectiveContinueCheck({
      workflowMode,
      step: state.step,
      continueCheck,
      sourceDeviceId: state.sourceDeviceId,
      sourceStatus: state.sourceStatus,
      sourceHelperReady: state.sourceHelperReady,
      batteryDiagSource: batteryDiagByWhich.source
    });
  }, [continueCheck, state.step, workflowMode, diagnosticsTrack, chargingDiag?.phase, chargingDiag?.instruction, state.sourceDeviceId, state.sourceStatus, state.sourceHelperReady, batteryDiagByWhich.source]);
  const currentStepSubtitle = useMemo(() => {
    if (workflowMode !== "diagnostics") return stepSubtitle(state.step);
    if (state.step === "select_source") return "Connect the phone and select it.";
    if (state.step === "setup_source") return "Install the helper and confirm the link is stable.";
    if (state.step === "select") return "Choose the diagnostic you want to run.";
    if (state.step === "progress") return diagnosticsTrack === "battery" ? "Unplug to begin drain, then reconnect after the target drop is reached." : "Run selected diagnostics.";
    if (state.step === "results") return diagnosticsTrack === "battery" ? "Review the final battery health estimate for this phone." : "Review charging diagnostic results.";
    return "Single-phone diagnostics flow with battery and health checks.";
  }, [workflowMode, state.step, diagnosticsTrack]);
  const footerTips = useMemo(() => {
    if (state.step === "select_source") {
      return [workflowMode === "diagnostics" ? "Use one phone only for this flow." : "Keep the phone unlocked.", "Approve the USB debugging prompt."];
    }
    if (workflowMode !== "diagnostics" && state.step === "select_target") {
      return ["Keep the phone unlocked.", "Approve the USB debugging prompt."];
    }
    return [];
  }, [state.step, workflowMode]);
  const stepTransition = uiReducedMotion ? { duration: 0 } : STEP_TRANSITION;
  const showInitialScanHint = adbScanning && adbLastScanAt === null;
  const sourcePickerEmptyHint =
    workflowMode === "diagnostics"
      ? showInitialScanHint
        ? "Scanning for connected phones…"
        : "Connect the phone you want to test."
      : showInitialScanHint
        ? "Scanning for connected phones…"
        : "Connect the phone you’re transferring from.";
  const targetPickerEmptyHint = showInitialScanHint ? "Scanning for connected phones…" : "Connect the phone you’re transferring to.";

  const transferAbortRef = useRef<AbortController | null>(null);
  const devicesById = useMemo(() => {
    const map: Record<string, DeviceInfo> = {};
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
    return {
      status,
      info: status === "connected" ? info : null,
      batteryPercent: null,
      storageFreeGb: null
    };
  };

  const sourceSlot = deviceSlot("source");
  const targetSlot = deviceSlot("target");

  const { startTransfer, cancelTransfer, downloadReport, downloadHandoff } = useTransferController({
    isTauri,
    state,
    stateRef,
    dispatch,
    sourceSlot,
    targetSlot,
    backupRootDir,
    restoreDir,
    backupEncryptEnabled,
    backupEncryptPassphrase,
    backupRestorePassphrase,
    cleanupModeEnabled,
    cleanupRemoveTransferFolders,
    complianceModeEnabled,
    sleep
  });

  useEffect(() => {
    let canceled = false;
    const run = async () => {
      if (!isTauri) return;
      if (!state.sourceDeviceId.startsWith("file:") || !restoreDir) {
        setSourceBackupEncrypted(false);
        return;
      }
      try {
        const meta = await readBackupEncryptionMeta(restoreDir);
        if (!canceled) setSourceBackupEncrypted(!!meta);
      } catch {
        if (!canceled) setSourceBackupEncrypted(false);
      }
    };
    void run();
    return () => {
      canceled = true;
    };
  }, [isTauri, state.sourceDeviceId, restoreDir]);

  useHelperAutoSetup({
    isTauri,
    autoDetectDevices: state.autoDetectDevices,
    step: state.step,
    sourceDeviceId: state.sourceDeviceId,
    targetDeviceId: state.targetDeviceId,
    sourceStatus: state.sourceStatus,
    targetStatus: state.targetStatus,
    helperAutoRetrySeq,
    helperAutoSetupInFlightRef,
    helperAutoSetupAttemptForDeviceRef,
    setHelperLinkByWhich,
    setHelperAutoBusyByWhich,
    setHelperMsgByWhich,
    setHelperHealthByWhich,
    dispatch,
    sleep
  });

  const pickerDevices = useMemo(() => {
    return adbLastDevices.map((d) => {
      const info = adbDeviceToDeviceInfo(d);
      const baseStatus = adbStateToConnStatus(d.state);
      const api = typeof d.android_sdk_int === "number" ? d.android_sdk_int : estimateApiLevel(info.androidVersion);
      const unsupported = typeof api === "number" && api < HELPER_MIN_SDK;
      const status = unsupported && baseStatus === "connected" ? "offline" : baseStatus;
      const detail =
        unsupported && baseStatus === "connected"
          ? `Unsupported Android version (API ${api}). Helper requires API ${HELPER_MIN_SDK}+.`
          : status === "connected"
            ? undefined
            : adbFriendlyStateLabel(d.state);
      return { info, status, detail, helperCompatibility: unsupported ? ("unsupported" as const) : ("ok" as const) };
    });
  }, [adbLastDevices]);

  useAdbDeviceScan({
    autoDetectDevices: state.autoDetectDevices,
    step: state.step,
    stateRef,
    dispatch,
    setAdbScanning,
    setAdbLastScanAt,
    setAdbLastPath,
    setAdbError,
    setAdbLastDevices,
    setAdbLastDeviceStates,
    setDetectedById,
    adbStateToConnStatus,
    sleep
  });

  const {
    iosPageOpen,
    setIosPageOpen,
    iosStartFlow,
    iosRestoreConfirmUdid,
    setIosRestoreConfirmUdid,
    iosBackend,
    iosScanData,
    iosLastScanAt,
    iosActionMsg,
    iosOperationProgress,
    refreshIos,
    openIosToolsFlow,
    pairIosDevice,
    updateIosDevice,
    restoreIosDevice,
    backupIosDeviceToDisk,
    restoreIosDeviceFromBackup,
    confirmRestoreIosDevice
  } = useIosTools({
    isTauri,
    iosMockEnabled,
    iosAllowWipeRestore,
    iosBackupEncryptedDefault,
    iosScanIntervalSec,
    iosAutoRefreshOnOpen
  });

  const {
    runDeviceHealthSuite,
    downloadDeviceHealthSuite,
    startChargingDiagnostic,
    resetChargingDiagnostic,
    downloadDiagnosticsJson,
    autoVerifyCloneSetup,
    openCloneTaskScreen,
    analyzeAppMigration
  } = useDiagnosticsController({
    isTauri,
    workflowMode,
    diagnosticsTrack,
    state,
    stateRef,
    dispatch,
    batteryDiagSource: batteryDiagByWhich.source,
    helperLinkFailures: helperLinkByWhich.source.consecutivePingFailures,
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
  });

  useSourceCounts({
    isTauri,
    step: state.step,
    sourceDeviceId: state.sourceDeviceId,
    sourceHelperReady: state.sourceHelperReady,
    setSourceCounts,
    setSourceCountsMsg
  });

  useHelperPermissionSync({
    isTauri,
    autoDetectDevices: state.autoDetectDevices,
    step: state.step,
    stateRef,
    dispatch,
    setPermSyncMsgByWhich,
    setHelperMsgByWhich
  });

  useBatteryDiagnosticPolling({
    isTauri,
    step: state.step,
    sourceDeviceId: state.sourceDeviceId,
    targetDeviceId: state.targetDeviceId,
    sourceStatus: state.sourceStatus,
    targetStatus: state.targetStatus,
    sourceHelperReady: state.sourceHelperReady,
    targetHelperReady: state.targetHelperReady,
    workflowMode,
    stateRef,
    dispatch,
    setBatteryDiagByWhich
  });

  const runBatteryDiagnostic = async (
    which: "source" | "target",
    targetDropPct: 3 | 5 | 10,
    mode: "auto" | "force_drain" | "metadata_only"
  ) => {
    const localPort = which === "source" ? SOURCE_HELPER_LOCAL_PORT : TARGET_HELPER_LOCAL_PORT;
    const deviceId = which === "source" ? state.sourceDeviceId : state.targetDeviceId;
    await runBatteryDiagnosticFlow({
      which,
      targetDropPct,
      mode,
      workflowMode,
      deviceId,
      localPort,
      sleep,
      setRunTriggered: (w, value) => setBatteryRunTriggeredByWhich((prev) => ({ ...prev, [w]: value })),
      setMsg: (w, message) => setBatteryDiagMsgByWhich((prev) => ({ ...prev, [w]: message })),
      setDiag: (w, status) => setBatteryDiagByWhich((prev) => ({ ...prev, [w]: status })),
      setHelperReady: (w, ready) => dispatch({ type: "setHelperReady", which: w, ready }),
      gotoProgress: () => dispatch({ type: "goto", step: "progress" })
    });
  };

  const resetBatteryDiagnostic = async (which: "source" | "target") => {
    const localPort = which === "source" ? SOURCE_HELPER_LOCAL_PORT : TARGET_HELPER_LOCAL_PORT;
    await resetBatteryDiagnosticFlow({
      which,
      localPort,
      setRunTriggered: (w, value) => setBatteryRunTriggeredByWhich((prev) => ({ ...prev, [w]: value })),
      setMsg: (w, message) => setBatteryDiagMsgByWhich((prev) => ({ ...prev, [w]: message })),
      setDiag: (w, status) => setBatteryDiagByWhich((prev) => ({ ...prev, [w]: status }))
    });
  };

  useHelperHeartbeat({
    isTauri,
    sourceDeviceId: state.sourceDeviceId,
    targetDeviceId: state.targetDeviceId,
    sourceStatus: state.sourceStatus,
    targetStatus: state.targetStatus,
    sourceHelperReady: state.sourceHelperReady,
    targetHelperReady: state.targetHelperReady,
    workflowMode,
    step: state.step,
    stateRef,
    helperLinkRef,
    setHelperLinkByWhich,
    setHelperMsgByWhich,
    dispatch
  });

  useEffect(() => {
    if (!transferAutoOpenResults) return;
    if (state.step !== "progress") return;
    if (state.transfer.status !== "completed") return;
    if (!state.transfer.report) return;
    dispatch({ type: "goto", step: "results" });
  }, [state.step, state.transfer.status, state.transfer.report, transferAutoOpenResults]);

  useEffect(() => {
    if (workflowMode !== "diagnostics") return;
    if (diagnosticsTrack !== "battery") return;
    if (state.step !== "progress") return;
    const d = batteryDiagByWhich.source;
    const mode = batteryRunModeByWhich.source;
    const triggered = batteryRunTriggeredByWhich.source;
    if (!triggered) return;
    if (!d?.ok) return;
    const vendorAvailable = typeof d.vendorHealthPct === "number" || typeof d.vendorFullChargeMah === "number" || typeof d.cycleCount === "number";
    if (mode === "metadata_only") {
      if (!vendorAvailable) return;
      dispatch({ type: "goto", step: "results" });
      return;
    }
    if (mode === "auto" && vendorAvailable) {
      dispatch({ type: "goto", step: "results" });
      return;
    }
    if (d.phase !== "completed") return;
    if (!d.usbConnected) return;
    dispatch({ type: "goto", step: "results" });
  }, [workflowMode, diagnosticsTrack, state.step, batteryDiagByWhich.source, batteryRunModeByWhich.source, batteryRunTriggeredByWhich.source]);

  useEffect(() => {
    if (workflowMode !== "diagnostics") return;
    setDeviceHealthSuite(null);
    setDeviceHealthMsg(null);
    setChargingDiag(null);
    setChargingDiagBusy(false);
    setChargingDiagMsg(null);
    healthAutoRunKeyRef.current = null;
  }, [workflowMode, state.sourceDeviceId]);
  useEffect(() => {
    if (workflowMode !== "transfer") return;
    setCloneAssistBusyKey(null);
    setCloneAssistMsg(null);
    setCloneProbeByKey({});
    setCloneAssistIssuesOnly(false);
    cloneAutoVerifyKeyRef.current = null;
  }, [workflowMode, state.targetDeviceId]);

  const goPrev = () => {
    if (workflowMode !== "diagnostics") {
      if (state.step === "select" && state.targetDeviceId.startsWith("disk:")) return dispatch({ type: "goto", step: "select_target" });
      if (state.step === "select_target" && state.sourceDeviceId.startsWith("file:")) return dispatch({ type: "goto", step: "select_source" });
    }
    dispatch({ type: "goto", step: activeSteps[Math.max(0, idx - 1)]!.id });
  };
  const goNext = () => {
    if (state.step === "welcome") {
      if (workflowMode) dispatch({ type: "goto", step: "select_source" });
      return;
    }
    if (workflowMode !== "diagnostics") {
      if (state.step === "select_target" && state.targetDeviceId.startsWith("disk:")) return dispatch({ type: "goto", step: "select" });
      if (state.step === "setup_source" && state.sourceDeviceId.startsWith("file:")) return dispatch({ type: "goto", step: "select_target" });
      if (state.step === "setup_target" && state.targetDeviceId.startsWith("disk:")) return dispatch({ type: "goto", step: "select" });
    }
    dispatch({ type: "goto", step: activeSteps[Math.min(activeSteps.length - 1, idx + 1)]!.id });
  };

  const resetSession = () => {
    setWorkflowMode(null);
    setDiagnosticsTrack("battery");
    setBackupRootDir(null);
    setRestoreDir(null);
    setBackupEncryptEnabled(false);
    setBackupEncryptPassphrase("");
    setBackupRestorePassphrase("");
    setSourceBackupEncrypted(false);
    setCleanupModeEnabled(transferDefaultCleanupMode);
    setCleanupRemoveTransferFolders(false);
    setComplianceModeEnabled(transferDefaultComplianceMode);
    setAppMigrationBusy(false);
    setAppMigrationMsg(null);
    setSourceCounts(null);
    setSourceCountsMsg(null);
    setBatteryRunTriggeredByWhich({ source: false, target: false });
    setBatteryRunModeByWhich({ source: "auto", target: "auto" });
    setBatteryTargetDropByWhich({ source: 5, target: 5 });
    setDeviceHealthSuite(null);
    setDeviceHealthBusy(false);
    setDeviceHealthMsg(null);
    setChargingDiag(null);
    setChargingDiagBusy(false);
    setChargingDiagMsg(null);
    setCloneAssistBusyKey(null);
    setCloneAssistMsg(null);
    setCloneProbeByKey({});
    setCloneAssistIssuesOnly(false);
    setIosPageOpen(false);
    resetHelperSessionState();
    healthAutoRunKeyRef.current = null;
    cloneAutoVerifyKeyRef.current = null;
    dispatch({ type: "reset" });
  };
  const requestResetSession = () => {
    if (confirmResetSession) {
      setResetConfirmOpen(true);
      return;
    }
    resetSession();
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

  const refreshSourceCounts = async () => {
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
  };

  useEffect(() => {
    if (state.step !== "welcome" && iosPageOpen) setIosPageOpen(false);
  }, [state.step, iosPageOpen]);

  const stepContent = (
    <>
      {state.step === "welcome" ? (
        iosPageOpen ? (
          <IosToolsPage
            initialFlow={iosStartFlow}
            iosBackend={isTauri ? iosBackend : null}
            iosScanData={isTauri ? iosScanData : null}
            iosShowRawOutput={iosShowRawOutput}
            iosLastScanAt={isTauri ? iosLastScanAt : null}
            iosMockEnabled={isTauri ? iosMockEnabled : false}
            iosActionMsg={isTauri ? iosActionMsg : null}
            iosOperationProgress={isTauri ? iosOperationProgress : null}
            onPairIosDevice={(udid) => void pairIosDevice(udid)}
            onBackupIosDevice={(udid) => void backupIosDeviceToDisk(udid)}
            onRestoreFromBackupIosDevice={(udid) => void restoreIosDeviceFromBackup(udid)}
            onUpdateIosDevice={(udid) => void updateIosDevice(udid)}
            onRestoreIosDevice={(udid) => void restoreIosDevice(udid)}
            onBack={() => setIosPageOpen(false)}
          />
        ) : (
          <WelcomeScreen
            selectedMode={workflowMode}
            iosToolsReady={!!iosBackend?.ready}
            iosSummaryLabel={
              !iosBackend
                ? "Checking…"
                : !iosBackend.ready
                  ? "Setup required"
                  : iosScanData.error
                    ? "Needs attention"
                    : `${iosScanData.devices.filter((d) => d.state === "ready").length}/${iosScanData.devices.length || 0} ready`
            }
            onOpenIosFlow={(flow) => openIosToolsFlow(flow)}
            onChooseTransferMenu={() => {
              setWorkflowMode("transfer");
            }}
            onStartTransfer={() => {
              setWorkflowMode("transfer");
              setCleanupModeEnabled(transferDefaultCleanupMode);
              setComplianceModeEnabled(transferDefaultComplianceMode);
              dispatch({ type: "goto", step: "select_source" });
            }}
            onChooseDiagnostics={() => {
              setWorkflowMode("diagnostics");
              setDiagnosticsTrack("battery");
            }}
            onChooseDiagnosticsTrack={(track) => {
              setWorkflowMode("diagnostics");
              setDiagnosticsTrack(track);
              dispatch({ type: "goto", step: "select_source" });
            }}
          />
        )
      ) : null}

      {state.step === "select_source" ? (
        <>
          <DevicePicker
            title={workflowMode === "diagnostics" ? "Select the phone to test" : "Select the source phone"}
            devices={pickerDevices}
            selectedId={state.sourceDeviceId}
            onSelect={(id) => selectDeviceAndAdvance("source", id)}
            emptyHint={sourcePickerEmptyHint}
            extras={
              workflowMode === "diagnostics" ? null : (
                <button
                  type="button"
                  onClick={async () => {
                    if (!isTauri) return;
                    const dir = await pickFolder();
                    if (!dir) return;
                    selectFolderSourceAndAdvance(dir);
                  }}
                  className="w-full overflow-hidden rounded-2xl bg-white text-left ring-1 ring-slate-300/70 transition hover:ring-slate-300/70"
                >
                  <div className="bg-slate-50 px-6 py-6 ring-1 ring-inset ring-slate-200/80">
                    <div className="flex items-start justify-between gap-3">
                      <div className="text-xs font-semibold text-slate-500">Backup</div>
                      <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-300/70">Restore</span>
                    </div>
                    <div className="mt-4 grid place-items-center">
                      <div className="grid h-20 w-20 place-items-center rounded-3xl bg-white ring-1 ring-slate-300/70">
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
              )
            }
          />
        </>
      ) : null}

      {state.step === "setup_source" ? (
        <div className="space-y-6">
          <SetupConnectionCard
            title="Source phone"
            device={sourceDevice}
            connectionStatus={state.sourceStatus}
            helperBusy={helperAutoBusyByWhich.source}
            helperReady={state.sourceHelperReady}
            linkState={helperLinkByWhich.source}
            helperMsg={helperMsgByWhich.source}
            helperHealth={helperHealthByWhich.source}
            onRetry={() => {
              dispatch({ type: "setHelperReady", which: "source", ready: false });
              retryHelperSetup("source");
            }}
            advanced={
              isTauri && state.sourceStatus === "connected" && state.sourceDeviceId.startsWith("adb:") ? (
                <HelperControls
                  title="Advanced helper controls"
                  enabled
                  deviceId={state.sourceDeviceId}
                  localPort={SOURCE_HELPER_LOCAL_PORT}
                  externalBusy={helperAutoBusyByWhich.source}
                  onMessage={(m) => setHelperMsg("source", m)}
                  onHealth={(h) => {
                    setHelperHealth("source", h);
                    if (h?.ok) dispatch({ type: "setHelperReady", which: "source", ready: true });
                  }}
                />
              ) : null
            }
          />
        </div>
      ) : null}

      {workflowMode !== "diagnostics" && (state.step === "select_target" || state.step === "setup_target" || state.step === "select" || state.step === "progress" || state.step === "results") ? (
        <TransferWorkflowContent
          step={state.step}
          isTauri={isTauri}
          state={state}
          dispatch={dispatch}
          pickerDevices={pickerDevices}
          targetPickerEmptyHint={targetPickerEmptyHint}
          sourceDevice={sourceDevice}
          targetDevice={targetDevice}
          backupRootDir={backupRootDir}
          sourceCounts={sourceCounts}
          sourceCountsMsg={sourceCountsMsg}
          selectedSizeGb={selectedSizeGb}
          cleanupModeEnabled={cleanupModeEnabled}
          cleanupRemoveTransferFolders={cleanupRemoveTransferFolders}
          complianceModeEnabled={complianceModeEnabled}
          backupEncryptEnabled={backupEncryptEnabled}
          backupEncryptPassphrase={backupEncryptPassphrase}
          backupRestorePassphrase={backupRestorePassphrase}
          sourceBackupEncrypted={sourceBackupEncrypted}
          advancedLogsOpen={advancedLogsOpen}
          helperAutoBusyTarget={helperAutoBusyByWhich.target}
          helperLinkTarget={helperLinkByWhich.target}
          helperMsgTarget={helperMsgByWhich.target}
          helperHealthTarget={helperHealthByWhich.target}
          cloneAssistBusyKey={cloneAssistBusyKey}
          cloneAssistMsg={cloneAssistMsg}
          cloneProbeByKey={cloneProbeByKey}
          cloneAssistIssuesOnly={cloneAssistIssuesOnly}
          appMigrationBusy={appMigrationBusy}
          appMigrationMsg={appMigrationMsg}
          deviceHealthBusy={deviceHealthBusy}
          batteryDiagSource={batteryDiagByWhich.source}
          deviceHealthSuite={deviceHealthSuite}
          onSelectTarget={(id) => selectDeviceAndAdvance("target", id)}
          onPickDiskTarget={async () => {
            if (!isTauri) return;
            const dir = await pickFolder();
            if (!dir) return;
            selectDiskTargetAndAdvance(dir);
          }}
          onRetryTargetHelper={() => {
            dispatch({ type: "setHelperReady", which: "target", ready: false });
            retryHelperSetup("target");
          }}
          onSetTargetHelperMsg={(message) => setHelperMsg("target", message)}
          onSetTargetHelperHealth={(health) => setHelperHealth("target", health)}
          onRefreshSourceCounts={refreshSourceCounts}
          onStartTransfer={startTransfer}
          onCancelTransfer={cancelTransfer}
          onViewResults={() => dispatch({ type: "goto", step: "results" })}
          onSetAdvancedLogsOpen={setAdvancedLogsOpen}
          onToggleCleanupMode={() => setCleanupModeEnabled((v) => !v)}
          onToggleCleanupRemoveTransferFolders={() => setCleanupRemoveTransferFolders((v) => !v)}
          onToggleComplianceMode={() => setComplianceModeEnabled((v) => !v)}
          onToggleBackupEncryptEnabled={() => setBackupEncryptEnabled((v) => !v)}
          onSetBackupEncryptPassphrase={setBackupEncryptPassphrase}
          onSetBackupRestorePassphrase={setBackupRestorePassphrase}
          onDownloadDeviceHealthSuite={downloadDeviceHealthSuite}
          onDownloadDiagnosticsJson={downloadDiagnosticsJson}
          onDownloadHandoff={downloadHandoff}
          onDownloadReport={downloadReport}
          onResetSession={requestResetSession}
          onOpenCloneTaskScreen={openCloneTaskScreen}
          onAutoVerifyCloneSetup={autoVerifyCloneSetup}
          onToggleCloneAssistIssuesOnly={() => setCloneAssistIssuesOnly((v) => !v)}
          onAnalyzeAppMigration={async () => {
            await analyzeAppMigration(setAppMigrationBusy, setAppMigrationMsg);
          }}
          hasTransferReport={!!state.transfer.report}
        />
      ) : null}

      {state.step === "select" ? (
        workflowMode === "diagnostics" ? (
          <DiagnosticsWorkflowContent
            step={state.step}
            state={state}
            isTauri={isTauri}
            diagnosticsTrack={diagnosticsTrack}
            setDiagnosticsTrack={setDiagnosticsTrack}
            batteryDiagSource={batteryDiagByWhich.source}
            batteryDiagMsgSource={batteryDiagMsgByWhich.source}
            batteryTargetDropSource={batteryTargetDropByWhich.source}
            batteryRunModeSource={batteryRunModeByWhich.source}
            setBatteryRunModeSource={(mode) => setBatteryRunModeByWhich((prev) => ({ ...prev, source: mode }))}
            setBatteryRunTriggeredSource={(value) => setBatteryRunTriggeredByWhich((prev) => ({ ...prev, source: value }))}
            setBatteryTargetDropSource={(drop) => setBatteryTargetDropByWhich((prev) => ({ ...prev, source: drop }))}
            runBatteryDiagnostic={runBatteryDiagnostic}
            resetBatteryDiagnostic={resetBatteryDiagnostic}
            effectiveContinueCheck={effectiveContinueCheck}
            chargingDiagBusy={chargingDiagBusy}
            chargingDiag={chargingDiag}
            chargingDiagMsg={chargingDiagMsg}
            startChargingDiagnostic={startChargingDiagnostic}
            resetChargingDiagnostic={resetChargingDiagnostic}
            deviceHealthSuite={deviceHealthSuite}
            deviceHealthMsg={deviceHealthMsg}
            deviceHealthBusy={deviceHealthBusy}
            runDeviceHealthSuite={runDeviceHealthSuite}
            downloadDeviceHealthSuite={downloadDeviceHealthSuite}
            downloadDiagnosticsJson={downloadDiagnosticsJson}
            hasTransferReport={!!state.transfer.report}
            onDownloadHandoff={downloadHandoff}
            onDownloadReport={downloadReport}
            onResetSession={requestResetSession}
          />
        ) : null
      ) : null}

      {state.step === "progress" ? (
        workflowMode === "diagnostics" ? (
          <DiagnosticsWorkflowContent
            step={state.step}
            state={state}
            isTauri={isTauri}
            diagnosticsTrack={diagnosticsTrack}
            setDiagnosticsTrack={setDiagnosticsTrack}
            batteryDiagSource={batteryDiagByWhich.source}
            batteryDiagMsgSource={batteryDiagMsgByWhich.source}
            batteryTargetDropSource={batteryTargetDropByWhich.source}
            batteryRunModeSource={batteryRunModeByWhich.source}
            setBatteryRunModeSource={(mode) => setBatteryRunModeByWhich((prev) => ({ ...prev, source: mode }))}
            setBatteryRunTriggeredSource={(value) => setBatteryRunTriggeredByWhich((prev) => ({ ...prev, source: value }))}
            setBatteryTargetDropSource={(drop) => setBatteryTargetDropByWhich((prev) => ({ ...prev, source: drop }))}
            runBatteryDiagnostic={runBatteryDiagnostic}
            resetBatteryDiagnostic={resetBatteryDiagnostic}
            effectiveContinueCheck={effectiveContinueCheck}
            chargingDiagBusy={chargingDiagBusy}
            chargingDiag={chargingDiag}
            chargingDiagMsg={chargingDiagMsg}
            startChargingDiagnostic={startChargingDiagnostic}
            resetChargingDiagnostic={resetChargingDiagnostic}
            deviceHealthSuite={deviceHealthSuite}
            deviceHealthMsg={deviceHealthMsg}
            deviceHealthBusy={deviceHealthBusy}
            runDeviceHealthSuite={runDeviceHealthSuite}
            downloadDeviceHealthSuite={downloadDeviceHealthSuite}
            downloadDiagnosticsJson={downloadDiagnosticsJson}
            hasTransferReport={!!state.transfer.report}
            onDownloadHandoff={downloadHandoff}
            onDownloadReport={downloadReport}
            onResetSession={requestResetSession}
          />
        ) : null
      ) : null}

      {state.step === "results" ? (
        workflowMode === "diagnostics" ? (
          <div className="space-y-6">
            <DiagnosticsWorkflowContent
              step={state.step}
              state={state}
              isTauri={isTauri}
              diagnosticsTrack={diagnosticsTrack}
              setDiagnosticsTrack={setDiagnosticsTrack}
              batteryDiagSource={batteryDiagByWhich.source}
              batteryDiagMsgSource={batteryDiagMsgByWhich.source}
              batteryTargetDropSource={batteryTargetDropByWhich.source}
              batteryRunModeSource={batteryRunModeByWhich.source}
              setBatteryRunModeSource={(mode) => setBatteryRunModeByWhich((prev) => ({ ...prev, source: mode }))}
              setBatteryRunTriggeredSource={(value) => setBatteryRunTriggeredByWhich((prev) => ({ ...prev, source: value }))}
              setBatteryTargetDropSource={(drop) => setBatteryTargetDropByWhich((prev) => ({ ...prev, source: drop }))}
              runBatteryDiagnostic={runBatteryDiagnostic}
              resetBatteryDiagnostic={resetBatteryDiagnostic}
              effectiveContinueCheck={effectiveContinueCheck}
              chargingDiagBusy={chargingDiagBusy}
              chargingDiag={chargingDiag}
              chargingDiagMsg={chargingDiagMsg}
              startChargingDiagnostic={startChargingDiagnostic}
              resetChargingDiagnostic={resetChargingDiagnostic}
              deviceHealthSuite={deviceHealthSuite}
              deviceHealthMsg={deviceHealthMsg}
              deviceHealthBusy={deviceHealthBusy}
              runDeviceHealthSuite={runDeviceHealthSuite}
              downloadDeviceHealthSuite={downloadDeviceHealthSuite}
              downloadDiagnosticsJson={downloadDiagnosticsJson}
              hasTransferReport={!!state.transfer.report}
              onDownloadHandoff={downloadHandoff}
              onDownloadReport={downloadReport}
              onResetSession={requestResetSession}
            />
          </div>
        ) : null
      ) : null}
    </>
  );

  return (
    <div className="h-dvh overflow-hidden">
      {state.step === "welcome" ? (
        <main className={["relative grid h-dvh place-items-center overflow-hidden", uiCompactMode ? "p-2 sm:p-3 lg:p-4" : "p-3 sm:p-4 lg:p-5"].join(" ")}>
          <div className="absolute left-3 top-3 z-10 sm:left-4 sm:top-4 lg:left-5 lg:top-5">
            <div className="app-step-chip inline-flex items-center gap-3 rounded-full px-4 py-2 text-sm font-semibold text-slate-700">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-slate-100 ring-1 ring-slate-200">
                <LogoMark />
              </span>
              Phone Transfer Desk
            </div>
          </div>
          <div className="absolute right-3 top-3 z-10 sm:right-4 sm:top-4 lg:right-5 lg:top-5">
            <button
              type="button"
              className="app-toolbar-button rounded-2xl px-3.5 py-2.5 text-sm font-bold transition focus:outline-none focus:ring-2 focus:ring-cyan-500/35"
              onClick={() => setSettingsOpen(true)}
            >
              Settings
            </button>
          </div>
          <div className="w-full max-w-6xl">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={state.step}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={stepTransition}
                className="w-full"
              >
                {stepContent}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      ) : (
        <main className={["h-dvh w-full overflow-hidden", uiCompactMode ? "p-2 sm:p-3 lg:p-5" : "p-2 sm:p-4 lg:p-8"].join(" ")}>
          <div className="app-shell h-full">
            <section className={["app-stage flex h-full w-full min-h-0 flex-col", uiCompactMode ? "p-3 sm:p-4 lg:p-6" : "p-4 sm:p-6 lg:p-8"].join(" ")}>
              <div className={["flex h-full min-h-0 flex-col", uiCompactMode ? "gap-4 sm:gap-5" : "gap-5 sm:gap-6"].join(" ")}>
                <header className="shrink-0 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="max-w-[74ch] min-w-0">
                      <div>
                        <div className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-600 ring-1 ring-slate-200">
                          {workflowMode === "diagnostics" ? "Diagnostics Workflow" : "Transfer Workflow"}
                        </div>
                        <h1 className={["font-bold tracking-tight text-slate-900", uiCompactMode ? "mt-1 text-[28px]" : "mt-1 text-[30px] sm:text-[32px]"].join(" ")}>
                          {activeSteps[idx]?.label ?? "Transfer"}
                        </h1>
                        <p className={uiCompactMode ? "mt-1 text-sm leading-5 text-slate-600" : "mt-1 max-w-[64ch] text-sm leading-5 text-slate-600"}>
                          {currentStepSubtitle}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className="app-toolbar-button rounded-2xl px-3 py-2 text-sm font-bold transition focus:outline-none focus:ring-2 focus:ring-cyan-500/35"
                        onClick={() => setHelpOpen(true)}
                      >
                        Help
                      </button>
                      <button
                        type="button"
                        className="app-toolbar-button rounded-2xl px-3 py-2 text-sm font-bold transition focus:outline-none focus:ring-2 focus:ring-cyan-500/35"
                        onClick={() => setSettingsOpen(true)}
                      >
                        Settings
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-3">
                    <section className="app-brand-card rounded-[18px] px-4 py-3 sm:px-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-3">
                            <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-500">Progress</div>
                            <div className="text-sm font-semibold text-slate-700">{Math.round(((idx + 1) / activeSteps.length) * 100)}%</div>
                            <div className={["inline-flex min-w-0 items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ring-1", effectiveContinueCheck.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200"].join(" ")}>
                              <span className="uppercase tracking-[0.12em]">{effectiveContinueCheck.ok ? "Ready" : "Attention needed"}</span>
                              <span className="hidden h-1 w-1 rounded-full bg-current opacity-40 sm:block" />
                              <span className="min-w-0 truncate text-slate-600">{effectiveContinueCheck.ok ? "Everything required for this stage is in place." : effectiveContinueCheck.reason}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                      <div
                        className="mt-3 grid gap-2"
                        style={{ gridTemplateColumns: `repeat(${activeSteps.length}, minmax(0, 1fr))` }}
                      >
                        {activeSteps.map((step, index) => {
                          const current = index === idx;
                          const done = index < idx;
                          return (
                            <button
                              key={step.id}
                              type="button"
                              onClick={() => {
                                if (index > idx) return;
                                dispatch({ type: "goto", step: step.id });
                              }}
                              disabled={index > idx}
                              className={[
                                "rounded-xl px-3 py-2 text-left transition",
                                current
                                  ? "bg-blue-50 ring-1 ring-blue-200"
                                  : done
                                    ? "bg-white ring-1 ring-slate-300 hover:bg-slate-50"
                                    : "bg-slate-50 ring-1 ring-slate-200 opacity-60"
                              ].join(" ")}
                            >
                              <div className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500">{done ? "Done" : current ? "Now" : "Next"}</div>
                              <div className="mt-0.5 text-sm font-semibold text-slate-900">{step.label}</div>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  </div>
                </header>

                <section className="min-h-0 flex-1 overflow-hidden rounded-[22px] bg-white p-4 ring-1 ring-slate-300 shadow-sm sm:p-5 lg:p-6">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={state.step}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -12 }}
                      transition={stepTransition}
                      className={["h-full overflow-y-auto pr-1", uiCompactMode ? "space-y-5 sm:space-y-6" : "space-y-6 sm:space-y-8"].join(" ")}
                    >
                      {stepContent}
                    </motion.div>
                  </AnimatePresence>
                </section>

                <div className="shrink-0 flex flex-col gap-3 rounded-[18px] bg-white px-5 py-3 ring-1 ring-slate-300 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                  <div>
                    <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-500">Next move</div>
                    <div className="mt-1 text-sm font-semibold text-slate-800">{effectiveContinueCheck.ok ? "This stage is complete." : effectiveContinueCheck.reason}</div>
                    {footerTips.length ? (
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">
                        {footerTips.map((tip) => (
                          <Tip key={tip}>{tip}</Tip>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <Button variant="secondary" disabled={idx === 0} onClick={goPrev}>
                      Back
                    </Button>
                    {!(workflowMode === "diagnostics" && (state.step === "select" || state.step === "progress")) ? (
                      <Button variant="primary" disabled={idx === activeSteps.length - 1 || !effectiveContinueCheck.ok} onClick={goNext}>
                        Continue
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            </section>
          </div>
        </main>
      )}

      <Drawer open={helpOpen} title="Help" onClose={() => setHelpOpen(false)}>
        <div className="space-y-3 text-sm text-slate-700">
          <div className="font-semibold text-slate-900">Quick checklist</div>
          <ul className="list-disc space-y-1 pl-5">
            <li>Use a reliable cable and keep both phones unlocked.</li>
            <li>If a phone shows “Unauthorized”, approve the prompt on the phone.</li>
            <li>If a phone shows “Not ready”, reconnect and try a different cable/port.</li>
          </ul>
          <div className="rounded-2xl bg-slate-50 px-5 py-4 ring-1 ring-slate-300/70">
            <div className="text-sm font-semibold text-slate-900">Support note</div>
            <div className="mt-1 text-sm text-slate-700">This screen is designed to be safe and calm in front of a customer.</div>
          </div>
        </div>
      </Drawer>

      <Dialog open={!!iosRestoreConfirmUdid} title="Confirm iOS Restore (Wipe)" onClose={() => setIosRestoreConfirmUdid(null)}>
        <div className="space-y-4">
          <div className="rounded-2xl border border-rose-200/70 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            This operation erases user data on the selected iOS device.
          </div>
          <div className="text-sm text-slate-700">UDID: <span className="font-mono text-xs">{iosRestoreConfirmUdid ?? "—"}</span></div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setIosRestoreConfirmUdid(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void confirmRestoreIosDevice()}>
              Restore (Wipe)
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={resetConfirmOpen} title="Confirm Session Reset" onClose={() => setResetConfirmOpen(false)}>
        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-200/70 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            This will clear the current workflow state and return to the welcome screen.
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setResetConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setResetConfirmOpen(false);
                resetSession();
              }}
            >
              Reset Session
            </Button>
          </div>
        </div>
      </Dialog>

      <Drawer open={settingsOpen} title="Settings" onClose={() => setSettingsOpen(false)}>
        <div className="space-y-5">
          <div className="grid gap-2">
            {[
              ["general", "General"],
              ["ios", "iOS"],
              ["transfer", "Transfer"],
              ["diagnostics", "Diagnostics"],
              ["advanced", "Advanced"]
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSettingsTab(id as typeof settingsTab)}
                className={[
                  "rounded-[18px] px-4 py-3 text-left text-xs font-bold uppercase tracking-[0.12em] ring-1 transition",
                  settingsTab === id
                    ? "bg-[linear-gradient(135deg,rgba(227,243,242,0.98),rgba(251,243,228,0.96))] text-cyan-800 ring-cyan-300/55"
                    : "bg-white/80 text-slate-600 ring-slate-300/60 hover:bg-white hover:ring-cyan-300/55"
                ].join(" ")}
              >
                {label}
              </button>
            ))}
          </div>

          {settingsTab === "general" ? (
            <div className="space-y-3">
              <ToggleRow
                checked={state.autoDetectDevices}
                onChange={() => dispatch({ type: "toggleAutoDetectDevices" })}
                label="Auto-Detect Android Devices"
                description="Continuously scan connected Android phones via ADB."
              />
              <ToggleRow
                checked={state.verify}
                onChange={() => dispatch({ type: "toggleVerify" })}
                label="Verify Transfer Hashes"
                description="Run hash verification after transfer modules complete."
              />
              <ToggleRow
                checked={uiCompactMode}
                onChange={() => setUiCompactMode((v) => !v)}
                label="Compact Layout"
                description="Use tighter spacing across the app to fit more content."
              />
              <ToggleRow
                checked={uiReducedMotion}
                onChange={() => setUiReducedMotion((v) => !v)}
                label="Reduced Motion"
                description="Reduce animated transitions between screens."
              />
              <ToggleRow
                checked={uiAdvancedLogsExpanded}
                onChange={() => setUiAdvancedLogsExpanded((v) => !v)}
                label="Expand Advanced Logs by Default"
                description="Open the transfer 'Advanced details' panel automatically."
              />
              <ToggleRow
                checked={confirmResetSession}
                onChange={() => setConfirmResetSession((v) => !v)}
                label="Confirm Session Reset"
                description="Require confirmation before clearing the current session."
              />
            </div>
          ) : null}

          {settingsTab === "ios" ? (
            <div className="space-y-3">
              <ToggleRow
                checked={iosMockEnabled}
                onChange={() => setIosMockEnabled((v) => !v)}
                label="Mock iOS Backend"
                description="Use simulated iOS devices and actions for testing without physical iPhones."
              />
              <ToggleRow
                checked={iosShowRawOutput}
                onChange={() => setIosShowRawOutput((v) => !v)}
                label="Show Raw iOS Scan Output"
                description="Display raw idevice scan output on the iOS tools page."
              />
              <ToggleRow
                checked={iosAllowWipeRestore}
                onChange={() => setIosAllowWipeRestore((v) => !v)}
                label="Allow iOS Wipe Restore"
                description="Enables the destructive 'Restore (wipe)' action on iOS tools page."
              />
              <ToggleRow
                checked={iosBackupEncryptedDefault}
                onChange={() => setIosBackupEncryptedDefault((v) => !v)}
                label="Encrypt iOS Backup by Default"
                description="When off, backup runs in unencrypted mode and may reduce migration completeness."
              />
              <ToggleRow
                checked={iosAutoRefreshOnOpen}
                onChange={() => setIosAutoRefreshOnOpen((v) => !v)}
                label="Auto-Refresh on iOS Page Open"
                description="Run an immediate readiness + scan refresh when opening iOS tools."
              />
              <label className="flex items-center justify-between gap-3 rounded-2xl bg-white/88 px-5 py-4 ring-1 ring-slate-300/70">
                <span className="text-sm font-semibold text-stone-900">iOS Scan Interval</span>
                <select value={iosScanIntervalSec} onChange={(e) => setIosScanIntervalSec(Number(e.target.value))}>
                  <option value={5}>5s</option>
                  <option value={10}>10s</option>
                  <option value={15}>15s</option>
                  <option value={30}>30s</option>
                </select>
              </label>
            </div>
          ) : null}

          {settingsTab === "transfer" ? (
            <div className="space-y-3">
              <ToggleRow
                checked={state.removeHelperAfter}
                onChange={() => dispatch({ type: "toggleRemoveHelperAfter" })}
                label="Remove Helper After Transfer"
                description="Uninstall helper app from connected phones during cleanup."
              />
              <ToggleRow
                checked={transferAutoOpenResults}
                onChange={() => setTransferAutoOpenResults((v) => !v)}
                label="Auto-Open Results on Completion"
                description="When transfer completes on Progress, automatically switch to Results."
              />
              <ToggleRow
                checked={transferDefaultCleanupMode}
                onChange={() => setTransferDefaultCleanupMode((v) => !v)}
                label="Default Cleanup Mode"
                description="Enable cleanup mode automatically when starting a new transfer workflow."
              />
              <ToggleRow
                checked={transferDefaultComplianceMode}
                onChange={() => setTransferDefaultComplianceMode((v) => !v)}
                label="Default Compliance Mode"
                description="Enable report redaction automatically when starting a new transfer workflow."
              />
              <div className="flex justify-end">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setCleanupModeEnabled(transferDefaultCleanupMode);
                    setComplianceModeEnabled(transferDefaultComplianceMode);
                  }}
                >
                  Apply Defaults Now
                </Button>
              </div>
            </div>
          ) : null}

          {settingsTab === "diagnostics" ? (
            <div className="space-y-3">
              <ToggleRow
                checked={diagnosticsAutoRunHealth}
                onChange={() => setDiagnosticsAutoRunHealth((v) => !v)}
                label="Auto-Run Health Suite"
                description="In diagnostics health flow, automatically run suite when reaching results."
              />
            </div>
          ) : null}

          {settingsTab === "advanced" ? (
            <div className="rounded-2xl bg-slate-50 px-5 py-4 text-sm text-slate-700 ring-1 ring-slate-300/70">
              These settings are persisted locally in browser storage for this desktop app profile.
            </div>
          ) : null}
        </div>
      </Drawer>
    </div>
  );
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms));
}
