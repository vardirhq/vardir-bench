import { useEffect } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { Action, WizardState } from "../wizard/state";
import type { StepId } from "../wizard/steps";
import { SOURCE_HELPER_LOCAL_PORT, TARGET_HELPER_LOCAL_PORT, helperGetPermissions } from "../native/helper";

type UseHelperPermissionSyncParams = {
  isTauri: boolean;
  autoDetectDevices: boolean;
  step: StepId;
  stateRef: MutableRefObject<WizardState>;
  dispatch: Dispatch<Action>;
  setPermSyncMsgByWhich: Dispatch<SetStateAction<{ source: string | null; target: string | null }>>;
  setHelperMsgByWhich: Dispatch<SetStateAction<{ source: string | null; target: string | null }>>;
};

export function useHelperPermissionSync(params: UseHelperPermissionSyncParams) {
  const { isTauri, autoDetectDevices, step, stateRef, dispatch, setPermSyncMsgByWhich, setHelperMsgByWhich } = params;

  useEffect(() => {
    if (!isTauri) return;
    if (!autoDetectDevices) return;
    if (step !== "setup_source" && step !== "setup_target") return;

    let stopped = false;
    const tick = async () => {
      const apply = async (which: "source" | "target", port: number) => {
        try {
          const r = await helperGetPermissions(port);
          if (!r.ok || !r.wizard) return;
          const missing: string[] = [];
          (["contacts", "photos_media", "sms"] as const).forEach((k) => {
            const v = r.wizard?.[k];
            dispatch({ type: "setPermission", which, key: k, value: v ? "granted" : "denied" });
            if (!v) {
              if (k === "photos_media") missing.push("Photos/Media");
              else if (k === "sms") missing.push("SMS");
              else missing.push("Contacts");
            }
          });
          if (!stopped) {
            setPermSyncMsgByWhich((prev) => ({ ...prev, [which]: "Synced from helper." }));
            if (missing.length > 0) {
              setHelperMsgByWhich((prev) => ({
                ...prev,
                [which]: `Permissions needed: ${missing.join(", ")}. On phone, tap “Grant permissions” in Helper.`
              }));
            }
          }
        } catch {
          // ignore
        }
      };

      if (stateRef.current.step === "setup_source") await apply("source", SOURCE_HELPER_LOCAL_PORT);
      if (stateRef.current.step === "setup_target") await apply("target", TARGET_HELPER_LOCAL_PORT);
    };

    void tick();
    const timer = window.setInterval(() => void tick(), 1500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [isTauri, step, autoDetectDevices, stateRef, dispatch, setPermSyncMsgByWhich, setHelperMsgByWhich]);
}
