import type { DeviceConnectionStatus, PermissionKey, PermissionState, TransferLog, TransferModule, TransferModuleKey, TransferReport } from "../model/types";
import type { StepId } from "./steps";
import { steps } from "./steps";

export type ModuleProgress = {
  key: TransferModuleKey;
  label: string;
  status: "idle" | "running" | "done" | "skipped" | "failed";
  done: number;
  total: number | null;
  current: string | null;
  note: string | null;
};

export type WizardState = {
  step: StepId;
  autoDetectDevices: boolean;
  sourceStatus: DeviceConnectionStatus;
  targetStatus: DeviceConnectionStatus;
  sourceDeviceId: string;
  targetDeviceId: string;
  sourceHelperReady: boolean;
  targetHelperReady: boolean;
  verify: boolean;
  removeHelperAfter: boolean;
  helperInstallPct: { source: number; target: number };
  permissions: {
    source: Record<PermissionKey, PermissionState>;
    target: Record<PermissionKey, PermissionState>;
  };
  modules: TransferModule[];
  transfer: {
    status: "idle" | "running" | "failed" | "completed";
    overall: number;
    phaseLabel: string;
    phaseProgress: number;
    etaSeconds: number;
    logs: TransferLog[];
    errorMessage: string | null;
    report: TransferReport | null;
    moduleProgress: Record<TransferModuleKey, ModuleProgress>;
  };
};

export type Action =
  | { type: "goto"; step: StepId }
  | { type: "toggleAutoDetectDevices" }
  | { type: "setDeviceStatus"; which: "source" | "target"; status: DeviceConnectionStatus }
  | { type: "setDeviceId"; which: "source" | "target"; deviceId: string }
  | { type: "setHelperReady"; which: "source" | "target"; ready: boolean }
  | { type: "toggleVerify" }
  | { type: "toggleRemoveHelperAfter" }
  | { type: "helperInstallStart" }
  | { type: "helperInstallTick" }
  | { type: "setPermission"; which: "source" | "target"; key: PermissionKey; value: PermissionState }
  | { type: "grantAll"; which: "source" | "target" }
  | { type: "toggleModule"; key: TransferModule["key"] }
  | { type: "startTransfer" }
  | {
      type: "transferModuleProgress";
      payload: { key: TransferModuleKey; patch: Partial<Omit<ModuleProgress, "key" | "label">> };
    }
  | { type: "transferTick"; payload: { overall: number; phaseLabel: string; phaseProgress: number; etaSeconds: number; logsDelta: TransferLog[] } }
  | { type: "transferFailed"; payload: { errorMessage: string; report: TransferReport } }
  | { type: "transferFinished"; payload: { report: TransferReport } }
  | { type: "cancelTransfer"; payload: { report: TransferReport } }
  | { type: "setCloneTaskDone"; key: "accounts" | "lock_screen" | "notifications" | "accessibility" | "default_apps" | "messaging"; done: boolean }
  | { type: "setAppMigration"; payload: NonNullable<TransferReport["appMigration"]> }
  | { type: "reset" };

