import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { DeviceConnectionStatus, DeviceInfo, DeviceSlot } from "./model/types";
import type { ModuleResult, TransferLog, TransferReport } from "./model/types";
import type { CloneSetupProbeResult, CloneTaskKey } from "./model/types";
import { steps } from "./wizard/steps";
import type { StepId } from "./wizard/steps";
import { DevicePicker, IosToolsPage, LogPanel, ResultsPanel, StepList, TipRow, WelcomeScreen } from "./wizard/Panels";
import { EndpointCard, HelperControls } from "./wizard/advancedTools";
import { STEP_TRANSITION, SetupConnectionCard, adbFriendlyStateLabel, adbStateToConnStatus } from "./wizard/setupCards";
import type { HelperLinkState } from "./wizard/setupCards";
import { canContinueFrom, createInitialWizardState, stepSubtitle, wizardReducer } from "./wizard/state";
import { buildEffectiveContinueCheck } from "./wizard/continueCheck";
import { classifyTransferError } from "./transfer/errors";
import { applyComplianceProfile, withComplianceExportHash } from "./transfer/compliance";
import { attachHandoffPackage, renderHandoffSheet } from "./transfer/handoff";
import { runRealTransferEngine } from "./transfer/engine";
import type { TransferModuleProgressPatch } from "./transfer/engineTypes";
import { buildTransferReport } from "./transfer/report";
import { buildDeviceHealthSuite, renderDeviceHealthSuiteText } from "./diagnostics/healthSuite";
import { buildDiagnosticsExport } from "./diagnostics/export";
import { BatteryDiagnosticCard } from "./diagnostics/BatteryDiagnosticCard";
import { ChargingAutoCard } from "./diagnostics/ChargingAutoCard";
import { DiagnosticsActionBar } from "./diagnostics/DiagnosticsActionBar";
import { DiagnosticsResultsCards } from "./diagnostics/DiagnosticsResultsCards";
import { resetBatteryDiagnosticFlow, runBatteryDiagnosticFlow } from "./diagnostics/batteryFlow";
import { useBatteryDiagnosticPolling } from "./diagnostics/useBatteryDiagnosticPolling";
import { HELPER_MIN_SDK, estimateApiLevel } from "./helper/compat";
import { createHelperLinkState } from "./helper/linkState";
import { useHelperAutoSetup } from "./helper/useHelperAutoSetup";
import { useHelperHeartbeat } from "./helper/useHelperHeartbeat";
import { useHelperPermissionSync } from "./helper/useHelperPermissionSync";
import { useSourceCounts } from "./helper/useSourceCounts";
import { useAdbDeviceScan } from "./native/useAdbDeviceScan";
import { readBackupEncryptionMeta } from "./backup/encryption";
import { LogoMark } from "./ui/icons";
import { Button, Dialog, Tip, ToggleRow, Progress } from "./ui/primitives";
import { adbDeviceId, adbDeviceToDeviceInfo, adbShell, getTauriInvoke } from "./native/adb";
import type { AdbDevice } from "./native/adb";
import { pickFolder } from "./native/fs";
import {
  createMockIosBackendStatus,
  createMockIosScanResult,
  iosBackendStatus as fetchIosBackendStatus,
  iosBackupToDisk,
  iosFirmwareRestore,
  iosFirmwareUpdate,
  iosPair,
  iosRestoreFromBackup,
  iosScan,
  type IosBackendStatus,
  type IosFirmwareStage,
  type IosScanResult
} from "./native/ios";
import {
  adbForwardHelperPort,
  helperGetCounts,
  type BatteryDiagnosticStatus,
  type ChargingDiagnosticStatus,
  helperGetChargingDiagnostic,
  helperResetChargingDiagnostic,
  helperStartChargingDiagnostic,
  HELPER_REMOTE_PORT,
  SOURCE_HELPER_LOCAL_PORT,
  TARGET_HELPER_LOCAL_PORT
} from "./native/helper";
import { PiBatteryChargingVerticalFill, PiCheckCircleFill, PiHourglassHighFill, PiPlugChargingFill } from "react-icons/pi";

