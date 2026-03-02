import { useEffect } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { Action } from "../wizard/state";
import type { StepId } from "../wizard/steps";
import type { HelperLinkState } from "../wizard/setupCards";
import { resetHelperLinkFailures } from "./linkState";
import { formatHelperSetupError } from "./compat";
import { SOURCE_HELPER_LOCAL_PORT, TARGET_HELPER_LOCAL_PORT, helperHealthCheck, helperInstall } from "../native/helper";
import { adbForwardHelperPort, adbGrantHelperPermissions, adbLaunchHelper, adbStartHelperService } from "../native/helper";

type HelperHealth = { ok: boolean; status: number | null; version?: string; bodyText?: string };

type UseHelperAutoSetupParams = {
  isTauri: boolean;
  autoDetectDevices: boolean;
  step: StepId;
  sourceDeviceId: string;
  targetDeviceId: string;
  sourceStatus: "empty" | "connected" | "unauthorized" | "offline";
  targetStatus: "empty" | "connected" | "unauthorized" | "offline";
  helperAutoRetrySeq: { source: number; target: number };
  helperAutoSetupInFlightRef: MutableRefObject<{ source: boolean; target: boolean }>;
  helperAutoSetupAttemptForDeviceRef: MutableRefObject<{ source: string | null; target: string | null }>;
  setHelperLinkByWhich: Dispatch<SetStateAction<{ source: HelperLinkState; target: HelperLinkState }>>;
  setHelperAutoBusyByWhich: Dispatch<SetStateAction<{ source: boolean; target: boolean }>>;
  setHelperMsgByWhich: Dispatch<SetStateAction<{ source: string | null; target: string | null }>>;
  setHelperHealthByWhich: Dispatch<SetStateAction<{ source: HelperHealth | null; target: HelperHealth | null }>>;
  dispatch: Dispatch<Action>;
  sleep: (ms: number) => Promise<void>;
};

export function useHelperAutoSetup(params: UseHelperAutoSetupParams) {
  const {
    isTauri,
    autoDetectDevices,
    step,
    sourceDeviceId,
    targetDeviceId,
    sourceStatus,
    targetStatus,
    helperAutoRetrySeq,
    helperAutoSetupInFlightRef,
    helperAutoSetupAttemptForDeviceRef,
    setHelperLinkByWhich,
    setHelperAutoBusyByWhich,
    setHelperMsgByWhich,
    setHelperHealthByWhich,
    dispatch,
    sleep
  } = params;

  useEffect(() => {
    if (step !== "setup_source") helperAutoSetupAttemptForDeviceRef.current.source = null;
    if (step !== "setup_target") helperAutoSetupAttemptForDeviceRef.current.target = null;
  }, [step, helperAutoSetupAttemptForDeviceRef]);

  useEffect(() => {
    if (!isTauri) return;
    if (!autoDetectDevices) return;
    if (step !== "setup_source" && step !== "setup_target") return;

    const which: "source" | "target" = step === "setup_source" ? "source" : "target";
    const deviceId = which === "source" ? sourceDeviceId : targetDeviceId;
    const status = which === "source" ? sourceStatus : targetStatus;
    const localPort = which === "source" ? SOURCE_HELPER_LOCAL_PORT : TARGET_HELPER_LOCAL_PORT;

    if (!deviceId.startsWith("adb:")) return;
    if (status !== "connected") return;
    if (helperAutoSetupInFlightRef.current[which]) return;
    if (helperAutoSetupAttemptForDeviceRef.current[which] === deviceId) return;

    helperAutoSetupAttemptForDeviceRef.current[which] = deviceId;
    helperAutoSetupInFlightRef.current[which] = true;
    setHelperLinkByWhich((prev) => ({
      ...prev,
      [which]: resetHelperLinkFailures(prev[which])
    }));
    setHelperAutoBusyByWhich((prev) => ({ ...prev, [which]: true }));

    let canceled = false;
    let startTimer: number | null = null;

    const run = async () => {
      try {
        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: checking helper health…" }));
        const initialHealth = await helperHealthCheck(localPort);
        if (canceled) return;
        setHelperHealthByWhich((prev) => ({ ...prev, [which]: initialHealth }));
        if (initialHealth.ok) {
          dispatch({ type: "setHelperReady", which, ready: true });
          setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: helper already reachable." }));
          return;
        }

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: installing helper…" }));
        await helperInstall(deviceId);
        if (canceled) return;

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: granting permissions…" }));
        try {
          const grants = await adbGrantHelperPermissions(deviceId);
          const okCount = grants.filter((g) => g.ok).length;
          const failCount = grants.length - okCount;
          setHelperMsgByWhich((prev) => ({
            ...prev,
            [which]: failCount === 0 ? "Auto setup: permissions granted." : `Auto setup: permissions granted (${okCount} ok, ${failCount} skipped).`
          }));
        } catch {
          setHelperMsgByWhich((prev) => ({
            ...prev,
            [which]: "Auto setup: permission auto-grant not supported. On phone, tap “Grant permissions” in Helper."
          }));
        }
        if (canceled) return;

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: launching helper…" }));
        await adbLaunchHelper(deviceId);
        if (canceled) return;

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: starting service…" }));
        await adbStartHelperService(deviceId);
        await sleep(350);
        if (canceled) return;

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: forwarding port…" }));
        await adbForwardHelperPort(deviceId, localPort);
        await sleep(150);
        if (canceled) return;

        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: checking helper health…" }));
        const h = await helperHealthCheck(localPort);
        if (canceled) return;
        setHelperHealthByWhich((prev) => ({ ...prev, [which]: h }));
        if (!h.ok) {
          const detail = h.status === null ? h.bodyText ?? "Unknown network error." : `HTTP ${h.status}${h.bodyText ? ` — ${h.bodyText.slice(0, 200)}` : ""}`;
          throw new Error(`Helper API not reachable (${detail}).`);
        }

        dispatch({ type: "setHelperReady", which, ready: true });
        setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: done." }));
      } catch (e: unknown) {
        if (canceled) return;
        const msg = formatHelperSetupError(e);
        setHelperMsgByWhich((prev) => ({ ...prev, [which]: msg.startsWith("Unsupported Android version") ? msg : `Auto setup: ${msg}` }));
      } finally {
        helperAutoSetupInFlightRef.current[which] = false;
        setHelperAutoBusyByWhich((prev) => ({ ...prev, [which]: false }));
      }
    };

    setHelperMsgByWhich((prev) => ({ ...prev, [which]: "Auto setup: starting…" }));
    startTimer = window.setTimeout(() => void run(), 250);
    return () => {
      canceled = true;
      if (startTimer !== null) window.clearTimeout(startTimer);
    };
  }, [
    isTauri,
    autoDetectDevices,
    step,
    sourceDeviceId,
    targetDeviceId,
    sourceStatus,
    targetStatus,
    helperAutoRetrySeq.source,
    helperAutoRetrySeq.target,
    helperAutoSetupInFlightRef,
    helperAutoSetupAttemptForDeviceRef,
    setHelperLinkByWhich,
    setHelperAutoBusyByWhich,
    setHelperMsgByWhich,
    setHelperHealthByWhich,
    dispatch,
    sleep
  ]);
}