export function createInitialWizardState(): WizardState {
  const modules: TransferModule[] = [
    { key: "photos", label: "Photos", enabled: true, estimatedItems: 0, estimatedSizeGb: 0 },
    { key: "videos", label: "Videos", enabled: true, estimatedItems: 0, estimatedSizeGb: 0 },
    { key: "music", label: "Music", enabled: false, estimatedItems: 0, estimatedSizeGb: 0 },
    { key: "contacts", label: "Contacts", enabled: true, estimatedItems: 0, estimatedSizeGb: 0 },
    { key: "sms", label: "SMS", enabled: true, estimatedItems: 0, estimatedSizeGb: 0 }
  ];
  const defaultPermissions = (): Record<PermissionKey, PermissionState> => ({ contacts: "unknown", photos_media: "unknown", sms: "unknown" });
  const moduleProgress = Object.fromEntries(
    modules.map((m) => [
      m.key,
      { key: m.key, label: m.label, status: "idle" as const, done: 0, total: null, current: null, note: null }
    ])
  ) as Record<TransferModuleKey, ModuleProgress>;
  return {
    step: "welcome",
    autoDetectDevices: true,
    sourceStatus: "empty",
    targetStatus: "empty",
    sourceDeviceId: "",
    targetDeviceId: "",
    sourceHelperReady: false,
    targetHelperReady: false,
    verify: true,
    removeHelperAfter: true,
    helperInstallPct: { source: 0, target: 0 },
    permissions: { source: defaultPermissions(), target: defaultPermissions() },
    modules,
    transfer: {
      status: "idle",
      overall: 0,
      phaseLabel: "Idle",
      phaseProgress: 0,
      etaSeconds: 0,
      logs: [],
      errorMessage: null,
      report: null,
      moduleProgress
    }
  };
}

export function wizardReducer(state: WizardState, action: Action): WizardState {
  switch (action.type) {
    case "goto":
      return { ...state, step: action.step };
    case "toggleAutoDetectDevices":
      return { ...state, autoDetectDevices: !state.autoDetectDevices };
    case "setDeviceStatus":
      return action.which === "source" ? { ...state, sourceStatus: action.status } : { ...state, targetStatus: action.status };
    case "setDeviceId":
      return action.which === "source"
        ? { ...state, sourceDeviceId: action.deviceId, sourceHelperReady: false }
        : { ...state, targetDeviceId: action.deviceId, targetHelperReady: false };
    case "setHelperReady":
      return action.which === "source" ? { ...state, sourceHelperReady: action.ready } : { ...state, targetHelperReady: action.ready };
    case "toggleVerify":
      return { ...state, verify: !state.verify };
    case "toggleRemoveHelperAfter":
      return { ...state, removeHelperAfter: !state.removeHelperAfter };
    case "helperInstallStart":
      return { ...state, helperInstallPct: { source: 0.02, target: 0.02 } };
    case "helperInstallTick": {
      const bump = (v: number) => Math.min(1, v + 0.12);
      return { ...state, helperInstallPct: { source: bump(state.helperInstallPct.source), target: bump(state.helperInstallPct.target) } };
    }
    case "setPermission":
      return { ...state, permissions: { ...state.permissions, [action.which]: { ...state.permissions[action.which], [action.key]: action.value } } };
    case "grantAll":
      return { ...state, permissions: { ...state.permissions, [action.which]: { contacts: "granted", photos_media: "granted", sms: "granted" } } };
    case "toggleModule":
      return { ...state, modules: state.modules.map((m) => (m.key === action.key ? { ...m, enabled: !m.enabled } : m)) };
    case "startTransfer":
      return {
        ...state,
        transfer: {
          ...state.transfer,
          status: "running",
          overall: 0,
          phaseLabel: "Preparing",
          phaseProgress: 0,
          etaSeconds: 0,
          errorMessage: null,
          report: null,
          moduleProgress: Object.fromEntries(
            state.modules.map((m) => [
              m.key,
              { key: m.key, label: m.label, status: m.enabled ? ("idle" as const) : ("skipped" as const), done: 0, total: null, current: null, note: null }
            ])
          ) as Record<TransferModuleKey, ModuleProgress>
        }
      };
    case "transferModuleProgress": {
      const prev = state.transfer.moduleProgress[action.payload.key];
      if (!prev) return state;
      return {
        ...state,
        transfer: {
          ...state.transfer,
          moduleProgress: {
            ...state.transfer.moduleProgress,
            [action.payload.key]: { ...prev, ...action.payload.patch }
          }
        }
      };
    }
    case "transferTick":
      return {
        ...state,
        transfer: {
          ...state.transfer,
          status: "running",
          overall: action.payload.overall,
          phaseLabel: action.payload.phaseLabel,
          phaseProgress: action.payload.phaseProgress,
          etaSeconds: action.payload.etaSeconds,
          logs: [...state.transfer.logs, ...action.payload.logsDelta]
        }
      };
    case "transferFailed":
      return { ...state, transfer: { ...state.transfer, status: "failed", logs: action.payload.report.logs, errorMessage: action.payload.errorMessage, report: action.payload.report } };
    case "transferFinished":
      return { ...state, transfer: { ...state.transfer, status: "completed", logs: action.payload.report.logs, report: action.payload.report } };
    case "cancelTransfer":
      return { ...state, transfer: { ...state.transfer, status: "failed", logs: action.payload.report.logs, errorMessage: "Canceled by user.", report: action.payload.report } };
    case "setCloneTaskDone": {
      const report = state.transfer.report;
      if (!report?.cloneSetup) return state;
      const tasks = report.cloneSetup.tasks.map((t) => (t.key === action.key ? { ...t, done: action.done } : t));
      const doneCount = tasks.filter((t) => t.done).length;
      const scorePct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;
      return {
        ...state,
        transfer: {
          ...state.transfer,
          report: {
            ...report,
            cloneSetup: { ...report.cloneSetup, tasks, scorePct }
          }
        }
      };
    }
    case "setAppMigration": {
      if (!state.transfer.report) return state;
      return {
        ...state,
        transfer: {
          ...state.transfer,
          report: {
            ...state.transfer.report,
            appMigration: action.payload
          }
        }
      };
    }
    case "reset":
      return createInitialWizardState();
    default:
      return state;
  }
}

