import { useEffect } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { DeviceConnectionStatus } from "../model/types";
import type { Action, WizardState } from "../wizard/state";
import type { StepId } from "../wizard/steps";
import type { HelperLinkState } from "../wizard/setupCards";
import { adbForwardHelperPort, SOURCE_HELPER_LOCAL_PORT, TARGET_HELPER_LOCAL_PORT, helperSessionPing } from "../native/helper";
import { applyPingFailure, applyPingSuccess, resetHelperLinkFailures } from "./linkState";

type UseHelperHeartbeatParams = {
  isTauri: boolean;
  sourceDeviceId: string;
  targetDeviceId: string;
  sourceStatus: DeviceConnectionStatus;
  targetStatus: DeviceConnectionStatus;
  sourceHelperReady: boolean;
  targetHelperReady: boolean;
  workflowMode: "transfer" | "diagnostics" | null;
  step: StepId;
  stateRef: MutableRefObject<WizardState>;
  helperLinkRef: MutableRefObject<{ source: HelperLinkState; target: HelperLinkState }>;
  setHelperLinkByWhich: Dispatch<SetStateAction<{ source: HelperLinkState; target: HelperLinkState }>>;
  setHelperMsgByWhich: Dispatch<SetStateAction<{ source: string | null; target: string | null }>>;
  dispatch: Dispatch<Action>;
};

export function useHelperHeartbeat(params: UseHelperHeartbeatParams) {
  const {
    isTauri,
    sourceDeviceId,
    targetDeviceId,
    sourceStatus,
    targetStatus,
    sourceHelperReady,
    targetHelperReady,
    workflowMode,
    step,
    stateRef,
    helperLinkRef,
    setHelperLinkByWhich,
    setHelperMsgByWhich,
    dispatch
  } = params;

  useEffect(() => {
    if (!isTauri) return;

    const shouldPing = (which: "source" | "target") => {
      const s = stateRef.current;
      const id = which === "source" ? s.sourceDeviceId : s.targetDeviceId;
      const connected = (which === "source" ? s.sourceStatus : s.targetStatus) === "connected";
      return id.startsWith("adb:") && connected;
    };

    const markPingSuccess = (which: "source" | "target") => {
      const now = Date.now();
      setHelperLinkByWhich((prev) => ({
        ...prev,
        [which]: applyPingSuccess(prev[which], now)
      }));
      const s = stateRef.current;
      const isReady = which === "source" ? s.sourceHelperReady : s.targetHelperReady;
      if (!isReady) {
        dispatch({ type: "setHelperReady", which, ready: true });
        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Live connection restored." }));
      }
    };

    const markPingFailure = (which: "source" | "target", err: unknown) => {
      const now = Date.now();
      const msg = err instanceof Error ? err.message : String(err);
      const next = applyPingFailure(helperLinkRef.current[which], now, msg);
      const failures = next.consecutivePingFailures;
      setHelperLinkByWhich((prev) => ({
        ...prev,
        [which]: next
      }));

      if (failures >= 3) {
        const s = stateRef.current;
        const isReady = which === "source" ? s.sourceHelperReady : s.targetHelperReady;
        const holdReadyForDiagnostics = workflowMode === "diagnostics" && s.step === "select" && which === "source";
        if (isReady) {
          if (!holdReadyForDiagnostics) {
            dispatch({ type: "setHelperReady", which, ready: false });
          }
          setHelperMsgByWhich((prev) => ({
            ...prev,
            [which]: holdReadyForDiagnostics
              ? "Link is unstable while test is running. Keeping diagnostic controls active."
              : "Connection lost. Check cable/USB debugging and keep helper open."
          }));
        }
      }
    };

    const resetIfNotPingable = (which: "source" | "target") => {
      setHelperLinkByWhich((prev) => ({
        ...prev,
        [which]: resetHelperLinkFailures(prev[which])
      }));
    };

    const tick = async () => {
      if (shouldPing("source")) {
        const sourceId = stateRef.current.sourceDeviceId;
        if (sourceId.startsWith("adb:")) {
          await adbForwardHelperPort(sourceId, SOURCE_HELPER_LOCAL_PORT).catch(() => {});
        }
        await helperSessionPing(SOURCE_HELPER_LOCAL_PORT).then(() => markPingSuccess("source")).catch((e) => markPingFailure("source", e));
      } else {
        resetIfNotPingable("source");
      }
      if (shouldPing("target")) {
        const targetId = stateRef.current.targetDeviceId;
        if (targetId.startsWith("adb:")) {
          await adbForwardHelperPort(targetId, TARGET_HELPER_LOCAL_PORT).catch(() => {});
        }
        await helperSessionPing(TARGET_HELPER_LOCAL_PORT).then(() => markPingSuccess("target")).catch((e) => markPingFailure("target", e));
      } else {
        resetIfNotPingable("target");
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), 1500);
    return () => window.clearInterval(timer);
  }, [
    isTauri,
    sourceDeviceId,
    targetDeviceId,
    sourceStatus,
    targetStatus,
    sourceHelperReady,
    targetHelperReady,
    workflowMode,
    step,
    stateRef,
    helperLinkRef,
    setHelperLinkByWhich,
    setHelperMsgByWhich,
    dispatch
  ]);
}
