import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { HelperHealthStatus } from "./contracts";
import { createHelperLinkState } from "./linkState";
import type { HelperLinkState } from "../wizard/setupCards";

export type HelperByWhich<T> = { source: T; target: T };

export function useHelperSessionState() {
  const [helperMsgByWhich, setHelperMsgByWhich] = useState<HelperByWhich<string | null>>({ source: null, target: null });
  const [helperHealthByWhich, setHelperHealthByWhich] = useState<HelperByWhich<HelperHealthStatus | null>>({ source: null, target: null });
  const [permSyncMsgByWhich, setPermSyncMsgByWhich] = useState<HelperByWhich<string | null>>({ source: null, target: null });
  const [helperAutoBusyByWhich, setHelperAutoBusyByWhich] = useState<HelperByWhich<boolean>>({ source: false, target: false });
  const [helperAutoRetrySeq, setHelperAutoRetrySeq] = useState<HelperByWhich<number>>({ source: 0, target: 0 });
  const [helperLinkByWhich, setHelperLinkByWhich] = useState<HelperByWhich<HelperLinkState>>({
    source: createHelperLinkState(),
    target: createHelperLinkState()
  });

  const helperLinkRef = useRef(helperLinkByWhich);
  const helperAutoSetupInFlightRef = useRef<HelperByWhich<boolean>>({ source: false, target: false });
  const helperAutoSetupAttemptForDeviceRef = useRef<HelperByWhich<string | null>>({ source: null, target: null });

  useEffect(() => {
    helperLinkRef.current = helperLinkByWhich;
  }, [helperLinkByWhich]);

  const setHelperMsg = useCallback((which: "source" | "target", value: string | null) => {
    setHelperMsgByWhich((prev) => ({ ...prev, [which]: value }));
  }, []);

  const setHelperHealth = useCallback((which: "source" | "target", value: HelperHealthStatus | null) => {
    setHelperHealthByWhich((prev) => ({ ...prev, [which]: value }));
  }, []);

  const retryHelperSetup = useCallback((which: "source" | "target") => {
    setHelperHealth(which, null);
    setHelperMsg(which, "Retrying setup…");
    helperAutoSetupAttemptForDeviceRef.current[which] = null;
    setHelperAutoRetrySeq((prev) => ({ ...prev, [which]: prev[which] + 1 }));
  }, [setHelperHealth, setHelperMsg]);

  const resetHelperSessionState = useCallback(() => {
    setHelperMsgByWhich({ source: null, target: null });
    setHelperHealthByWhich({ source: null, target: null });
    setPermSyncMsgByWhich({ source: null, target: null });
    setHelperAutoBusyByWhich({ source: false, target: false });
    setHelperAutoRetrySeq({ source: 0, target: 0 });
    setHelperLinkByWhich({ source: createHelperLinkState(), target: createHelperLinkState() });
    helperAutoSetupInFlightRef.current = { source: false, target: false };
    helperAutoSetupAttemptForDeviceRef.current = { source: null, target: null };
  }, []);

  return {
    helperMsgByWhich,
    setHelperMsgByWhich,
    setHelperMsg,
    helperHealthByWhich,
    setHelperHealthByWhich,
    setHelperHealth,
    permSyncMsgByWhich,
    setPermSyncMsgByWhich,
    helperAutoBusyByWhich,
    setHelperAutoBusyByWhich,
    helperAutoRetrySeq,
    setHelperAutoRetrySeq,
    helperLinkByWhich,
    setHelperLinkByWhich,
    helperLinkRef,
    helperAutoSetupInFlightRef,
    helperAutoSetupAttemptForDeviceRef,
    retryHelperSetup,
    resetHelperSessionState
  };
}

export type HelperSessionState = ReturnType<typeof useHelperSessionState>;
export type HelperSetter<T> = Dispatch<SetStateAction<HelperByWhich<T>>>;
export type HelperLinkRef = MutableRefObject<HelperByWhich<HelperLinkState>>;