export default function App() {
  const [workflowMode, setWorkflowMode] = useState<"transfer" | "diagnostics" | null>(null);
  const [diagnosticsTrack, setDiagnosticsTrack] = useState<"battery" | "health">("battery");
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [iosPageOpen, setIosPageOpen] = useState(false);
  const [iosStartFlow, setIosStartFlow] = useState<"pick" | "clone" | "backup_restore" | "firmware" | "readiness">("pick");
  const [iosRestoreConfirmUdid, setIosRestoreConfirmUdid] = useState<string | null>(null);
  const [settingsTab, setSettingsTab] = useState<"general" | "ios" | "transfer" | "diagnostics" | "advanced">("general");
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
  const [helperLinkByWhich, setHelperLinkByWhich] = useState<{ source: HelperLinkState; target: HelperLinkState }>({
    source: createHelperLinkState(),
    target: createHelperLinkState()
  });
  const helperLinkRef = useRef(helperLinkByWhich);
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
  const [cleanupModeEnabled, setCleanupModeEnabled] = useState(() => window.localStorage.getItem("phone_transfer_transfer_default_cleanup") === "1");
  const [cleanupRemoveTransferFolders, setCleanupRemoveTransferFolders] = useState(false);
  const [complianceModeEnabled, setComplianceModeEnabled] = useState(() => window.localStorage.getItem("phone_transfer_transfer_default_compliance") === "1");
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
  const [iosBackend, setIosBackend] = useState<IosBackendStatus | null>(null);
  const [iosScanData, setIosScanData] = useState<IosScanResult>({ devices: [] });
  const [iosLastScanAt, setIosLastScanAt] = useState<number | null>(null);
  const [iosActionMsg, setIosActionMsg] = useState<string | null>(null);
  const [iosOperationProgress, setIosOperationProgress] = useState<{
    operation: string;
    status: "running" | "completed" | "failed";
    stages: IosFirmwareStage[];
    currentStage: string | null;
    updatedAt: number;
  } | null>(null);
  const [iosShowRawOutput, setIosShowRawOutput] = useState(() => window.localStorage.getItem("phone_transfer_ios_show_raw") !== "0");
  const [iosAllowWipeRestore, setIosAllowWipeRestore] = useState(() => window.localStorage.getItem("phone_transfer_ios_allow_wipe_restore") === "1");
  const [iosBackupEncryptedDefault, setIosBackupEncryptedDefault] = useState(() => window.localStorage.getItem("phone_transfer_ios_backup_encrypted_default") !== "0");
  const [iosScanIntervalSec, setIosScanIntervalSec] = useState<number>(() => {
    const raw = Number(window.localStorage.getItem("phone_transfer_ios_scan_interval_sec") ?? "10");
    return Number.isFinite(raw) && raw >= 5 && raw <= 60 ? raw : 10;
  });
  const [iosAutoRefreshOnOpen, setIosAutoRefreshOnOpen] = useState(() => window.localStorage.getItem("phone_transfer_ios_auto_refresh_on_open") !== "0");
  const [transferAutoOpenResults, setTransferAutoOpenResults] = useState(() => window.localStorage.getItem("phone_transfer_transfer_auto_results") !== "0");
  const [transferDefaultCleanupMode, setTransferDefaultCleanupMode] = useState(() => window.localStorage.getItem("phone_transfer_transfer_default_cleanup") === "1");
  const [transferDefaultComplianceMode, setTransferDefaultComplianceMode] = useState(() => window.localStorage.getItem("phone_transfer_transfer_default_compliance") === "1");
  const [diagnosticsAutoRunHealth, setDiagnosticsAutoRunHealth] = useState(() => window.localStorage.getItem("phone_transfer_diag_auto_health") !== "0");
  const [uiReducedMotion, setUiReducedMotion] = useState(() => window.localStorage.getItem("phone_transfer_ui_reduced_motion") === "1");
  const [uiCompactMode, setUiCompactMode] = useState(() => window.localStorage.getItem("phone_transfer_ui_compact_mode") === "1");
  const [uiAdvancedLogsExpanded, setUiAdvancedLogsExpanded] = useState(() => window.localStorage.getItem("phone_transfer_ui_adv_logs_expanded") === "1");
  const [advancedLogsOpen, setAdvancedLogsOpen] = useState(() => window.localStorage.getItem("phone_transfer_ui_adv_logs_expanded") === "1");
  const [confirmResetSession, setConfirmResetSession] = useState(() => window.localStorage.getItem("phone_transfer_confirm_reset_session") !== "0");
  const [iosMockEnabled, setIosMockEnabled] = useState(() => {
    const w = window as unknown as { __PHONE_TRANSFER_IOS_MOCK__?: boolean };
    const persisted = window.localStorage.getItem("phone_transfer_ios_mock");
    return ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_IOS_MOCK === "1") || w.__PHONE_TRANSFER_IOS_MOCK__ === true || persisted === "1";
  });

  const [state, dispatch] = useReducer(wizardReducer, undefined, () => createInitialWizardState());
  const stateRef = useRef(state);
  const helperAutoSetupInFlightRef = useRef<{ source: boolean; target: boolean }>({ source: false, target: false });
  const helperAutoSetupAttemptForDeviceRef = useRef<{ source: string | null; target: string | null }>({ source: null, target: null });
  const healthAutoRunKeyRef = useRef<string | null>(null);
  const cloneAutoVerifyKeyRef = useRef<string | null>(null);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    helperLinkRef.current = helperLinkByWhich;
  }, [helperLinkByWhich]);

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
  const transferLogsRef = useRef<TransferLog[]>([]);
  const transferModuleResultsRef = useRef<ModuleResult[]>([]);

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

  const refreshIos = useCallback(async (): Promise<IosScanResult | null> => {
    if (!isTauri) return null;
    if (iosMockEnabled) {
      setIosBackend(createMockIosBackendStatus());
      const mockScan = createMockIosScanResult();
      setIosScanData(mockScan);
      setIosLastScanAt(Date.now());
      return mockScan;
    }
    const [backend, scan] = await Promise.all([
      fetchIosBackendStatus().catch((e: unknown) => ({
        ready: false,
        tools: [{ name: "ios_backend_status", present: false, error: e instanceof Error ? e.message : String(e) }]
      })),
      iosScan().catch((e: unknown) => ({ devices: [], error: e instanceof Error ? e.message : String(e) }))
    ]);
    setIosBackend(backend);
    setIosScanData(scan);
    setIosLastScanAt(Date.now());
    return scan;
  }, [isTauri, iosMockEnabled]);

  useEffect(() => {
    if (!isTauri) return;
    let canceled = false;
    const tick = async () => {
      await refreshIos();
      if (canceled) return;
    };
    void tick();
    const id = window.setInterval(() => void tick(), iosScanIntervalSec * 1000);
    return () => {
      canceled = true;
      window.clearInterval(id);
    };
  }, [isTauri, refreshIos, iosScanIntervalSec]);

  useEffect(() => {
    window.localStorage.setItem("phone_transfer_ios_mock", iosMockEnabled ? "1" : "0");
  }, [iosMockEnabled]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_ios_show_raw", iosShowRawOutput ? "1" : "0");
  }, [iosShowRawOutput]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_ios_allow_wipe_restore", iosAllowWipeRestore ? "1" : "0");
  }, [iosAllowWipeRestore]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_ios_backup_encrypted_default", iosBackupEncryptedDefault ? "1" : "0");
  }, [iosBackupEncryptedDefault]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_ios_scan_interval_sec", String(iosScanIntervalSec));
  }, [iosScanIntervalSec]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_ios_auto_refresh_on_open", iosAutoRefreshOnOpen ? "1" : "0");
  }, [iosAutoRefreshOnOpen]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_transfer_auto_results", transferAutoOpenResults ? "1" : "0");
  }, [transferAutoOpenResults]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_transfer_default_cleanup", transferDefaultCleanupMode ? "1" : "0");
  }, [transferDefaultCleanupMode]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_transfer_default_compliance", transferDefaultComplianceMode ? "1" : "0");
  }, [transferDefaultComplianceMode]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_diag_auto_health", diagnosticsAutoRunHealth ? "1" : "0");
  }, [diagnosticsAutoRunHealth]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_ui_reduced_motion", uiReducedMotion ? "1" : "0");
  }, [uiReducedMotion]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_ui_compact_mode", uiCompactMode ? "1" : "0");
  }, [uiCompactMode]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_ui_adv_logs_expanded", uiAdvancedLogsExpanded ? "1" : "0");
  }, [uiAdvancedLogsExpanded]);
  useEffect(() => {
    setAdvancedLogsOpen(uiAdvancedLogsExpanded);
  }, [uiAdvancedLogsExpanded]);
  useEffect(() => {
    window.localStorage.setItem("phone_transfer_confirm_reset_session", confirmResetSession ? "1" : "0");
  }, [confirmResetSession]);

  const pairIosDevice = async (udid: string) => {
    if (!isTauri) return;
    if (iosMockEnabled) {
      setIosScanData((prev) => ({
        ...prev,
        devices: prev.devices.map((d) =>
          d.udid === udid
            ? {
                ...d,
                state: "ready",
                readiness: { ...d.readiness, unlocked: true, trusted: true, paired: true, passcode_required: false, trust_prompt_pending: false },
                detail: null
              }
            : d
        )
      }));
      setIosActionMsg("Mock: pairing succeeded.");
      setIosOperationProgress({
        operation: "Pair Device",
        status: "completed",
        stages: [
          { stage: "pairing", message: "Pairing" },
          { stage: "verifying", message: "Verifying" }
        ],
        currentStage: "verifying",
        updatedAt: Date.now()
      });
      return;
    }
    setIosOperationProgress({
      operation: "Pair Device",
      status: "running",
      stages: [
        { stage: "pairing", message: "Pairing" },
        { stage: "verifying", message: "Verifying" }
      ],
      currentStage: "pairing",
      updatedAt: Date.now()
    });
    setIosActionMsg("Pairing iOS device…");
    try {
      const r = await iosPair(udid);
      setIosActionMsg(r.ok ? "Pairing succeeded." : r.detail ?? "Pairing failed.");
      setIosOperationProgress((prev) => ({
        operation: "Pair Device",
        status: r.ok ? "completed" : "failed",
        stages: prev?.stages ?? [],
        currentStage: "verifying",
        updatedAt: Date.now()
      }));
      await refreshIos();
    } catch (e: unknown) {
      setIosActionMsg(e instanceof Error ? e.message : String(e));
      setIosOperationProgress((prev) => ({
        operation: "Pair Device",
        status: "failed",
        stages: prev?.stages ?? [],
        currentStage: "pairing",
        updatedAt: Date.now()
      }));
    }
  };
  const updateIosDevice = async (udid: string) => {
    if (!isTauri) return;
    if (iosMockEnabled) {
      setIosActionMsg("Mock: update finished (completed).");
      return;
    }
    const device = iosScanData.devices.find((d) => d.udid === udid);
    const mode = device?.mode ?? "unknown";
    if (!(mode === "normal" || mode === "recovery")) {
      setIosActionMsg(`Update is not available in ${mode} mode. Put device in normal/recovery mode and retry.`);
      return;
    }
    setIosActionMsg("Starting iOS update…");
    setIosOperationProgress({
      operation: "Update iOS",
      status: "running",
      stages: [
        { stage: "waiting_for_device", message: "Pairing" },
        { stage: "preparing_firmware", message: "Preparing" },
        { stage: "sending_components", message: "Running" },
        { stage: "verifying", message: "Verifying" },
        { stage: "completed", message: "Finalizing" }
      ],
      currentStage: "waiting_for_device",
      updatedAt: Date.now()
    });
    try {
      const r = await iosFirmwareUpdate(udid);
      const stageSummary = r.stages.map((s) => s.stage).join(" -> ");
      const refreshed = await refreshIos();
      const post = refreshed?.devices.find((d) => d.udid === udid);
      const trustHint = post && (!post.readiness.trusted || !post.readiness.paired)
        ? " Device may require unlock + Trust + re-pair after update."
        : "";
      setIosActionMsg(
        r.ok
          ? `Update finished (${r.state}).${stageSummary ? ` Stages: ${stageSummary}` : ""}${trustHint}`
          : `Update failed (${r.state}): ${r.detail ?? "unknown error"}`
      );
      setIosOperationProgress({
        operation: "Update iOS",
        status: r.ok ? "completed" : "failed",
        stages: r.stages.length > 0 ? r.stages : [{ stage: "completed", message: "Completed" }],
        currentStage: r.stages.length > 0 ? r.stages[r.stages.length - 1]!.stage : "completed",
        updatedAt: Date.now()
      });
    } catch (e: unknown) {
      setIosActionMsg(e instanceof Error ? e.message : String(e));
      setIosOperationProgress((prev) => ({
        operation: "Update iOS",
        status: "failed",
        stages: prev?.stages ?? [],
        currentStage: prev?.currentStage ?? null,
        updatedAt: Date.now()
      }));
    }
  };

  const restoreIosDevice = async (udid: string) => {
    if (!isTauri) return;
    if (!iosAllowWipeRestore) {
      setIosActionMsg("Wipe restore is disabled in Settings > iOS.");
      return;
    }
    const device = iosScanData.devices.find((d) => d.udid === udid);
    const mode = device?.mode ?? "unknown";
    if (!(mode === "normal" || mode === "recovery" || mode === "dfu")) {
      setIosActionMsg(`Restore is not available in ${mode} mode.`);
      return;
    }
    setIosRestoreConfirmUdid(udid);
  };

  const backupIosDeviceToDisk = async (udid: string) => {
    if (!isTauri) return;
    const outputRoot = await pickFolder();
    if (!outputRoot) return;
    const encrypted = iosBackupEncryptedDefault;
    if (!encrypted) {
      const ok = window.confirm("Unencrypted backup selected. This may reduce migration completeness and security. Continue?");
      if (!ok) return;
    }
    let passphrase: string | undefined;
    if (encrypted) {
      const entered = window.prompt("Backup passphrase for encrypted iOS backup (minimum 8 characters).", "");
      if (entered === null) return;
      if (entered.trim().length < 8) {
        setIosActionMsg("Encrypted backup requires a passphrase with at least 8 characters.");
        return;
      }
      passphrase = entered.trim();
    }
    if (iosMockEnabled) {
      setIosActionMsg(`Mock: ${encrypted ? "encrypted" : "unencrypted"} backup completed in ${outputRoot}.`);
      setIosOperationProgress({
        operation: "Backup to Disk",
        status: "completed",
        stages: [
          { stage: "preparing", message: "Preparing" },
          { stage: "copying_data", message: "Backing up" },
          { stage: "verifying", message: "Verifying" },
          { stage: "backup_completed", message: "Finalizing" }
        ],
        currentStage: "backup_completed",
        updatedAt: Date.now()
      });
      return;
    }
    setIosActionMsg(`Starting iOS ${encrypted ? "encrypted" : "unencrypted"} backup…`);
    setIosOperationProgress({
      operation: "Backup to Disk",
      status: "running",
      stages: [
        { stage: "preparing", message: "Preparing" },
        { stage: "copying_data", message: "Backing up" },
        { stage: "verifying", message: "Verifying" },
        { stage: "backup_completed", message: "Finalizing" }
      ],
      currentStage: "preparing",
      updatedAt: Date.now()
    });
    try {
      const r = await iosBackupToDisk(udid, outputRoot, encrypted, passphrase);
      const stageSummary = r.stages.map((s) => s.stage).join(" -> ");
      setIosActionMsg(
        r.ok
          ? `Backup finished (${r.state}). ${r.backup_path ? `Path: ${r.backup_path}. ` : ""}${stageSummary ? `Stages: ${stageSummary}` : ""}`.trim()
          : `Backup failed (${r.state}): ${r.detail ?? "unknown error"}`
      );
      setIosOperationProgress({
        operation: "Backup to Disk",
        status: r.ok ? "completed" : "failed",
        stages: r.stages.length > 0 ? r.stages : [{ stage: "backup_completed", message: "Completed" }],
        currentStage: r.stages.length > 0 ? r.stages[r.stages.length - 1]!.stage : "backup_completed",
        updatedAt: Date.now()
      });
      await refreshIos();
    } catch (e: unknown) {
      setIosActionMsg(e instanceof Error ? e.message : String(e));
      setIosOperationProgress((prev) => ({
        operation: "Backup to Disk",
        status: "failed",
        stages: prev?.stages ?? [],
        currentStage: prev?.currentStage ?? null,
        updatedAt: Date.now()
      }));
    }
  };

  const restoreIosDeviceFromBackup = async (udid: string) => {
    if (!isTauri) return;
    const backupPath = await pickFolder();
    if (!backupPath) return;
    const passphrase = window.prompt("Backup passphrase (if encrypted). Leave blank if not required.", "");
    if (passphrase === null) return;
    if (iosMockEnabled) {
      setIosActionMsg(`Mock: restore from backup completed using ${backupPath}.`);
      setIosOperationProgress({
        operation: "Restore from Backup",
        status: "completed",
        stages: [
          { stage: "starting_restore", message: "Pairing" },
          { stage: "restoring_data", message: "Restoring" },
          { stage: "restore_completed", message: "Finalizing" }
        ],
        currentStage: "restore_completed",
        updatedAt: Date.now()
      });
      return;
    }
    setIosActionMsg("Starting iOS restore from backup…");
    setIosOperationProgress({
      operation: "Restore from Backup",
      status: "running",
      stages: [
        { stage: "starting_restore", message: "Pairing" },
        { stage: "restoring_data", message: "Restoring" },
        { stage: "restore_completed", message: "Finalizing" }
      ],
      currentStage: "starting_restore",
      updatedAt: Date.now()
    });
    try {
      const r = await iosRestoreFromBackup(udid, backupPath, passphrase.trim() ? passphrase : undefined);
      const stageSummary = r.stages.map((s) => s.stage).join(" -> ");
      setIosActionMsg(
        r.ok
          ? `Restore from backup finished (${r.state}).${stageSummary ? ` Stages: ${stageSummary}` : ""}`
          : `Restore from backup failed (${r.state}): ${r.detail ?? "unknown error"}`
      );
      setIosOperationProgress({
        operation: "Restore from Backup",
        status: r.ok ? "completed" : "failed",
        stages: r.stages.length > 0 ? r.stages : [{ stage: "restore_completed", message: "Completed" }],
        currentStage: r.stages.length > 0 ? r.stages[r.stages.length - 1]!.stage : "restore_completed",
        updatedAt: Date.now()
      });
      await refreshIos();
    } catch (e: unknown) {
      setIosActionMsg(e instanceof Error ? e.message : String(e));
      setIosOperationProgress((prev) => ({
        operation: "Restore from Backup",
        status: "failed",
        stages: prev?.stages ?? [],
        currentStage: prev?.currentStage ?? null,
        updatedAt: Date.now()
      }));
    }
  };

  const confirmRestoreIosDevice = async () => {
    if (!isTauri) return;
    const udid = iosRestoreConfirmUdid;
    if (!udid) return;
    setIosRestoreConfirmUdid(null);
    if (iosMockEnabled) {
      setIosActionMsg("Mock: restore finished (completed).");
      setIosOperationProgress({
        operation: "Restore (Wipe)",
        status: "completed",
        stages: [
          { stage: "waiting_for_device", message: "Pairing" },
          { stage: "preparing_firmware", message: "Preparing" },
          { stage: "flashing", message: "Running" },
          { stage: "verifying", message: "Verifying" },
          { stage: "completed", message: "Finalizing" }
        ],
        currentStage: "completed",
        updatedAt: Date.now()
      });
      return;
    }
    setIosActionMsg("Starting iOS restore (wipe)…");
    setIosOperationProgress({
      operation: "Restore (Wipe)",
      status: "running",
      stages: [
        { stage: "waiting_for_device", message: "Pairing" },
        { stage: "preparing_firmware", message: "Preparing" },
        { stage: "flashing", message: "Running" },
        { stage: "verifying", message: "Verifying" },
        { stage: "completed", message: "Finalizing" }
      ],
      currentStage: "waiting_for_device",
      updatedAt: Date.now()
    });
    try {
      const r = await iosFirmwareRestore(udid);
      const stageSummary = r.stages.map((s) => s.stage).join(" -> ");
      const refreshed = await refreshIos();
      const post = refreshed?.devices.find((d) => d.udid === udid);
      const trustHint = post && (!post.readiness.trusted || !post.readiness.paired)
        ? " Device may require unlock + Trust + re-pair after restore."
        : "";
      setIosActionMsg(
        r.ok
          ? `Restore finished (${r.state}).${stageSummary ? ` Stages: ${stageSummary}` : ""}${trustHint}`
          : `Restore failed (${r.state}): ${r.detail ?? "unknown error"}`
      );
      setIosOperationProgress({
        operation: "Restore (Wipe)",
        status: r.ok ? "completed" : "failed",
        stages: r.stages.length > 0 ? r.stages : [{ stage: "completed", message: "Completed" }],
        currentStage: r.stages.length > 0 ? r.stages[r.stages.length - 1]!.stage : "completed",
        updatedAt: Date.now()
      });
    } catch (e: unknown) {
      setIosActionMsg(e instanceof Error ? e.message : String(e));
      setIosOperationProgress((prev) => ({
        operation: "Restore (Wipe)",
        status: "failed",
        stages: prev?.stages ?? [],
        currentStage: prev?.currentStage ?? null,
        updatedAt: Date.now()
      }));
    }
  };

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
    setHelperLinkByWhich({ source: createHelperLinkState(), target: createHelperLinkState() });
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
  const openIosToolsFlow = (flow: "pick" | "clone" | "backup_restore" | "firmware" | "readiness") => {
    setIosStartFlow(flow);
    setIosPageOpen(true);
    if (iosAutoRefreshOnOpen) {
      void refreshIos();
    }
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
    patch: TransferModuleProgressPatch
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

  const createBaseReport = (outcome: TransferReport["outcome"], modules: ModuleResult[]): TransferReport =>
    buildTransferReport({
      source: sourceSlot,
      target: targetSlot,
      verifyHashes: stateRef.current.verify,
      outcome,
      modules,
      logs: transferLogsRef.current
    });
  const applyCompliance = (report: TransferReport) => applyComplianceProfile(report, complianceModeEnabled);
  const withHandoffAndCompliance = (report: TransferReport) => applyCompliance(attachHandoffPackage(report));

  const runRealTransfer = async () => {
    if (!isTauri) throw new Error("Real transfer requires the desktop (Tauri) app.");
    if (transferAbortRef.current) throw new Error("Transfer already running.");

    const abort = new AbortController();
    transferAbortRef.current = abort;
    transferLogsRef.current = [...stateRef.current.transfer.logs];
    transferModuleResultsRef.current = [];
    dispatch({ type: "startTransfer" });

    try {
      const result = await runRealTransferEngine(
        {
          sourceDeviceId: stateRef.current.sourceDeviceId,
          targetDeviceId: stateRef.current.targetDeviceId,
          modules: stateRef.current.modules.map((m) => ({ key: m.key, label: m.label, enabled: m.enabled })),
          verify: stateRef.current.verify,
          sourceHelperReady: stateRef.current.sourceHelperReady,
          targetHelperReady: stateRef.current.targetHelperReady,
          removeHelperAfter: stateRef.current.removeHelperAfter
        },
        {
          backupRootDir,
          restoreDir,
          backupEncryptEnabled,
          backupEncryptPassphrase,
          backupRestorePassphrase,
          cleanupModeEnabled,
          cleanupRemoveTransferFolders
        },
        abort.signal,
        {
          appendLog: appendTransferLog,
          transferTick,
          setModuleProgress,
          onModuleRecorded: (moduleResult) => {
            transferModuleResultsRef.current = [...transferModuleResultsRef.current, moduleResult];
          },
          sleep
        }
      );
      const report = createBaseReport(result.outcome, result.modules);
      report.cleanup = { enabled: cleanupModeEnabled, actions: result.cleanupActions };
      dispatch({ type: "transferFinished", payload: { report: withHandoffAndCompliance(report) } });
    } catch (e: unknown) {
      const isAbort = e instanceof Error && (e as { code?: string }).code === "ABORT_ERR";
      const rawMessage = e instanceof Error ? e.message : String(e);
      const classified = classifyTransferError(rawMessage);
      const message = isAbort ? "Canceled by user." : classified.message;
      const errorLog: TransferLog = { ts: Date.now(), level: isAbort || classified.isLinkIssue ? "warn" : "error", message };
      transferLogsRef.current = [...transferLogsRef.current, errorLog];
      const report = withHandoffAndCompliance(createBaseReport(isAbort ? "canceled" : "failed", transferModuleResultsRef.current));
      if (isAbort) dispatch({ type: "cancelTransfer", payload: { report } });
      else dispatch({ type: "transferFailed", payload: { errorMessage: message, report } });
    } finally {
      transferAbortRef.current = null;
    }
  };

  const startTransfer = () => {
    if (!isTauri) {
      const message = "Transfer requires the desktop Tauri app with ADB access. Simulator mode has been removed.";
      const errorLog: TransferLog = { ts: Date.now(), level: "error", message };
      transferLogsRef.current = [...state.transfer.logs, errorLog];
      const report = withHandoffAndCompliance(createBaseReport("failed", transferModuleResultsRef.current));
      dispatch({ type: "transferFailed", payload: { errorMessage: message, report } });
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
    return;
  };

  const downloadReport = async () => {
    const report = state.transfer.report;
    if (!report) return;
    const exportReport = await withComplianceExportHash(attachHandoffPackage(report));
    const blob = new Blob([JSON.stringify(exportReport, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `phone-transfer-report-${new Date().toISOString().replaceAll(":", "-")}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const downloadHandoff = async () => {
    const report = state.transfer.report;
    if (!report) return;
    const exportReport = await withComplianceExportHash(attachHandoffPackage(report));
    const text = renderHandoffSheet(exportReport);
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `phone-transfer-handoff-${new Date().toISOString().replaceAll(":", "-")}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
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
        usbConnected: !!batteryDiagByWhich.source?.usbConnected,
        linkFailures: helperLinkByWhich.source.consecutivePingFailures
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
      battery: batteryDiagByWhich.source,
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
  useEffect(() => {
    if (!diagnosticsAutoRunHealth) return;
    if (workflowMode !== "diagnostics") return;
    if (state.step !== "results") return;
    if (diagnosticsTrack !== "health") return;
    if (!state.sourceDeviceId.startsWith("adb:")) return;
    if (deviceHealthSuite) return;
    const key = `${state.sourceDeviceId}|${batteryDiagByWhich.source?.phase ?? "idle"}|${batteryDiagByWhich.source?.dropPct ?? 0}`;
    if (healthAutoRunKeyRef.current === key) return;
    healthAutoRunKeyRef.current = key;
    void runDeviceHealthSuite();
  }, [workflowMode, diagnosticsTrack, state.step, state.sourceDeviceId, batteryDiagByWhich.source?.phase, batteryDiagByWhich.source?.dropPct, deviceHealthSuite, diagnosticsAutoRunHealth]);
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

  useEffect(() => {
    if (state.step !== "welcome" && iosPageOpen) setIosPageOpen(false);
  }, [state.step, iosPageOpen]);

  const analyzeAppMigration = async () => {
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
          <TipRow>
            <Tip>{workflowMode === "diagnostics" ? "Use one phone only for this flow." : "Keep the phone unlocked."}</Tip>
            <Tip>Approve the USB debugging prompt.</Tip>
          </TipRow>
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

      {workflowMode !== "diagnostics" && state.step === "select_target" ? (
        <>
          <DevicePicker
            title="Select the target phone"
            devices={pickerDevices.filter((d) => d.info.id !== state.sourceDeviceId)}
            selectedId={state.targetDeviceId}
            onSelect={(id) => selectDeviceAndAdvance("target", id)}
            emptyHint={targetPickerEmptyHint}
            extras={
              <button
                type="button"
                onClick={async () => {
                  if (!isTauri) return;
                  const dir = await pickFolder();
                  if (!dir) return;
                  selectDiskTargetAndAdvance(dir);
                }}
                className="w-full overflow-hidden rounded-2xl bg-white text-left ring-1 ring-slate-300/70 transition hover:ring-slate-300/70"
              >
                <div className="bg-slate-50 px-6 py-6 ring-1 ring-inset ring-slate-200/80">
                  <div className="flex items-start justify-between gap-3">
                    <div className="text-xs font-semibold text-slate-500">Backup</div>
                    <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-300/70">Disk</span>
                  </div>
                  <div className="mt-4 grid place-items-center">
                    <div className="grid h-20 w-20 place-items-center rounded-3xl bg-white ring-1 ring-slate-300/70">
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

      {workflowMode !== "diagnostics" && state.step === "setup_target" ? (
        <div className="space-y-6">
          <SetupConnectionCard
            title="Target phone"
            device={targetDevice}
            connectionStatus={state.targetStatus}
            helperBusy={helperAutoBusyByWhich.target}
            helperReady={state.targetHelperReady}
            linkState={helperLinkByWhich.target}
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
        workflowMode === "diagnostics" ? (
          <div className="grid gap-4">
            <div className="rounded-2xl bg-white/82 p-5 ring-1 ring-emerald-900/15 backdrop-blur-sm">
              <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-stone-500">Diagnostics mode</div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setDiagnosticsTrack("battery")}
                  className={[
                    "rounded-full px-3 py-1 text-xs font-semibold ring-1 transition",
                    diagnosticsTrack === "battery" ? "bg-emerald-50 text-emerald-800 ring-emerald-300" : "bg-white text-stone-700 ring-emerald-900/15 hover:ring-emerald-300"
                  ].join(" ")}
                >
                  Battery drain test
                </button>
                <button
                  type="button"
                  onClick={() => setDiagnosticsTrack("health")}
                  className={[
                    "rounded-full px-3 py-1 text-xs font-semibold ring-1 transition",
                    diagnosticsTrack === "health" ? "bg-emerald-50 text-emerald-800 ring-emerald-300" : "bg-white text-stone-700 ring-emerald-900/15 hover:ring-emerald-300"
                  ].join(" ")}
                >
                  Health + charging checks
                </button>
              </div>
              <div className="mt-2 text-sm text-stone-700">
                {diagnosticsTrack === "battery"
                  ? "Battery diagnostic uses controlled drain and reconnect steps."
                  : "Health checks run storage/thermal/sensors/radio scans and a separate wall-charger test."}
              </div>
            </div>
            {diagnosticsTrack === "battery" ? (
              <>
                <BatteryDiagnosticCard
                  which="source"
                  workflowMode={workflowMode}
                  deviceId={state.sourceDeviceId}
                  connected={state.sourceStatus === "connected"}
                  ready={state.sourceHelperReady}
                  status={batteryDiagByWhich.source}
                  message={batteryDiagMsgByWhich.source}
                  selectedTargetDrop={batteryTargetDropByWhich.source}
                  selectedRunMode={batteryRunModeByWhich.source}
                  onRunModeChange={(mode) => {
                    setBatteryRunModeByWhich((prev) => ({ ...prev, source: mode }));
                    setBatteryRunTriggeredByWhich((prev) => ({ ...prev, source: false }));
                  }}
                  onTargetDropChange={(drop) => setBatteryTargetDropByWhich((prev) => ({ ...prev, source: drop }))}
                  onStart={(drop, mode) => void runBatteryDiagnostic("source", drop, mode)}
                  onReset={() => void resetBatteryDiagnostic("source")}
                />
                <div className="rounded-2xl bg-stone-100 px-5 py-4 text-sm text-stone-700 ring-1 ring-emerald-900/10">
                  {effectiveContinueCheck.ok ? "Battery test complete and phone reconnected. Moving to results automatically." : effectiveContinueCheck.reason}
                </div>
              </>
            ) : (
              <>
                <ChargingAutoCard
                  busy={chargingDiagBusy}
                  status={chargingDiag}
                  message={chargingDiagMsg}
                  canRun={isTauri && state.sourceDeviceId.startsWith("adb:") && state.sourceStatus === "connected"}
                  onStart={() => void startChargingDiagnostic()}
                  onReset={() => void resetChargingDiagnostic()}
                />
              </>
            )}
          </div>
        ) : (
        <div className="grid gap-4">
          {isTauri && state.sourceDeviceId.startsWith("adb:") ? (
            <div className="rounded-2xl bg-white p-6 ring-1 ring-slate-300/70">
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
                  <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-300/70">
                    <div className="text-[11px] font-semibold text-slate-500">Photos</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">{typeof sourceCounts.photos === "number" ? sourceCounts.photos.toLocaleString() : "—"}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-300/70">
                    <div className="text-[11px] font-semibold text-slate-500">Videos</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">{typeof sourceCounts.videos === "number" ? sourceCounts.videos.toLocaleString() : "—"}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-300/70">
                    <div className="text-[11px] font-semibold text-slate-500">Music</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">{typeof sourceCounts.music === "number" ? sourceCounts.music.toLocaleString() : "—"}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-300/70">
                    <div className="text-[11px] font-semibold text-slate-500">Contacts</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">{typeof sourceCounts.contacts === "number" ? sourceCounts.contacts.toLocaleString() : "—"}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-300/70">
                    <div className="text-[11px] font-semibold text-slate-500">SMS</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">{typeof sourceCounts.sms === "number" ? sourceCounts.sms.toLocaleString() : "—"}</div>
                  </div>
                </div>
              ) : sourceCountsMsg ? (
                <div className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700 ring-1 ring-slate-300/70">{sourceCountsMsg}</div>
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
                if (typeof actual === "number") return `${actual.toLocaleString()} on source`;
                return "Count and size will be measured from the source phone.";
              })()}
            />
          ))}
          <div className="rounded-2xl bg-slate-50 px-5 py-4 ring-1 ring-slate-300/70">
            <div className="text-sm text-slate-700">
              Selected size: <span className="font-semibold text-slate-900">{selectedSizeGb > 0 ? `${selectedSizeGb.toFixed(1)} GB` : "Unknown until measured"}</span>
            </div>
          </div>
          {!cleanupModeEnabled ? (
            <ToggleRow
              checked={state.removeHelperAfter}
              onChange={() => dispatch({ type: "toggleRemoveHelperAfter" })}
              label="Remove helper app from both phones after transfer"
              description="Recommended for privacy once transfer finishes."
            />
          ) : null}
          <ToggleRow
            checked={cleanupModeEnabled}
            onChange={() => setCleanupModeEnabled((v) => !v)}
            label="Cleanup mode"
            description="Run post-transfer cleanup actions on connected phones."
          />
          <ToggleRow
            checked={complianceModeEnabled}
            onChange={() => setComplianceModeEnabled((v) => !v)}
            label="Compliance mode (PII redaction)"
            description="Redact sensitive details from report logs and module notes."
          />
          {complianceModeEnabled ? (
            <div className="rounded-2xl bg-white/88 px-5 py-4 ring-1 ring-slate-300/70">
              <div className="text-sm font-semibold text-stone-900">Compliance profile</div>
              <div className="mt-1 text-sm text-stone-600">`pii_basic`: emails, phone-like values, adb serials, and home-directory paths are redacted in reports.</div>
            </div>
          ) : null}
          {cleanupModeEnabled ? (
            <div className="rounded-2xl bg-white/88 px-5 py-4 ring-1 ring-slate-300/70">
              <div className="text-sm font-semibold text-stone-900">Cleanup actions</div>
              <div className="mt-3 grid gap-3">
                <ToggleRow
                  checked={state.removeHelperAfter}
                  onChange={() => dispatch({ type: "toggleRemoveHelperAfter" })}
                  label="Remove helper app"
                  description="Uninstall helper from connected source/target phones."
                />
                <ToggleRow
                  checked={cleanupRemoveTransferFolders}
                  onChange={() => setCleanupRemoveTransferFolders((v) => !v)}
                  label="Remove transfer folders"
                  description="Delete `/sdcard/*/PhoneTransfer` cleanup folders on connected phones."
                />
              </div>
            </div>
          ) : null}
          {state.targetDeviceId.startsWith("disk:") ? (
            <>
              <ToggleRow
                checked={backupEncryptEnabled}
                onChange={() => setBackupEncryptEnabled((v) => !v)}
                label="Encrypt backup with passphrase"
                description="Protect backup files on disk. Required to restore encrypted backups."
              />
              {backupEncryptEnabled ? (
                <label className="block rounded-2xl bg-white/88 px-5 py-4 ring-1 ring-slate-300/70">
                  <div className="text-sm font-semibold text-stone-900">Backup passphrase</div>
                  <input
                    type="password"
                    value={backupEncryptPassphrase}
                    onChange={(e) => setBackupEncryptPassphrase(e.currentTarget.value)}
                    placeholder="At least 8 characters"
                    className="mt-2 w-full"
                  />
                </label>
              ) : null}
            </>
          ) : null}
          {state.sourceDeviceId.startsWith("file:") && sourceBackupEncrypted ? (
            <label className="block rounded-2xl bg-white/88 px-5 py-4 ring-1 ring-slate-300/70">
              <div className="text-sm font-semibold text-stone-900">Encrypted backup detected</div>
              <div className="mt-1 text-sm text-stone-600">Enter passphrase to decrypt during restore.</div>
              <input
                type="password"
                value={backupRestorePassphrase}
                onChange={(e) => setBackupRestorePassphrase(e.currentTarget.value)}
                placeholder="Backup passphrase"
                className="mt-2 w-full"
              />
            </label>
          ) : null}
        </div>
        )
      ) : null}

      {state.step === "progress" ? (
        workflowMode === "diagnostics" && diagnosticsTrack === "battery" ? (
          <div className="grid min-h-[52vh] place-items-center">
            {(() => {
              const d = batteryDiagByWhich.source;
              const phase = d?.phase ?? "idle";
              const state =
                phase === "await_disconnect"
                  ? {
                      title: "Unplug To Begin",
                      subtitle: "Disconnect USB on the phone to start active battery drain.",
                      tone: "bg-amber-50 text-amber-900 ring-amber-200",
                      icon: <PiPlugChargingFill size={22} />,
                      chip: "Waiting for unplug"
                    }
                  : phase === "draining"
                    ? {
                        title: "Drain Test Running",
                        subtitle: `Drop ${d?.dropPct ?? 0}% / ${d?.targetDropPct ?? 5}%. Keep the helper screen open and the phone active.`,
                        tone: "bg-orange-50 text-orange-900 ring-orange-200",
                        icon: <PiBatteryChargingVerticalFill size={22} />,
                        chip: "Draining"
                      }
                    : phase === "completed" && !d?.usbConnected
                      ? {
                          title: "Reconnect To Finish",
                          subtitle: "Target drop reached. Reconnect USB so desktop can finalize the result.",
                          tone: "bg-teal-50 text-teal-900 ring-teal-200",
                          icon: <PiPlugChargingFill size={22} />,
                          chip: "Waiting for reconnect"
                        }
                      : phase === "completed" && d?.usbConnected
                        ? {
                            title: "Finalizing Results",
                            subtitle: "Phone reconnected. Finishing up now.",
                            tone: "bg-emerald-50 text-emerald-900 ring-emerald-200",
                            icon: <PiCheckCircleFill size={22} />,
                            chip: "Almost done"
                          }
                        : {
                            title: "Waiting",
                            subtitle: "Reading battery-test status from the phone.",
                            tone: "bg-slate-100 text-slate-800 ring-slate-300/70",
                            icon: <PiHourglassHighFill size={22} />,
                            chip: "Syncing"
                          };
              return (
                <div className="w-full max-w-2xl rounded-3xl bg-white/90 p-8 text-center ring-1 ring-slate-300/70 shadow-[0_28px_70px_-42px_rgba(15,23,42,0.45)]">
                  <div className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-white to-slate-100 ring-1 ring-slate-300/70 text-slate-700">
                    {state.icon}
                  </div>
                  <div className={`mt-6 inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.1em] ring-1 ${state.tone}`}>
                    {state.chip}
                  </div>
                  <div className="mt-4 text-3xl font-semibold tracking-tight text-stone-900">{state.title}</div>
                  <div className="mx-auto mt-3 max-w-[44ch] text-sm leading-6 text-stone-600">{state.subtitle}</div>
                  <div className="mt-6 inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ring-1 bg-white text-stone-700 ring-slate-300/70">
                    {d?.instruction ?? "Keep this window open."}
                  </div>
                  <div className="mx-auto mt-6 grid max-w-[520px] gap-2 sm:grid-cols-3">
                    <div className="rounded-xl bg-slate-100 px-3 py-2 text-left ring-1 ring-slate-300/70">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">USB</div>
                      <div className="mt-1 text-sm font-semibold text-slate-900">{d?.usbConnected ? "Connected" : "Disconnected"}</div>
                    </div>
                    <div className="rounded-xl bg-slate-100 px-3 py-2 text-left ring-1 ring-slate-300/70">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Drop</div>
                      <div className="mt-1 text-sm font-semibold text-slate-900">
                        {d?.dropPct ?? 0}% / {d?.targetDropPct ?? 5}%
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-100 px-3 py-2 text-left ring-1 ring-slate-300/70">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Battery</div>
                      <div className="mt-1 text-sm font-semibold text-slate-900">{d?.currentBatteryPct ?? "—"}%</div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        ) : workflowMode === "diagnostics" && diagnosticsTrack === "health" ? (
          <div className="grid min-h-[52vh] place-items-center">
            <div className="w-full max-w-5xl">
              <ChargingAutoCard
                busy={chargingDiagBusy}
                status={chargingDiag}
                message={chargingDiagMsg}
                canRun={isTauri && state.sourceDeviceId.startsWith("adb:") && state.sourceStatus === "connected"}
                onStart={() => void startChargingDiagnostic()}
                onReset={() => void resetChargingDiagnostic()}
              />
            </div>
          </div>
        ) : workflowMode === "diagnostics" ? null : (
        <div className="space-y-6">
          {(() => {
            const enabledModules = state.modules.filter((m) => m.enabled);
            const finishedModules = enabledModules.filter((m) => {
              const s = state.transfer.moduleProgress[m.key]?.status;
              return s === "done" || s === "failed" || s === "skipped";
            }).length;
            const overallPct = Math.round(Math.max(0, Math.min(1, state.transfer.overall)) * 100);
            const statusLabel = state.transfer.status === "running" ? etaLabel(state.transfer.etaSeconds) : state.transfer.status.toUpperCase();

            return (
              <>
                <div className="rounded-2xl bg-white p-5 ring-1 ring-slate-300/70">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Current phase</div>
                      <div className="mt-1 text-lg font-semibold tracking-tight text-slate-900">{state.transfer.phaseLabel}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-200/80">{statusLabel}</div>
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
                  </div>
                  <div className="mt-4">
                    <Progress value={state.transfer.overall} />
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-3">
                    <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200/80">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Overall</div>
                      <div className="mt-1 text-sm font-semibold text-slate-900">{overallPct}% complete</div>
                    </div>
                    <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200/80">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Modules</div>
                      <div className="mt-1 text-sm font-semibold text-slate-900">
                        {finishedModules}/{enabledModules.length} finished
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200/80">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Selected data</div>
                      <div className="mt-1 text-sm font-semibold text-slate-900">{selectedSizeGb > 0 ? `${selectedSizeGb.toFixed(1)} GB` : "Unknown"}</div>
                    </div>
                  </div>
                </div>

                <div className="grid gap-6 xl:grid-cols-[minmax(250px,320px)_minmax(0,1fr)_minmax(250px,320px)]">
                  <EndpointCard
                    title="Source"
                    device={sourceDevice}
                    kind={state.sourceDeviceId.startsWith("file:") ? "folder" : "phone"}
                    status={state.sourceDeviceId.startsWith("file:") ? "Backup folder" : state.sourceStatus === "connected" ? "Connected" : "Not connected"}
                  />

                  <div className="rounded-2xl bg-white p-5 ring-1 ring-slate-300/70">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-sm font-semibold text-slate-900">Module progress</div>
                      <div className="text-xs font-semibold text-slate-500">{enabledModules.length} active</div>
                    </div>
                    <div className="mt-3 max-h-[52vh] space-y-3 overflow-auto pr-1">
                      {enabledModules.map((m) => {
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
                          <div key={m.key} className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200/80">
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
                              <div>{total ? `${total.toLocaleString()} detected` : "—"}</div>
                              <div>{total ? `${done.toLocaleString()} transferred` : status === "done" ? "Done" : "—"}</div>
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
              </>
            );
          })()}

          {state.transfer.errorMessage ? (
            <div className="rounded-2xl border border-rose-200/70 bg-rose-50 px-5 py-4 text-sm text-rose-800">
              <div className="font-semibold">Transfer issue</div>
              <div className="mt-1">{state.transfer.errorMessage}</div>
            </div>
          ) : null}
          <details className="group" open={advancedLogsOpen} onToggle={(e) => setAdvancedLogsOpen(e.currentTarget.open)}>
            <summary className="cursor-pointer list-none rounded-xl px-2 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100">
              Advanced details
              <span className="ml-2 text-xs font-semibold text-slate-500">Logs</span>
            </summary>
            <div className="mt-3 rounded-2xl bg-white p-4 ring-1 ring-slate-300/70">
              <LogPanel logs={state.transfer.logs} />
            </div>
          </details>
          <div className="flex justify-end">
            <Button variant="secondary" onClick={() => dispatch({ type: "goto", step: "results" })} disabled={!state.transfer.report}>
              View results
            </Button>
          </div>
        </div>
        )
      ) : null}

      {state.step === "results" ? (
        <div className="space-y-6">
          {workflowMode === "diagnostics" ? (
            <>
              <DiagnosticsResultsCards
                battery={batteryDiagByWhich.source}
                deviceHealthSuite={deviceHealthSuite}
                deviceHealthMsg={deviceHealthMsg}
                showBattery={diagnosticsTrack === "battery"}
                showHealthSuite={false}
              />
              {diagnosticsTrack === "health" ? (
                <ChargingAutoCard
                  busy={chargingDiagBusy}
                  status={chargingDiag}
                  message={chargingDiagMsg}
                  canRun={isTauri && state.sourceDeviceId.startsWith("adb:") && state.sourceStatus === "connected"}
                  onStart={() => void startChargingDiagnostic()}
                  onReset={() => void resetChargingDiagnostic()}
                />
              ) : null}
            </>
          ) : state.transfer.report ? (
            <ResultsPanel
              report={attachHandoffPackage(state.transfer.report)}
              onCloneTaskToggle={(key, done) => dispatch({ type: "setCloneTaskDone", key, done })}
              onCloneTaskOpen={(key) => void openCloneTaskScreen(key)}
              onCloneAutoVerify={() => void autoVerifyCloneSetup()}
              cloneAssistBusyKey={cloneAssistBusyKey}
              cloneAssistMsg={cloneAssistMsg}
              cloneProbeByKey={cloneProbeByKey}
              cloneAssistIssuesOnly={cloneAssistIssuesOnly}
              onToggleCloneAssistIssuesOnly={() => setCloneAssistIssuesOnly((v) => !v)}
              appMigrationBusy={appMigrationBusy}
              appMigrationMsg={appMigrationMsg}
              onAnalyzeAppMigration={analyzeAppMigration}
              canAnalyzeAppMigration={isTauri && state.sourceDeviceId.startsWith("adb:") && state.targetDeviceId.startsWith("adb:")}
            />
          ) : (
            <div className="text-sm text-slate-600">No report yet.</div>
          )}
          <DiagnosticsActionBar
            workflowMode={workflowMode}
            showHealthActions={false}
            deviceHealthBusy={deviceHealthBusy}
            sourceDeviceId={state.sourceDeviceId}
            hasTransferReport={!!state.transfer.report}
            batterySource={batteryDiagByWhich.source}
            deviceHealthSuite={deviceHealthSuite}
            onRunDeviceHealthSuite={runDeviceHealthSuite}
            onDownloadDeviceHealthSuite={downloadDeviceHealthSuite}
            onDownloadDiagnosticsJson={downloadDiagnosticsJson}
            onDownloadHandoff={downloadHandoff}
            onDownloadReport={downloadReport}
            onResetSession={requestResetSession}
          />
        </div>
      ) : null}
    </>
  );

  return (
    <div className="min-h-dvh">
      {state.step === "welcome" ? (
        <main className={["relative grid h-dvh place-items-center overflow-hidden", uiCompactMode ? "p-2 sm:p-3 lg:p-4" : "p-3 sm:p-4 lg:p-5"].join(" ")}>
          <div className="absolute right-3 top-3 z-10 sm:right-4 sm:top-4 lg:right-5 lg:top-5">
            <button
              type="button"
              className="rounded-xl bg-white/90 px-3 py-2 text-sm font-bold text-slate-600 ring-1 ring-slate-300/70 transition hover:bg-white hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-500/35"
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
        <main className={["w-full", uiCompactMode ? "p-2 sm:p-3 lg:p-5" : "p-2 sm:p-4 lg:p-8"].join(" ")}>
          <div className="app-shell grid min-h-[calc(100dvh-1rem)] gap-0 sm:min-h-[calc(100dvh-2rem)] lg:min-h-[calc(100dvh-4rem)] xl:grid-cols-[300px_minmax(0,1fr)]">
            <aside className={["border-b border-slate-300/60 bg-white/50 backdrop-blur-md xl:sticky xl:top-0 xl:self-start xl:border-b-0 xl:border-r", uiCompactMode ? "space-y-3 p-3 sm:p-4" : "space-y-4 p-4 sm:p-5"].join(" ")}>
              <section className="rounded-3xl bg-white/84 p-4 sm:p-5 ring-1 ring-slate-300/65">
                <div className="flex items-center gap-3">
                  <div className="grid h-10 w-10 place-items-center rounded-2xl bg-gradient-to-br from-cyan-50 to-teal-100 ring-1 ring-slate-300/65">
                    <LogoMark />
                  </div>
                  <div>
                    <div className="text-sm font-semibold tracking-tight text-slate-900">Portlune</div>
                    <div className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">Desktop Studio</div>
                  </div>
                </div>
              </section>
              <StepList
                steps={activeSteps}
                currentIndex={idx}
                onStepClick={(index) => {
                  const step = activeSteps[index];
                  if (!step) return;
                  dispatch({ type: "goto", step: step.id });
                }}
              />
              <section className="rounded-[24px] bg-[linear-gradient(165deg,rgba(255,255,255,0.95),rgba(240,249,255,0.82))] px-4 py-4 ring-1 ring-slate-300/65 shadow-[0_20px_40px_-34px_rgba(15,23,42,0.7)]">
                <div className="text-[11px] font-extrabold uppercase tracking-[0.15em] text-slate-500">Status</div>
                <div className="mt-2 text-base font-semibold tracking-tight text-slate-800">{effectiveContinueCheck.ok ? "Ready to continue" : effectiveContinueCheck.reason}</div>
              </section>
            </aside>

            <section className={["w-full bg-white/35 backdrop-blur-sm", uiCompactMode ? "p-3 sm:p-4 lg:p-6" : "p-4 sm:p-6 lg:p-8"].join(" ")}>
              <div className={uiCompactMode ? "space-y-5 sm:space-y-6" : "space-y-6 sm:space-y-8"}>
                <header className="flex flex-wrap items-start justify-between gap-4">
                  <div className="max-w-[72ch]">
                    <div className="inline-flex items-center rounded-full bg-white/90 px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-600 ring-1 ring-slate-300/65">
                      Step {idx + 1} of {activeSteps.length}
                    </div>
                    <h1 className={["font-extrabold tracking-tight text-slate-900", uiCompactMode ? "mt-2 text-3xl sm:mt-3 sm:text-4xl" : "mt-3 text-4xl sm:mt-4 sm:text-5xl"].join(" ")}>{activeSteps[idx]?.label ?? "Transfer"}</h1>
                    <p className={uiCompactMode ? "mt-1 text-sm leading-6 text-slate-600" : "mt-2 text-base leading-7 text-slate-600"}>{currentStepSubtitle}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="rounded-xl px-3 py-2 text-base font-bold text-slate-600 transition hover:bg-white hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-500/35"
                      onClick={() => setSettingsOpen(true)}
                    >
                      Settings
                    </button>
                    <button
                      type="button"
                      className="rounded-xl px-3 py-2 text-base font-bold text-slate-600 transition hover:bg-white hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-500/35"
                      onClick={() => setHelpOpen(true)}
                    >
                      Help
                    </button>
                  </div>
                </header>

                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={state.step}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={stepTransition}
                    className={uiCompactMode ? "space-y-5 sm:space-y-6" : "space-y-6 sm:space-y-8"}
                  >
                    {stepContent}
                  </motion.div>
                </AnimatePresence>

                <div className="flex flex-col gap-3 border-t border-slate-300/60 pt-6 sm:flex-row sm:items-center sm:justify-between">
                  <div className="text-base font-semibold text-slate-700">{effectiveContinueCheck.ok ? "Ready" : effectiveContinueCheck.reason}</div>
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

      <Dialog open={helpOpen} title="Help" onClose={() => setHelpOpen(false)}>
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
      </Dialog>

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

      <Dialog open={settingsOpen} title="Settings" onClose={() => setSettingsOpen(false)}>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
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
                  "rounded-lg px-3 py-1.5 text-xs font-bold uppercase tracking-[0.08em] ring-1 transition",
                  settingsTab === id ? "bg-cyan-50 text-cyan-800 ring-cyan-300/70" : "bg-white text-slate-600 ring-slate-300/70 hover:ring-cyan-300"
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
