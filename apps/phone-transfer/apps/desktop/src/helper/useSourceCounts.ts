import { useEffect } from "react";
import type { Dispatch, SetStateAction } from "react";
import { getHelperCompatibilityError } from "./health";
import { SOURCE_HELPER_LOCAL_PORT, helperGetCounts, helperHealthCheck } from "../native/helper";

type Counts = { contacts?: number | null; photos?: number | null; videos?: number | null; music?: number | null; sms?: number | null } | null;

type UseSourceCountsParams = {
  isTauri: boolean;
  step: string;
  sourceDeviceId: string;
  sourceHelperReady: boolean;
  setSourceCounts: Dispatch<SetStateAction<Counts>>;
  setSourceCountsMsg: Dispatch<SetStateAction<string | null>>;
};

export function useSourceCounts(params: UseSourceCountsParams) {
  const { isTauri, step, sourceDeviceId, sourceHelperReady, setSourceCounts, setSourceCountsMsg } = params;

  useEffect(() => {
    if (!isTauri) return;
    if (step !== "select") return;
    if (!sourceDeviceId.startsWith("adb:")) return;
    if (!sourceHelperReady) return;

    let canceled = false;
    const run = async () => {
      try {
        setSourceCountsMsg("Reading source data…");
        const h = await helperHealthCheck(SOURCE_HELPER_LOCAL_PORT);
        if (canceled) return;
        const compatibilityError = getHelperCompatibilityError(h);
        if (compatibilityError) {
          setSourceCounts(null);
          setSourceCountsMsg(compatibilityError);
          return;
        }
        const r = await helperGetCounts(SOURCE_HELPER_LOCAL_PORT);
        if (canceled) return;
        if (!r.ok) {
          setSourceCounts(null);
          setSourceCountsMsg("Couldn’t read counts. Check permissions on the phone.");
          return;
        }
        setSourceCounts(r.counts ?? null);
        setSourceCountsMsg(null);
      } catch (e: unknown) {
        if (canceled) return;
        setSourceCounts(null);
        setSourceCountsMsg(e instanceof Error ? e.message : String(e));
      }
    };

    void run();
    return () => {
      canceled = true;
    };
  }, [isTauri, step, sourceDeviceId, sourceHelperReady, setSourceCounts, setSourceCountsMsg]);
}
