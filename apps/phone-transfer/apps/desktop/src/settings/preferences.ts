export type AppPreferenceKey =
  | "ios_mock"
  | "ios_show_raw"
  | "ios_allow_wipe_restore"
  | "ios_backup_encrypted_default"
  | "ios_scan_interval_sec"
  | "ios_auto_refresh_on_open"
  | "transfer_auto_results"
  | "transfer_default_cleanup"
  | "transfer_default_compliance"
  | "diag_auto_health"
  | "ui_reduced_motion"
  | "ui_compact_mode"
  | "ui_adv_logs_expanded"
  | "confirm_reset_session";

export type AppPreferences = {
  iosMockEnabled: boolean;
  iosShowRawOutput: boolean;
  iosAllowWipeRestore: boolean;
  iosBackupEncryptedDefault: boolean;
  iosScanIntervalSec: number;
  iosAutoRefreshOnOpen: boolean;
  transferAutoOpenResults: boolean;
  transferDefaultCleanupMode: boolean;
  transferDefaultComplianceMode: boolean;
  diagnosticsAutoRunHealth: boolean;
  uiReducedMotion: boolean;
  uiCompactMode: boolean;
  uiAdvancedLogsExpanded: boolean;
  confirmResetSession: boolean;
};

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

const MIN_IOS_SCAN_INTERVAL_SEC = 5;
const MAX_IOS_SCAN_INTERVAL_SEC = 60;

const STORAGE_KEYS: Record<AppPreferenceKey, string> = {
  ios_mock: "phone_transfer_ios_mock",
  ios_show_raw: "phone_transfer_ios_show_raw",
  ios_allow_wipe_restore: "phone_transfer_ios_allow_wipe_restore",
  ios_backup_encrypted_default: "phone_transfer_ios_backup_encrypted_default",
  ios_scan_interval_sec: "phone_transfer_ios_scan_interval_sec",
  ios_auto_refresh_on_open: "phone_transfer_ios_auto_refresh_on_open",
  transfer_auto_results: "phone_transfer_transfer_auto_results",
  transfer_default_cleanup: "phone_transfer_transfer_default_cleanup",
  transfer_default_compliance: "phone_transfer_transfer_default_compliance",
  diag_auto_health: "phone_transfer_diag_auto_health",
  ui_reduced_motion: "phone_transfer_ui_reduced_motion",
  ui_compact_mode: "phone_transfer_ui_compact_mode",
  ui_adv_logs_expanded: "phone_transfer_ui_adv_logs_expanded",
  confirm_reset_session: "phone_transfer_confirm_reset_session"
};

export const APP_PREFERENCE_DEFAULTS: AppPreferences = {
  iosMockEnabled: false,
  iosShowRawOutput: true,
  iosAllowWipeRestore: false,
  iosBackupEncryptedDefault: true,
  iosScanIntervalSec: 10,
  iosAutoRefreshOnOpen: true,
  transferAutoOpenResults: true,
  transferDefaultCleanupMode: false,
  transferDefaultComplianceMode: false,
  diagnosticsAutoRunHealth: true,
  uiReducedMotion: false,
  uiCompactMode: false,
  uiAdvancedLogsExpanded: false,
  confirmResetSession: true
};

function readBoolean(storage: StorageLike | null, key: AppPreferenceKey, fallback: boolean, truthyWhenMissing = fallback) {
  const raw = storage?.getItem(STORAGE_KEYS[key]);
  if (raw == null) return truthyWhenMissing;
  return raw === "1";
}

function readBoundedNumber(storage: StorageLike | null, key: AppPreferenceKey, fallback: number, min: number, max: number) {
  const raw = Number(storage?.getItem(STORAGE_KEYS[key]) ?? String(fallback));
  return Number.isFinite(raw) && raw >= min && raw <= max ? raw : fallback;
}

export function readAppPreferences(storage: StorageLike | null, envIosMockEnabled = false, globalIosMockEnabled = false): AppPreferences {
  const persistedIosMock = storage?.getItem(STORAGE_KEYS.ios_mock) === "1";
  return {
    iosMockEnabled: envIosMockEnabled || globalIosMockEnabled || persistedIosMock,
    iosShowRawOutput: readBoolean(storage, "ios_show_raw", APP_PREFERENCE_DEFAULTS.iosShowRawOutput, true),
    iosAllowWipeRestore: readBoolean(storage, "ios_allow_wipe_restore", APP_PREFERENCE_DEFAULTS.iosAllowWipeRestore),
    iosBackupEncryptedDefault: readBoolean(storage, "ios_backup_encrypted_default", APP_PREFERENCE_DEFAULTS.iosBackupEncryptedDefault, true),
    iosScanIntervalSec: readBoundedNumber(
      storage,
      "ios_scan_interval_sec",
      APP_PREFERENCE_DEFAULTS.iosScanIntervalSec,
      MIN_IOS_SCAN_INTERVAL_SEC,
      MAX_IOS_SCAN_INTERVAL_SEC
    ),
    iosAutoRefreshOnOpen: readBoolean(storage, "ios_auto_refresh_on_open", APP_PREFERENCE_DEFAULTS.iosAutoRefreshOnOpen, true),
    transferAutoOpenResults: readBoolean(storage, "transfer_auto_results", APP_PREFERENCE_DEFAULTS.transferAutoOpenResults, true),
    transferDefaultCleanupMode: readBoolean(storage, "transfer_default_cleanup", APP_PREFERENCE_DEFAULTS.transferDefaultCleanupMode),
    transferDefaultComplianceMode: readBoolean(storage, "transfer_default_compliance", APP_PREFERENCE_DEFAULTS.transferDefaultComplianceMode),
    diagnosticsAutoRunHealth: readBoolean(storage, "diag_auto_health", APP_PREFERENCE_DEFAULTS.diagnosticsAutoRunHealth, true),
    uiReducedMotion: readBoolean(storage, "ui_reduced_motion", APP_PREFERENCE_DEFAULTS.uiReducedMotion),
    uiCompactMode: readBoolean(storage, "ui_compact_mode", APP_PREFERENCE_DEFAULTS.uiCompactMode),
    uiAdvancedLogsExpanded: readBoolean(storage, "ui_adv_logs_expanded", APP_PREFERENCE_DEFAULTS.uiAdvancedLogsExpanded),
    confirmResetSession: readBoolean(storage, "confirm_reset_session", APP_PREFERENCE_DEFAULTS.confirmResetSession, true)
  };
}

export function writeAppPreference(storage: StorageLike | null, key: AppPreferenceKey, value: boolean | number) {
  if (!storage) return;
  const serialized = typeof value === "boolean" ? (value ? "1" : "0") : String(value);
  storage.setItem(STORAGE_KEYS[key], serialized);
}

export function getBrowserStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

