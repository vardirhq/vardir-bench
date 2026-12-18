import { useCallback, useEffect, useState } from "react";
import { pickFolder } from "../native/fs";
import {
  createMockIosBackendStatus,
  createMockIosScanResult,
  iosBackendStatus as fetchIosBackendStatus,
  iosBackupToDisk,
  iosFirmwarePrepareArtifact,
  iosFirmwareRestorePreflight,
  iosFirmwareRestore,
  iosFirmwareUpdate,
  iosPair,
  iosRestoreFromBackup,
  iosScan,
  type IosFirmwareArtifact,
  type IosFirmwareArtifactPrepareResult,
  type IosFirmwarePreflight,
  type IosBackendStatus,
  type IosFirmwareStage,
  type IosScanResult
} from "../native/ios";

function iosVersionNewer(source: string, target: string): boolean {
  const parse = (v: string) => v.split(".").map((p) => parseInt(p, 10) || 0);
  const a = parse(source);
  const b = parse(target);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av > bv) return true;
    if (av < bv) return false;
  }
  return false;
}

export type IosStartFlow = "pick" | "clone" | "backup_restore" | "firmware" | "readiness";

export type IosRestoreConfirmState = {
  udid: string;
  deviceLabel: string;
  preflight: IosFirmwarePreflight;
  artifact: IosFirmwareArtifact | null;
};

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
  const [iosRestoreConfirmState, setIosRestoreConfirmState] = useState<IosRestoreConfirmState | null>(null);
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
    setIosRestoreConfirmState(null);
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
    setIosActionMsg("Running iOS restore preflight…");
    setIosOperationProgress({
      operation: "Quick Preflight",
      status: "running",
      stages: [
        { stage: "preflight", message: "Checking tooling, connection, and readiness" }
      ],
      currentStage: "preflight",
      updatedAt: Date.now()
    });
    try {
      const prepared = await iosFirmwareRestorePreflight(udid);
      if (!prepared.ok) {
        setIosActionMsg(`Restore preflight failed: ${prepared.detail ?? prepared.preflight.blocking_reason ?? "unknown error"}`);
        setIosOperationProgress({
          operation: "Quick Preflight",
          status: "failed",
          stages: [{ stage: "preflight", message: "Preflight failed" }],
          currentStage: "preflight",
          updatedAt: Date.now()
        });
        return;
      }
      setIosActionMsg("Quick preflight passed. Preparing signed firmware…");
      setIosOperationProgress({
        operation: "Firmware Preparation",
        status: "running",
        stages: [
          { stage: "resolving_ipsw", message: "Resolving signed IPSW" },
          { stage: "preparing_firmware", message: "Downloading or verifying firmware cache" },
          { stage: "firmware_ready", message: "Firmware ready" }
        ],
        currentStage: "resolving_ipsw",
        updatedAt: Date.now()
      });
      let artifactResult: IosFirmwareArtifactPrepareResult;
      try {
        if (iosMockEnabled) {
          artifactResult = {
            ok: true,
            state: "firmware_ready",
            detail: "Mock: signed firmware prepared.",
            artifact: prepared.artifact ?? null,
            stages: [
              { stage: "resolving_ipsw", message: "Resolved signed IPSW metadata" },
              { stage: "preparing_firmware", message: "Mock firmware ready" },
              { stage: "firmware_ready", message: "Firmware ready" }
            ]
          };
        } else {
          artifactResult = await iosFirmwarePrepareArtifact(udid);
        }
      } catch (e: unknown) {
        setIosActionMsg(`Firmware preparation failed: ${e instanceof Error ? e.message : String(e)}`);
        setIosOperationProgress({
          operation: "Firmware Preparation",
          status: "failed",
          stages: [
            { stage: "resolving_ipsw", message: "Resolved signed IPSW metadata" },
            { stage: "preparing_firmware", message: "Firmware preparation failed" }
          ],
          currentStage: "preparing_firmware",
          updatedAt: Date.now()
        });
        return;
      }
      if (!artifactResult.ok) {
        const failedStages = artifactResult.stages.length > 0 ? artifactResult.stages : [{ stage: "preparing_firmware", message: "Firmware preparation failed" }];
        const lastStage = failedStages[failedStages.length - 1]?.stage ?? "preparing_firmware";
        setIosActionMsg(`Firmware preparation failed: ${artifactResult.detail ?? "unknown error"}`);
        setIosOperationProgress({
          operation: "Firmware Preparation",
          status: "failed",
          stages: failedStages,
          currentStage: lastStage,
          updatedAt: Date.now()
        });
        return;
      }
      setIosRestoreConfirmState({
        udid,
        deviceLabel: device?.name ?? device?.product_type ?? device?.model_identifier ?? udid,
        preflight: prepared.preflight,
        artifact: artifactResult.artifact ?? null
      });
      const prepDetail = artifactResult.detail ?? "Signed firmware prepared.";
      setIosActionMsg(`${prepDetail} Review the confirmation panel before starting the wipe restore.`);
      setIosOperationProgress(null);
    } catch (e: unknown) {
      setIosActionMsg(e instanceof Error ? e.message : String(e));
      setIosOperationProgress({
        operation: "Quick Preflight",
        status: "failed",
        stages: [{ stage: "preflight", message: "Preflight failed" }],
        currentStage: "preflight",
        updatedAt: Date.now()
      });
    }
  }, [iosAllowWipeRestore, iosMockEnabled, iosScanData.devices, isTauri]);

  const backupIosDeviceToDisk = useCallback(async (udid: string, passphrase: string | undefined, encrypted: boolean) => {
    if (!isTauri) return;
    const outputRoot = await pickFolder();
    if (!outputRoot) return;
    if (encrypted && (!passphrase || passphrase.trim().length < 8)) {
      setIosActionMsg("Encrypted backup requires a passphrase with at least 8 characters.");
      return;
    }
    const passphraseToUse = encrypted ? passphrase?.trim() : undefined;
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
      const r = await iosBackupToDisk(udid, outputRoot, encrypted, passphraseToUse);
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
  }, [iosMockEnabled, isTauri, refreshIos]);

  const restoreIosDeviceFromBackup = useCallback(async (udid: string, passphrase: string | undefined) => {
    if (!isTauri) return;
    const backupPath = await pickFolder();
    if (!backupPath) return;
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
      const r = await iosRestoreFromBackup(udid, backupPath, passphrase?.trim() || undefined);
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
    const pending = iosRestoreConfirmState;
    if (!pending) return;
    const { udid, artifact } = pending;
    setIosRestoreConfirmState(null);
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
          ? `Restore finished (${r.state}).${stageSummary ? ` Stages: ${stageSummary}` : ""}${artifact?.version ? ` IPSW: ${artifact.version} (${artifact.buildid}).` : ""}${trustHint}`
          : `Restore failed (${r.state}): ${r.detail ?? "unknown error"}${r.recovery_guidance ? ` ${r.recovery_guidance}` : ""}`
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
  }, [iosMockEnabled, iosRestoreConfirmState, isTauri, refreshIos]);

  const cloneIosDevices = useCallback(async (sourceUdid: string, targetUdid: string, passphrase: string | undefined) => {
    if (!isTauri) return;
    const outputRoot = await pickFolder();
    if (!outputRoot) return;

    if (iosMockEnabled) {
      setIosOperationProgress({
        operation: "Clone iOS→iOS",
        status: "completed",
        stages: [
          { stage: "backup_source", message: "Backed up source" },
          { stage: "restore_target", message: "Restored to target" }
        ],
        currentStage: "restore_target",
        updatedAt: Date.now()
      });
      setIosActionMsg("Mock: clone completed.");
      return;
    }

    const passphraseToUse = passphrase?.trim() || undefined;

    // Step 1: Backup source
    setIosOperationProgress({
      operation: "Clone iOS→iOS",
      status: "running",
      stages: [
        { stage: "backup_source", message: "Backing up source" },
        { stage: "restore_target", message: "Restoring to target" }
      ],
      currentStage: "backup_source",
      updatedAt: Date.now()
    });
    setIosActionMsg("Clone step 1/3: backing up source iPhone…");
    let backupPath: string;
    try {
      const r = await iosBackupToDisk(sourceUdid, outputRoot, true, passphraseToUse);
      if (!r.ok || !r.backup_path) {
        setIosActionMsg(`Clone failed at backup: ${r.detail ?? "unknown error"}`);
        setIosOperationProgress((prev) => ({ ...prev!, status: "failed", updatedAt: Date.now() }));
        return;
      }
      backupPath = r.backup_path;
    } catch (e: unknown) {
      setIosActionMsg(`Clone failed at backup: ${e instanceof Error ? e.message : String(e)}`);
      setIosOperationProgress((prev) => ({ ...prev!, status: "failed", updatedAt: Date.now() }));
      return;
    }

    // Step 2: Update target if iOS version is older than source
    const sourceDev = iosScanData.devices.find((d) => d.udid === sourceUdid);
    const targetDev = iosScanData.devices.find((d) => d.udid === targetUdid);
    const sourceVer = sourceDev?.ios_version ?? "";
    const targetVer = targetDev?.ios_version ?? "";
    const needsUpdate = sourceVer && targetVer && iosVersionNewer(sourceVer, targetVer);
    if (needsUpdate) {
      setIosOperationProgress({
        operation: "Clone iOS→iOS",
        status: "running",
        stages: [
          { stage: "backup_source", message: "Source backed up" },
          { stage: "update_target", message: "Updating target" },
          { stage: "restore_target", message: "Restoring to target" }
        ],
        currentStage: "update_target",
        updatedAt: Date.now()
      });
      setIosActionMsg(`Clone step 2/3: updating target (iOS ${targetVer} → ${sourceVer} required)…`);
      try {
        const r = await iosFirmwareUpdate(targetUdid);
        if (!r.ok) {
          setIosActionMsg(`Clone failed at target update: ${r.detail ?? "unknown error"}`);
          setIosOperationProgress((prev) => ({ ...prev!, status: "failed", updatedAt: Date.now() }));
          return;
        }
        await refreshIos();
      } catch (e: unknown) {
        setIosActionMsg(`Clone failed at target update: ${e instanceof Error ? e.message : String(e)}`);
        setIosOperationProgress((prev) => ({ ...prev!, status: "failed", updatedAt: Date.now() }));
        return;
      }
    }

    // Step 3: Restore backup to target
    setIosOperationProgress((prev) => ({
      ...prev!,
      currentStage: "restore_target",
      updatedAt: Date.now()
    }));
    setIosActionMsg("Clone step 3/3: restoring backup to target iPhone…");
    try {
      const r = await iosRestoreFromBackup(targetUdid, backupPath, passphraseToUse);
      if (r.ok) {
        setIosActionMsg(`Clone complete. Restored iOS ${sourceVer || "?"} to target.`);
        setIosOperationProgress((prev) => ({ ...prev!, status: "completed", updatedAt: Date.now() }));
      } else {
        setIosActionMsg(`Clone failed at restore: ${r.detail ?? "unknown error"}`);
        setIosOperationProgress((prev) => ({ ...prev!, status: "failed", updatedAt: Date.now() }));
      }
      await refreshIos();
    } catch (e: unknown) {
      setIosActionMsg(`Clone failed at restore: ${e instanceof Error ? e.message : String(e)}`);
      setIosOperationProgress((prev) => ({ ...prev!, status: "failed", updatedAt: Date.now() }));
    }
  }, [iosMockEnabled, iosScanData.devices, isTauri, refreshIos]);

  return {
    iosPageOpen,
    setIosPageOpen,
    closeIosTools,
    iosStartFlow,
    iosRestoreConfirmState,
    setIosRestoreConfirmState,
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
    confirmRestoreIosDevice,
    cloneIosDevices
  };
}
