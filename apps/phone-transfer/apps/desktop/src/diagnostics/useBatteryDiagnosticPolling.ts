import { useEffect } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { Action, WizardState } from "../wizard/state";
import type { StepId } from "../wizard/steps";
import { adbForwardHelperPort } from "../native/helper";
import { SOURCE_HELPER_LOCAL_PORT, TARGET_HELPER_LOCAL_PORT, helperGetBatteryDiagnostic, type BatteryDiagnosticStatus } from "../native/helper";

type UseBatteryDiagnosticPollingParams = {
  isTauri: boolean;
  step: StepId;
  sourceDeviceId: string;
  targetDeviceId: string;
  sourceStatus: "empty" | "connected" | "unauthorized" | "offline";
  targetStatus: "empty" | "connected" | "unauthorized" | "offline";
  sourceHelperReady: boolean;
  targetHelperReady: boolean;
  workflowMode: "transfer" | "diagnostics" | null;
  stateRef: MutableRefObject<WizardState>;
  dispatch: Dispatch<Action>;
  setBatteryDiagByWhich: Dispatch<SetStateAction<{ source: BatteryDiagnosticStatus | null; target: BatteryDiagnosticStatus | null }>>;
};

export function useBatteryDiagnosticPolling(params: UseBatteryDiagnosticPollingParams) {
  const {
    isTauri,
    step,
    sourceDeviceId,
    targetDeviceId,
    sourceStatus,
    targetStatus,
    sourceHelperReady,
    targetHelperReady,
    workflowMode,
    stateRef,
    dispatch,
    setBatteryDiagByWhich
  } = params;

  useEffect(() => {
    if (!isTauri) return;
    if (step !== "setup_source" && step !== "setup_target" && step !== "select" && step !== "progress") return;

    let stopped = false;
    const pollOne = async (which: "source" | "target", port: number) => {
      const s = stateRef.current;
      const id = which === "source" ? s.sourceDeviceId : s.targetDeviceId;
      const connected = (which === "source" ? s.sourceStatus : s.targetStatus) === "connected";
      const ready = which === "source" ? s.sourceHelperReady : s.targetHelperReady;
      const diagnosticsSingleSource = workflowMode === "diagnostics" && (s.step === "select" || s.step === "progress") && which === "source";
      if (!id.startsWith("adb:")) return;
      if (!diagnosticsSingleSource && (!connected || !ready)) return;
      if (diagnosticsSingleSource) {
        await adbForwardHelperPort(id, port).catch(() => {});
      }
      const r = await helperGetBatteryDiagnostic(port).catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
      if (stopped) return;
      setBatteryDiagByWhich((prev) => ({ ...prev, [which]: r }));
      if (diagnosticsSingleSource && r.ok) {
        dispatch({ type: "setHelperReady", which: "source", ready: true });
      }
    };

    const tick = async () => {
      await pollOne("source", SOURCE_HELPER_LOCAL_PORT);
      await pollOne("target", TARGET_HELPER_LOCAL_PORT);
    };

    void tick();
    const timer = window.setInterval(() => void tick(), 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [
    isTauri,
    step,
    sourceDeviceId,
    targetDeviceId,
    sourceStatus,
    targetStatus,
    sourceHelperReady,
    targetHelperReady,
    workflowMode,
    stateRef,
    dispatch,
    setBatteryDiagByWhich
  ]);
}
