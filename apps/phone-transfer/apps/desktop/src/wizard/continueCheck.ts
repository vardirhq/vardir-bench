import type { BatteryDiagnosticStatus } from "../native/helper";
import type { WizardState } from "./state";

type ContinueCheck = { ok: boolean; reason?: string };

type BuildEffectiveContinueCheckParams = {
  workflowMode: "transfer" | "diagnostics" | null;
  step: WizardState["step"];
  continueCheck: ContinueCheck;
  sourceDeviceId: string;
  sourceStatus: WizardState["sourceStatus"];
  sourceHelperReady: boolean;
  batteryDiagSource: BatteryDiagnosticStatus | null;
};

export function buildEffectiveContinueCheck({
  workflowMode,
  step,
  continueCheck,
  sourceDeviceId,
  sourceStatus,
  sourceHelperReady,
  batteryDiagSource
}: BuildEffectiveContinueCheckParams): ContinueCheck {
  if (step === "welcome" && !workflowMode) return { ok: false, reason: "Choose Transfer or Diagnostics to continue." };
  if (workflowMode !== "diagnostics") return continueCheck;

  if (step === "select_source") {
    if (!sourceDeviceId || sourceStatus !== "connected") return { ok: false, reason: "Select a connected phone to continue." };
    return { ok: true };
  }
  if (step === "setup_source") {
    if (!sourceHelperReady) return { ok: false, reason: "Finish helper setup on this phone." };
    return { ok: true };
  }
  if (step === "select") {
    return { ok: false, reason: "Choose mode and drop target, then press Start test." };
  }
  if (step === "progress") {
    if (!batteryDiagSource?.ok) return { ok: false, reason: "Connecting to the phone for live test status…" };
    if (batteryDiagSource.phase === "await_disconnect") return { ok: false, reason: "Unplug USB to begin the drain phase." };
    if (batteryDiagSource.phase === "draining") return { ok: false, reason: "Drain test running. Keep the helper screen open." };
    if (batteryDiagSource.phase === "completed" && !batteryDiagSource.usbConnected) return { ok: false, reason: "Goal reached. Reconnect USB to finalize." };
    if (batteryDiagSource.phase === "completed" && batteryDiagSource.usbConnected) return { ok: true };
    return { ok: false, reason: "Waiting for the next battery-test update…" };
  }
  return { ok: true };
}
