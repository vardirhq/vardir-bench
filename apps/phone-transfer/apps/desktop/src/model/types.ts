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

export type ModuleResult = {
  key: TransferModuleKey;
  label: string;
  status: "transferred" | "skipped" | "failed";
  details: string;
};

export type TransferReport = {
  createdAtIso: string;
  source: DeviceSlot;
  target: DeviceSlot;
  verifyHashes: boolean;
  outcome: TransferOutcome;
  modules: ModuleResult[];
  logs: TransferLog[];
};

