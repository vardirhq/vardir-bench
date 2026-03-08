import { useCallback, useEffect, useState } from "react";
import { pickFolder } from "../native/fs";
import {
  createMockIosBackendStatus,
  createMockIosScanResult,
  iosBackendStatus as fetchIosBackendStatus,
  iosBackupToDisk,
  iosFirmwareRestore,
  iosFirmwareUpdate,
  iosPair,
  iosRestoreFromBackup,
  iosScan,
  type IosBackendStatus,
  type IosFirmwareStage,
  type IosScanResult
} from "../native/ios";

export type IosStartFlow = "pick" | "clone" | "backup_restore" | "firmware" | "readiness";

type UseIosToolsParams = {
  isTauri: boolean;
  iosMockEnabled: boolean;
  iosAllowWipeRestore: boolean;
  iosBackupEncryptedDefault: boolean;
  iosScanIntervalSec: number;
  iosAutoRefreshOnOpen: boolean;
};

export function useIosTools(params: UseIosToolsParams) {
  const { isTauri, iosMockEnabled, iosAllowWipeRestore, iosBackupEncryptedDefault, iosScanIntervalSec, iosAutoRefreshOnOpen } = params;
  const [iosPageOpen, setIosPageOpen] = useState(false);
  const [iosStartFlow, setIosStartFlow] = useState<IosStartFlow>("pick");
  const [iosRestoreConfirmUdid, setIosRestoreConfirmUdid] = useState<string | null>(null);
  const [iosBackend, setIosBackend] = useState<IosBackendStatus | null>(null);
  const [iosScanData, setIosScanData] = useState<IosScanResult>({ devices: [] });
  const [iosLastScanAt, setIosLastScanAt] = useState<number | null>(null);
  const [iosActionMsg, setIosActionMsg] = useState<string | null>(null);
  const [iosOperationProgress, setIosOperationProgress] = useState<{
    operation: string;
    status: "running" | "completed" | "failed";
    stages: IosFirmwareStage[];
    currentStage: string | null;
    updatedAt: number;
  } | null>(null);

  const refreshIos = useCallback(async (): Promise<IosScanResult | null> => {
    if (!isTauri) return null;
    if (iosMockEnabled) {
      setIosBackend(createMockIosBackendStatus());
      const mockScan = createMockIosScanResult();
      setIosScanData(mockScan);
      setIosLastScanAt(Date.now());
      return mockScan;
    }
    const [backend, scan] = await Promise.all([
      fetchIosBackendStatus().catch((e: unknown) => ({
        ready: false,
        tools: [{ name: "ios_backend_status", present: false, error: e instanceof Error ? e.message : String(e) }]
      })),
      iosScan().catch((e: unknown) => ({ devices: [], error: e instanceof Error ? e.message : String(e) }))
    ]);
    setIosBackend(backend);
    setIosScanData(scan);
    setIosLastScanAt(Date.now());
    return scan;
  }, [isTauri, iosMockEnabled]);

  useEffect(() => {
    if (!isTauri) return;
    let canceled = false;
    const tick = async () => {
      await refreshIos();
      if (canceled) return;
    };
    void tick();
    const id = window.setInterval(() => void tick(), iosScanIntervalSec * 1000);
    return () => {
      canceled = true;
      window.clearInterval(id);
    };
  }, [isTauri, refreshIos, iosScanIntervalSec]);

  const openIosToolsFlow = useCallback((flow: IosStartFlow) => {
    setIosStartFlow(flow);
    setIosPageOpen(true);
    if (iosAutoRefreshOnOpen) {
      void refreshIos();
    }
  }, [iosAutoRefreshOnOpen, refreshIos]);

  const closeIosTools = useCallback(() => {
    setIosPageOpen(false);
  }, []);

  const pairIosDevice = useCallback(async (udid: string) => {
    if (!isTauri) return;
    if (iosMockEnabled) {
      setIosScanData((prev) => ({
        ...prev,
        devices: prev.devices.map((d) =>
          d.udid === udid
            ? {
                ...d,
                state: "ready",
                readiness: { ...d.readiness, unlocked: true, trusted: true, paired: true, passcode_required: false, trust_prompt_pending: false },
                detail: null
              }
            : d
        )
      }));
      setIosActionMsg("Mock: pairing succeeded.");
      setIosOperationProgress({
        operation: "Pair Device",
        status: "completed",
        stages: [
          { stage: "pairing", message: "Pairing" },
          { stage: "verifying", message: "Verifying" }
        ],
        currentStage: "verifying",
        updatedAt: Date.now()
      });
      return;
    }
    setIosOperationProgress({
      operation: "Pair Device",
      status: "running",
      stages: [
        { stage: "pairing", message: "Pairing" },
        { stage: "verifying", message: "Verifying" }
      ],
      currentStage: "pairing",
      updatedAt: Date.now()
    });
    setIosActionMsg("Pairing iOS device…");
    try {
      const r = await iosPair(udid);
      setIosActionMsg(r.ok ? "Pairing succeeded." : r.detail ?? "Pairing failed.");
      setIosOperationProgress((prev) => ({
        operation: "Pair Device",
        status: r.ok ? "completed" : "failed",
        stages: prev?.stages ?? [],
        currentStage: "verifying",
        updatedAt: Date.now()
      }));
      await refreshIos();
    } catch (e: unknown) {
      setIosActionMsg(e instanceof Error ? e.message : String(e));
      setIosOperationProgress((prev) => ({
        operation: "Pair Device",
        status: "failed",
        stages: prev?.stages ?? [],
        currentStage: "pairing",
        updatedAt: Date.now()
      }));
    }
  }, [iosMockEnabled, isTauri, refreshIos]);

  const updateIosDevice = useCallback(async (udid: string) => {
    if (!isTauri) return;
    if (iosMockEnabled) {
      setIosActionMsg("Mock: update finished (completed).");
      return;
    }
    const device = iosScanData.devices.find((d) => d.udid === udid);
    const mode = device?.mode ?? "unknown";
    if (!(mode === "normal" || mode === "recovery")) {
      setIosActionMsg(`Update is not available in ${mode} mode. Put device in normal/recovery mode and retry.`);
      return;
    }
    setIosActionMsg("Starting iOS update…");
    setIosOperationProgress({
      operation: "Update iOS",
      status: "running",
      stages: [
        { stage: "waiting_for_device", message: "Pairing" },
        { stage: "preparing_firmware", message: "Preparing" },
        { stage: "sending_components", message: "Running" },
        { stage: "verifying", message: "Verifying" },
        { stage: "completed", message: "Finalizing" }
      ],
      currentStage: "waiting_for_device",
      updatedAt: Date.now()
    });
    try {
      const r = await iosFirmwareUpdate(udid);
      const stageSummary = r.stages.map((s) => s.stage).join(" -> ");
      const refreshed = await refreshIos();
      const post = refreshed?.devices.find((d) => d.udid === udid);
      const trustHint = post && (!post.readiness.trusted || !post.readiness.paired)
        ? " Device may require unlock + Trust + re-pair after update."
        : "";
      setIosActionMsg(
        r.ok
          ? `Update finished (${r.state}).${stageSummary ? ` Stages: ${stageSummary}` : ""}${trustHint}`
          : `Update failed (${r.state}): ${r.detail ?? "unknown error"}`
      );
      setIosOperationProgress({
        operation: "Update iOS",
        status: r.ok ? "completed" : "failed",
        stages: r.stages.length > 0 ? r.stages : [{ stage: "completed", message: "Completed" }],
        currentStage: r.stages.length > 0 ? r.stages[r.stages.length - 1]!.stage : "completed",
        updatedAt: Date.now()
      });
    } catch (e: unknown) {
      setIosActionMsg(e instanceof Error ? e.message : String(e));
      setIosOperationProgress((prev) => ({
        operation: "Update iOS",
        status: "failed",
        stages: prev?.stages ?? [],
        currentStage: prev?.currentStage ?? null,
        updatedAt: Date.now()
      }));
    }
  }, [iosMockEnabled, iosScanData.devices, isTauri, refreshIos]);

  const restoreIosDevice = useCallback(async (udid: string) => {
    if (!isTauri) return;
    if (!iosAllowWipeRestore) {
      setIosActionMsg("Wipe restore is disabled in Settings > iOS.");
      return;
    }
    const device = iosScanData.devices.find((d) => d.udid === udid);
    const mode = device?.mode ?? "unknown";
    if (!(mode === "normal" || mode === "recovery" || mode === "dfu")) {
      setIosActionMsg(`Restore is not available in ${mode} mode.`);
      return;
    }
    setIosRestoreConfirmUdid(udid);
  }, [iosAllowWipeRestore, iosScanData.devices, isTauri]);

  const backupIosDeviceToDisk = useCallback(async (udid: string) => {
    if (!isTauri) return;
    const outputRoot = await pickFolder();
    if (!outputRoot) return;
    const encrypted = iosBackupEncryptedDefault;
    if (!encrypted) {
      const ok = window.confirm("Unencrypted backup selected. This may reduce migration completeness and security. Continue?");
      if (!ok) return;
    }
    let passphrase: string | undefined;
    if (encrypted) {
      const entered = window.prompt("Backup passphrase for encrypted iOS backup (minimum 8 characters).", "");
      if (entered === null) return;
      if (entered.trim().length < 8) {
        setIosActionMsg("Encrypted backup requires a passphrase with at least 8 characters.");
        return;
      }
      passphrase = entered.trim();
    }
    if (iosMockEnabled) {
      setIosActionMsg(`Mock: ${encrypted ? "encrypted" : "unencrypted"} backup completed in ${outputRoot}.`);
      setIosOperationProgress({
        operation: "Backup to Disk",
        status: "completed",
        stages: [
          { stage: "preparing", message: "Preparing" },
          { stage: "copying_data", message: "Backing up" },
          { stage: "verifying", message: "Verifying" },
          { stage: "backup_completed", message: "Finalizing" }
        ],
        currentStage: "backup_completed",
        updatedAt: Date.now()
      });
      return;
    }
    setIosActionMsg(`Starting iOS ${encrypted ? "encrypted" : "unencrypted"} backup…`);
    setIosOperationProgress({
      operation: "Backup to Disk",
      status: "running",
      stages: [
        { stage: "preparing", message: "Preparing" },
        { stage: "copying_data", message: "Backing up" },
        { stage: "verifying", message: "Verifying" },
        { stage: "backup_completed", message: "Finalizing" }
      ],
      currentStage: "preparing",
      updatedAt: Date.now()
    });
    try {
      const r = await iosBackupToDisk(udid, outputRoot, encrypted, passphrase);
      const stageSummary = r.stages.map((s) => s.stage).join(" -> ");
      setIosActionMsg(
        r.ok
          ? `Backup finished (${r.state}). ${r.backup_path ? `Path: ${r.backup_path}. ` : ""}${stageSummary ? `Stages: ${stageSummary}` : ""}`.trim()
          : `Backup failed (${r.state}): ${r.detail ?? "unknown error"}`
      );
      setIosOperationProgress({
        operation: "Backup to Disk",
        status: r.ok ? "completed" : "failed",
        stages: r.stages.length > 0 ? r.stages : [{ stage: "backup_completed", message: "Completed" }],
        currentStage: r.stages.length > 0 ? r.stages[r.stages.length - 1]!.stage : "backup_completed",
        updatedAt: Date.now()
      });
      await refreshIos();
    } catch (e: unknown) {
      setIosActionMsg(e instanceof Error ? e.message : String(e));
      setIosOperationProgress((prev) => ({
        operation: "Backup to Disk",
        status: "failed",
        stages: prev?.stages ?? [],
        currentStage: prev?.currentStage ?? null,
        updatedAt: Date.now()
      }));
    }
  }, [iosBackupEncryptedDefault, iosMockEnabled, isTauri, refreshIos]);

  const restoreIosDeviceFromBackup = useCallback(async (udid: string) => {
    if (!isTauri) return;
    const backupPath = await pickFolder();
    if (!backupPath) return;
    const passphrase = window.prompt("Backup passphrase (if encrypted). Leave blank if not required.", "");
    if (passphrase === null) return;
    if (iosMockEnabled) {
      setIosActionMsg(`Mock: restore from backup completed using ${backupPath}.`);
      setIosOperationProgress({
        operation: "Restore from Backup",
        status: "completed",
        stages: [
          { stage: "starting_restore", message: "Pairing" },
          { stage: "restoring_data", message: "Restoring" },
          { stage: "restore_completed", message: "Finalizing" }
        ],
        currentStage: "restore_completed",
        updatedAt: Date.now()
      });
      return;
    }
    setIosActionMsg("Starting iOS restore from backup…");
    setIosOperationProgress({
      operation: "Restore from Backup",
      status: "running",
      stages: [
        { stage: "starting_restore", message: "Pairing" },
        { stage: "restoring_data", message: "Restoring" },
        { stage: "restore_completed", message: "Finalizing" }
      ],
      currentStage: "starting_restore",
      updatedAt: Date.now()
    });
    try {
      const r = await iosRestoreFromBackup(udid, backupPath, passphrase.trim() ? passphrase : undefined);
      const stageSummary = r.stages.map((s) => s.stage).join(" -> ");
      setIosActionMsg(
        r.ok
          ? `Restore from backup finished (${r.state}).${stageSummary ? ` Stages: ${stageSummary}` : ""}`
          : `Restore from backup failed (${r.state}): ${r.detail ?? "unknown error"}`
      );
      setIosOperationProgress({
        operation: "Restore from Backup",
        status: r.ok ? "completed" : "failed",
        stages: r.stages.length > 0 ? r.stages : [{ stage: "restore_completed", message: "Completed" }],
        currentStage: r.stages.length > 0 ? r.stages[r.stages.length - 1]!.stage : "restore_completed",
        updatedAt: Date.now()
      });
      await refreshIos();
    } catch (e: unknown) {
      setIosActionMsg(e instanceof Error ? e.message : String(e));
      setIosOperationProgress((prev) => ({
        operation: "Restore from Backup",
        status: "failed",
        stages: prev?.stages ?? [],
        currentStage: prev?.currentStage ?? null,
        updatedAt: Date.now()
      }));
    }
  }, [iosMockEnabled, isTauri, refreshIos]);

  const confirmRestoreIosDevice = useCallback(async () => {
    if (!isTauri) return;
    const udid = iosRestoreConfirmUdid;
    if (!udid) return;
    setIosRestoreConfirmUdid(null);
    if (iosMockEnabled) {
      setIosActionMsg("Mock: restore finished (completed).");
      setIosOperationProgress({
        operation: "Restore (Wipe)",
        status: "completed",
        stages: [
          { stage: "waiting_for_device", message: "Pairing" },
          { stage: "preparing_firmware", message: "Preparing" },
          { stage: "flashing", message: "Running" },
          { stage: "verifying", message: "Verifying" },
          { stage: "completed", message: "Finalizing" }
        ],
        currentStage: "completed",
        updatedAt: Date.now()
      });
      return;
    }
    setIosActionMsg("Starting iOS restore (wipe)…");
    setIosOperationProgress({
      operation: "Restore (Wipe)",
      status: "running",
      stages: [
        { stage: "waiting_for_device", message: "Pairing" },
        { stage: "preparing_firmware", message: "Preparing" },
        { stage: "flashing", message: "Running" },
        { stage: "verifying", message: "Verifying" },
        { stage: "completed", message: "Finalizing" }
      ],
      currentStage: "waiting_for_device",
      updatedAt: Date.now()
    });
    try {
      const r = await iosFirmwareRestore(udid);
      const stageSummary = r.stages.map((s) => s.stage).join(" -> ");
      const refreshed = await refreshIos();
      const post = refreshed?.devices.find((d) => d.udid === udid);
      const trustHint = post && (!post.readiness.trusted || !post.readiness.paired)
        ? " Device may require unlock + Trust + re-pair after restore."
        : "";
      setIosActionMsg(
        r.ok
          ? `Restore finished (${r.state}).${stageSummary ? ` Stages: ${stageSummary}` : ""}${trustHint}`
          : `Restore failed (${r.state}): ${r.detail ?? "unknown error"}`
      );
      setIosOperationProgress({
        operation: "Restore (Wipe)",
        status: r.ok ? "completed" : "failed",
        stages: r.stages.length > 0 ? r.stages : [{ stage: "completed", message: "Completed" }],
        currentStage: r.stages.length > 0 ? r.stages[r.stages.length - 1]!.stage : "completed",
        updatedAt: Date.now()
      });
    } catch (e: unknown) {
      setIosActionMsg(e instanceof Error ? e.message : String(e));
      setIosOperationProgress((prev) => ({
        operation: "Restore (Wipe)",
        status: "failed",
        stages: prev?.stages ?? [],
        currentStage: prev?.currentStage ?? null,
        updatedAt: Date.now()
      }));
    }
  }, [iosMockEnabled, iosRestoreConfirmUdid, isTauri, refreshIos]);

  return {
    iosPageOpen,
    setIosPageOpen,
    closeIosTools,
    iosStartFlow,
    iosRestoreConfirmUdid,
    setIosRestoreConfirmUdid,
    iosBackend,
    iosScanData,
    iosLastScanAt,
    iosActionMsg,
    iosOperationProgress,
    refreshIos,
    openIosToolsFlow,
    pairIosDevice,
    updateIosDevice,
    restoreIosDevice,
    backupIosDeviceToDisk,
    restoreIosDeviceFromBackup,
    confirmRestoreIosDevice
  };
}
