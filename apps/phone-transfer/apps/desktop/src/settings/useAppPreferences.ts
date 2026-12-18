import { useEffect, useState } from "react";
import { APP_PREFERENCE_DEFAULTS, getBrowserStorage, readAppPreferences, writeAppPreference } from "./preferences";

export function useAppPreferences() {
  const storage = getBrowserStorage();
  const initial = readAppPreferences(
    storage,
    ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_IOS_MOCK === "1"),
    (window as unknown as { __PHONE_TRANSFER_IOS_MOCK__?: boolean }).__PHONE_TRANSFER_IOS_MOCK__ === true
  );

  const [iosMockEnabled, setIosMockEnabled] = useState(initial.iosMockEnabled);
  const [iosShowRawOutput, setIosShowRawOutput] = useState(initial.iosShowRawOutput);
  const [iosAllowWipeRestore, setIosAllowWipeRestore] = useState(initial.iosAllowWipeRestore);
  const [iosBackupEncryptedDefault, setIosBackupEncryptedDefault] = useState(initial.iosBackupEncryptedDefault);
  const [iosScanIntervalSec, setIosScanIntervalSec] = useState(initial.iosScanIntervalSec);
  const [iosAutoRefreshOnOpen, setIosAutoRefreshOnOpen] = useState(initial.iosAutoRefreshOnOpen);
  const [transferAutoOpenResults, setTransferAutoOpenResults] = useState(initial.transferAutoOpenResults);
  const [transferDefaultCleanupMode, setTransferDefaultCleanupMode] = useState(initial.transferDefaultCleanupMode);
  const [transferDefaultComplianceMode, setTransferDefaultComplianceMode] = useState(initial.transferDefaultComplianceMode);
  const [diagnosticsAutoRunHealth, setDiagnosticsAutoRunHealth] = useState(initial.diagnosticsAutoRunHealth);
  const [uiReducedMotion, setUiReducedMotion] = useState(initial.uiReducedMotion);
  const [uiCompactMode, setUiCompactMode] = useState(initial.uiCompactMode);
  const [uiAdvancedLogsExpanded, setUiAdvancedLogsExpanded] = useState(initial.uiAdvancedLogsExpanded);
  const [advancedLogsOpen, setAdvancedLogsOpen] = useState(initial.uiAdvancedLogsExpanded);
  const [confirmResetSession, setConfirmResetSession] = useState(initial.confirmResetSession);

  useEffect(() => {
    writeAppPreference(storage, "ios_mock", iosMockEnabled);
  }, [iosMockEnabled, storage]);
  useEffect(() => {
    writeAppPreference(storage, "ios_show_raw", iosShowRawOutput);
  }, [iosShowRawOutput, storage]);
  useEffect(() => {
    writeAppPreference(storage, "ios_allow_wipe_restore", iosAllowWipeRestore);
  }, [iosAllowWipeRestore, storage]);
  useEffect(() => {
    writeAppPreference(storage, "ios_backup_encrypted_default", iosBackupEncryptedDefault);
  }, [iosBackupEncryptedDefault, storage]);
  useEffect(() => {
    writeAppPreference(storage, "ios_scan_interval_sec", iosScanIntervalSec);
  }, [iosScanIntervalSec, storage]);
  useEffect(() => {
    writeAppPreference(storage, "ios_auto_refresh_on_open", iosAutoRefreshOnOpen);
  }, [iosAutoRefreshOnOpen, storage]);
  useEffect(() => {
    writeAppPreference(storage, "transfer_auto_results", transferAutoOpenResults);
  }, [transferAutoOpenResults, storage]);
  useEffect(() => {
    writeAppPreference(storage, "transfer_default_cleanup", transferDefaultCleanupMode);
  }, [transferDefaultCleanupMode, storage]);
  useEffect(() => {
    writeAppPreference(storage, "transfer_default_compliance", transferDefaultComplianceMode);
  }, [transferDefaultComplianceMode, storage]);
  useEffect(() => {
    writeAppPreference(storage, "diag_auto_health", diagnosticsAutoRunHealth);
  }, [diagnosticsAutoRunHealth, storage]);
  useEffect(() => {
    writeAppPreference(storage, "ui_reduced_motion", uiReducedMotion);
  }, [uiReducedMotion, storage]);
  useEffect(() => {
    writeAppPreference(storage, "ui_compact_mode", uiCompactMode);
  }, [uiCompactMode, storage]);
  useEffect(() => {
    writeAppPreference(storage, "ui_adv_logs_expanded", uiAdvancedLogsExpanded);
  }, [uiAdvancedLogsExpanded, storage]);
  useEffect(() => {
    setAdvancedLogsOpen(uiAdvancedLogsExpanded);
  }, [uiAdvancedLogsExpanded]);
  useEffect(() => {
    writeAppPreference(storage, "confirm_reset_session", confirmResetSession);
  }, [confirmResetSession, storage]);

  return {
    defaults: APP_PREFERENCE_DEFAULTS,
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
  };
}

