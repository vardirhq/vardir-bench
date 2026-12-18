export type DeviceConnectionStatus = "empty" | "connected" | "unauthorized" | "offline";

export type DeviceInfo = {
  id: string;
  name: string;
  model: string;
  androidVersion: string;
  storageTotalGb: number;
};

export type DeviceSlot = {
  status: DeviceConnectionStatus;
  info: DeviceInfo | null;
  batteryPercent: number | null;
  storageFreeGb: number | null;
};

export type PermissionKey = "contacts" | "photos_media" | "sms";

export type PermissionState = "unknown" | "granted" | "denied";

export type TransferModuleKey = "photos" | "videos" | "music" | "contacts" | "sms";

export type TransferModule = {
  key: TransferModuleKey;
  label: string;
  enabled: boolean;
  estimatedItems: number;
  estimatedSizeGb: number;
};

export type TransferPhaseKey = "prepare" | "copy" | "verify" | "finalize";

export type TransferPhase = {
  key: TransferPhaseKey;
  label: string;
  weight: number;
};

export type TransferLog = {
  ts: number;
  level: "info" | "warn" | "error";
  message: string;
};

export type TransferOutcome = "success" | "partial" | "failed" | "canceled";
export type CloneTaskKey = "accounts" | "lock_screen" | "notifications" | "accessibility" | "default_apps" | "messaging";
export type CloneProbeStatus = "confirmed" | "not_detected" | "unsupported" | "error";
export type CloneSetupProbeResult = {
  status: CloneProbeStatus;
  detail: string;
  checkedAtIso: string;
};

export type ModuleResult = {
  key: TransferModuleKey;
  label: string;
  status: "transferred" | "skipped" | "failed";
  details: string;
  counts?: {
    found?: number;
    transferred?: number;
    failed?: number;
    skipped?: number;
    duplicates?: number;
  };
};

export type TransferReport = {
  createdAtIso: string;
  source: DeviceSlot;
  target: DeviceSlot;
  verifyHashes: boolean;
  outcome: TransferOutcome;
  modules: ModuleResult[];
  logs: TransferLog[];
  appMigration?: {
    analyzedAtIso: string;
    sourcePackageCount: number;
    targetPackageCount: number;
    missingPackages: string[];
  };
  compliance?: {
    enabled: boolean;
    profile: "pii_basic";
    redactedLogEntries: number;
    redactedModuleDetails: number;
    reportHashSha256?: string;
  };
  handoff?: {
    generatedAtIso: string;
    readinessPct: number;
    checklist: Array<{
      key: "transfer_completed" | "module_failures_reviewed" | "clone_setup" | "app_migration" | "cleanup" | "compliance_export";
      label: string;
      done: boolean;
      detail: string;
    }>;
  };
  cleanup?: {
    enabled: boolean;
    actions: Array<{
      key: "remove_helper" | "remove_transfer_folders";
      label: string;
      attempted: boolean;
      success: boolean;
      detail?: string;
    }>;
  };
  cloneSetup?: {
    scorePct: number;
    tasks: Array<{
      key: CloneTaskKey;
      label: string;
      detail: string;
      done: boolean;
      recommended: boolean;
    }>;
  };
};