export function stepIndex(step: StepId) {
  return steps.findIndex((s) => s.id === step);
}

export function canContinueFrom(state: WizardState): { ok: boolean; reason?: string } {
  if (state.step === "welcome") return { ok: true };
  if (state.step === "select_source") {
    if (!state.sourceDeviceId || state.sourceStatus !== "connected") return { ok: false, reason: "Select a source to continue." };
    return { ok: true };
  }
  if (state.step === "setup_source") {
    if (state.sourceDeviceId.startsWith("file:")) return { ok: true };
    if (!state.sourceHelperReady) return { ok: false, reason: "Finish setting up the source phone." };
    return { ok: true };
  }
  if (state.step === "select_target") {
    if (!state.targetDeviceId || state.targetStatus !== "connected") return { ok: false, reason: "Select a connected target phone to continue." };
    if (state.targetDeviceId === state.sourceDeviceId && !state.targetDeviceId.startsWith("disk:"))
      return { ok: false, reason: "Choose a different target." };
    return { ok: true };
  }
  if (state.step === "setup_target") {
    if (state.targetDeviceId.startsWith("disk:")) return { ok: true };
    if (!state.targetHelperReady) return { ok: false, reason: "Finish setting up the target phone." };
    return { ok: true };
  }
  if (state.step === "select") {
    if (!state.modules.some((m) => m.enabled)) return { ok: false, reason: "Select at least one category." };
    return { ok: true };
  }
  if (state.step === "progress") {
    if (state.transfer.status === "running") return { ok: false, reason: "Transfer in progress." };
    if (!state.transfer.report) return { ok: false, reason: "Start the transfer to continue." };
    return { ok: true };
  }
  return { ok: true };
}

export function stepSubtitle(step: StepId) {
  if (step === "welcome") return "A calm, guided flow for transferring data from one Android phone to another.";
  if (step === "select_source") return "Connect the source phone and select it from the list.";
  if (step === "setup_source") return "Install and start the helper on the source phone.";
  if (step === "select_target") return "Connect the target phone and select it from the list.";
  if (step === "setup_target") return "Install and start the helper on the target phone.";
  if (step === "select") return "Choose what to transfer.";
  if (step === "progress") return "Keep both phones connected during transfer.";
  return "Review results and save a report if needed.";
}
