import { useEffect } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { DeviceInfo } from "../model/types";
import { adbDeviceToDeviceInfo, adbScan, type AdbDevice } from "./adb";
import type { Action, WizardState } from "../wizard/state";

type UseAdbDeviceScanParams = {
  autoDetectDevices: boolean;
  step: WizardState["step"];
  stateRef: MutableRefObject<WizardState>;
  dispatch: Dispatch<Action>;
  setAdbScanning: Dispatch<SetStateAction<boolean>>;
  setAdbLastScanAt: Dispatch<SetStateAction<number | null>>;
  setAdbLastPath: Dispatch<SetStateAction<string | null>>;
  setAdbError: Dispatch<SetStateAction<string | null>>;
  setAdbLastDevices: Dispatch<SetStateAction<AdbDevice[]>>;
  setAdbLastDeviceStates: Dispatch<SetStateAction<Array<{ serial: string; state: string }>>>;
  setDetectedById: Dispatch<SetStateAction<Record<string, DeviceInfo>>>;
  adbStateToConnStatus: (state: string) => "connected" | "unauthorized" | "offline" | "empty";
  sleep: (ms: number) => Promise<void>;
};

export function useAdbDeviceScan(params: UseAdbDeviceScanParams) {
  const {
    autoDetectDevices,
    step,
    stateRef,
    dispatch,
    setAdbScanning,
    setAdbLastScanAt,
    setAdbLastPath,
    setAdbError,
    setAdbLastDevices,
    setAdbLastDeviceStates,
    setDetectedById,
    adbStateToConnStatus,
    sleep
  } = params;

  useEffect(() => {
    if (!autoDetectDevices) return;
    if (step !== "select_source" && step !== "select_target") return;

    let stopped = false;
    let inFlight = false;
    const applyDevices = async () => {
      if (inFlight) return;
      inFlight = true;
      setAdbScanning(true);
      const res = await adbScan().catch((e: unknown) => ({
        devices: [],
        error: e instanceof Error ? e.message : String(e),
        adb_path: null,
        raw_devices_output: null
      }));
      if (stopped) return;

      setAdbLastScanAt(Date.now());
      setAdbLastPath(res.adb_path ? String(res.adb_path) : null);
      setAdbError(res.error ? String(res.error) : null);

      const list = res.devices ?? [];
      setAdbLastDevices(list);
      setAdbLastDeviceStates(list.map((d) => ({ serial: d.serial, state: d.state })));
      setDetectedById((prev) => {
        let next = prev;
        for (const d of list) {
          const info = adbDeviceToDeviceInfo(d);
          if (!next[info.id]) next = { ...next, [info.id]: info };
        }
        return next;
      });

      const map = new Map(list.map((d) => [d.serial, d] as const));

      const applySelected = (which: "source" | "target") => {
        const s = stateRef.current;
        const currentId = which === "source" ? s.sourceDeviceId : s.targetDeviceId;
        if (!currentId.startsWith("adb:")) return;

        const serial = currentId.slice("adb:".length);
        const d = map.get(serial);
        const desiredStatus = d ? adbStateToConnStatus(d.state) : "empty";
        const currentStatus = which === "source" ? s.sourceStatus : s.targetStatus;

        if (currentStatus !== desiredStatus) dispatch({ type: "setDeviceStatus", which, status: desiredStatus });
        if (desiredStatus !== "connected") dispatch({ type: "setHelperReady", which, ready: false });
      };

      applySelected("source");
      applySelected("target");

      setAdbScanning(false);
      inFlight = false;
    };

    const loop = async () => {
      await sleep(250);
      while (!stopped) {
        try {
          await applyDevices();
        } catch {
          // ignore
        }
        await sleep(1000);
      }
    };

    void loop();
    return () => {
      stopped = true;
      setAdbScanning(false);
    };
  }, [
    autoDetectDevices,
    step,
    stateRef,
    dispatch,
    setAdbScanning,
    setAdbLastScanAt,
    setAdbLastPath,
    setAdbError,
    setAdbLastDevices,
    setAdbLastDeviceStates,
    setDetectedById,
    adbStateToConnStatus,
    sleep
  ]);
}
