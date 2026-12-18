import type { ModuleResult, TransferLog, TransferReport, TransferModuleKey } from "../model/types";

export type TransferRuntimeState = {
  sourceDeviceId: string;
  targetDeviceId: string;
  modules: Array<{ key: ModuleResult["key"]; label: string; enabled: boolean }>;
  verify: boolean;
  sourceHelperReady: boolean;
  targetHelperReady: boolean;
  removeHelperAfter: boolean;
};

export type TransferRunOptions = {
  backupRootDir: string | null;
  restoreDir: string | null;
  backupEncryptEnabled: boolean;
  backupEncryptPassphrase: string;
  backupRestorePassphrase: string;
  cleanupModeEnabled: boolean;
  cleanupRemoveTransferFolders: boolean;
};

export type TransferModuleProgressPatch = Partial<{
  status: "idle" | "running" | "done" | "skipped" | "failed";
  done: number;
  total: number | null;
  current: string | null;
  note: string | null;
}>;

export type TransferTickPayload = {
  overall: number;
  phaseLabel: string;
  phaseProgress: number;
  etaSeconds?: number;
  message?: string;
};

export type TransferEngineCallbacks = {
  appendLog: (log: TransferLog) => void;
  transferTick: (payload: TransferTickPayload) => void;
  setModuleProgress: (key: TransferModuleKey, patch: TransferModuleProgressPatch) => void;
  onModuleRecorded: (result: ModuleResult) => void;
  sleep: (ms: number) => Promise<void>;
};

export type TransferEngineResult = {
  outcome: TransferReport["outcome"];
  modules: ModuleResult[];
  cleanupActions: NonNullable<TransferReport["cleanup"]>["actions"];
};
