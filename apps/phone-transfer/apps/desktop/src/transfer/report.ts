import type { DeviceSlot, ModuleResult, TransferLog, TransferReport } from "../model/types";

function buildCloneSetup(modules: ModuleResult[]): NonNullable<TransferReport["cloneSetup"]> {
  const smsModule = modules.find((m) => m.key === "sms");
  const smsFullySuccessful =
    !!smsModule &&
    smsModule.status === "transferred" &&
    (typeof smsModule.counts?.failed !== "number" || smsModule.counts.failed === 0) &&
    (typeof smsModule.counts?.skipped !== "number" || smsModule.counts.skipped === 0);

  const tasks: NonNullable<TransferReport["cloneSetup"]>["tasks"] = [
    { key: "accounts", label: "Sign in to key accounts", detail: "Google account and any required work/school profiles.", done: false, recommended: true },
    { key: "lock_screen", label: "Set lock screen and biometrics", detail: "PIN/pattern, fingerprint, and face unlock if used.", done: false, recommended: true },
    { key: "notifications", label: "Review notification settings", detail: "Quiet hours, app alerts, and high-priority app behavior.", done: false, recommended: true },
    { key: "default_apps", label: "Set default apps", detail: "Browser, phone, messages, and launcher defaults.", done: false, recommended: true },
    { key: "accessibility", label: "Restore accessibility preferences", detail: "Font size, display settings, hearing/vision/input accessibility.", done: false, recommended: false },
    {
      key: "messaging",
      label: "Verify messaging app setup",
      detail: "Confirm SMS app default and message delivery/receive works.",
      done: smsFullySuccessful,
      recommended: !!smsModule && smsModule.status !== "failed"
    }
  ];

  const scorePct = tasks.length > 0 ? Math.round((tasks.filter((t) => t.done).length / tasks.length) * 100) : 0;
  return { scorePct, tasks };
}

export function buildTransferReport(params: {
  source: DeviceSlot;
  target: DeviceSlot;
  verifyHashes: boolean;
  outcome: TransferReport["outcome"];
  modules: ModuleResult[];
  logs: TransferLog[];
}): TransferReport {
  const { source, target, verifyHashes, outcome, modules, logs } = params;
  return {
    createdAtIso: new Date().toISOString(),
    source,
    target,
    verifyHashes,
    outcome,
    modules,
    logs,
    cloneSetup: buildCloneSetup(modules)
  };
}
