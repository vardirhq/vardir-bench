import type { ModuleResult } from "../model/types";
import { decryptBackupToDir, readBackupEncryptionMeta } from "../backup/encryption";
import { joinPath, mkdirAll, tempDir, writeTextFile } from "../native/fs";
import { classifyTransferError } from "./errors";
import type { TransferEngineCallbacks, TransferEngineResult, TransferRunOptions, TransferRuntimeState, TransferTickPayload } from "./engineTypes";
import { finalizeTransfer } from "./finalize";
import { runMediaModule } from "./mediaModule";
import { runContactsSmsModule } from "./contactsSmsModule";
import { createCheckpointStore } from "./checkpoints";

export async function runRealTransferEngine(
  runtime: TransferRuntimeState,
  options: TransferRunOptions,
  abortSignal: AbortSignal,
  callbacks: TransferEngineCallbacks
): Promise<TransferEngineResult> {
  const { appendLog, transferTick, setModuleProgress, onModuleRecorded, sleep } = callbacks;
  const {
    backupRootDir,
    restoreDir,
    backupEncryptEnabled,
    backupEncryptPassphrase,
    backupRestorePassphrase,
    cleanupModeEnabled,
    cleanupRemoveTransferFolders
  } = options;

  const abortIfNeeded = () => {
    if (abortSignal.aborted) {
      const err = new Error("Canceled");
      (err as { code?: string }).code = "ABORT_ERR";
      throw err;
    }
  };

  const checkpoints = createCheckpointStore();

  const tick = (payload: TransferTickPayload) => {
    transferTick(payload);
  };

  const enabled = runtime.modules.filter((m) => m.enabled);
  if (enabled.length === 0) throw new Error("Select at least one category.");

  tick({ overall: 0.03, phaseLabel: "Preparing", phaseProgress: 0.1, message: "Preparing transfer..." });
  abortIfNeeded();

  const sourceId = runtime.sourceDeviceId;
  const targetId = runtime.targetDeviceId;

  const safeIso = new Date().toISOString().replaceAll(":", "-");
  const isDiskTarget = targetId.startsWith("disk:");
  const isFileSource = sourceId.startsWith("file:");
  const outDir = isDiskTarget ? joinPath(backupRootDir ?? "", `phone-transfer-backup-${safeIso}`) : null;

  if (isDiskTarget) {
    if (!backupRootDir) throw new Error("Choose a backup destination folder.");
    if (backupEncryptEnabled && backupEncryptPassphrase.trim().length < 8) throw new Error("Backup encryption passphrase must be at least 8 characters.");

    await mkdirAll(outDir!);
    await writeTextFile(
      joinPath(outDir!, "manifest.json"),
      JSON.stringify(
        {
          schemaVersion: 1,
          createdAt: Date.now(),
          modules: enabled.map((m) => m.key),
          sourceDeviceId: sourceId
        },
        null,
        2
      )
    );
  }
  if (isFileSource && !restoreDir) throw new Error("Choose a backup folder to restore from.");

  const temp = await tempDir();
  const stableSessionKey = `${sourceId}__${targetId}`.replace(/[^a-zA-Z0-9._-]/g, "_");
  const stagingRoot = joinPath(temp, `phone-transfer-staging-${stableSessionKey}`);
  let effectiveRestoreDir = restoreDir;
  if (isFileSource && restoreDir) {
    const meta = await readBackupEncryptionMeta(restoreDir);
    if (meta) {
      if (backupRestorePassphrase.trim().length < 8) throw new Error("Enter backup decryption passphrase (minimum 8 characters).");
      const decryptDir = joinPath(temp, `phone-transfer-decrypted-${stableSessionKey}`);
      tick({ overall: 0.05, phaseLabel: "Preparing", phaseProgress: 0.18, message: "Decrypting backup folder..." });
      await decryptBackupToDir(restoreDir, decryptDir, backupRestorePassphrase);
      effectiveRestoreDir = decryptDir;
      tick({ overall: 0.07, phaseLabel: "Preparing", phaseProgress: 0.28, message: "Backup decrypted." });
    }
  }

  const modules: ModuleResult[] = [];
  const recordModule = (key: ModuleResult["key"], label: string, status: ModuleResult["status"], details: string, counts?: ModuleResult["counts"]) => {
    const result: ModuleResult = { key, label, status, details, counts };
    modules.push(result);
    onModuleRecorded(result);
    setModuleProgress(key, {
      status: status === "transferred" ? "done" : status === "failed" ? "failed" : "skipped",
      note: details
    });
  };

  const moduleChunk = enabled.length > 0 ? 0.85 / enabled.length : 0.85;
  let baseOverall = 0.08;

  for (const mod of enabled) {
    abortIfNeeded();
    tick({ overall: baseOverall, phaseLabel: mod.label, phaseProgress: 0.05, message: `${mod.label}: starting...` });
    setModuleProgress(mod.key, { status: "running", done: 0, total: null, current: "Starting...", note: null });

    try {
      if (mod.key === "contacts" || mod.key === "sms") {
        await runContactsSmsModule({
          mod: { key: mod.key, label: mod.label },
          sourceId,
          targetId,
          isDiskTarget,
          isFileSource,
          outDir,
          effectiveRestoreDir,
          sourceHelperReady: runtime.sourceHelperReady,
          targetHelperReady: runtime.targetHelperReady,
          baseOverall,
          moduleChunk,
          setModuleProgress,
          tick,
          recordModule,
          abortIfNeeded
        });
      } else if (mod.key === "photos" || mod.key === "videos" || mod.key === "music") {
        await runMediaModule(
          {
            mod: { key: mod.key, label: mod.label },
            sourceId,
            targetId,
            isDiskTarget,
            isFileSource,
            outDir,
            effectiveRestoreDir,
            stagingRoot,
            baseOverall,
            moduleChunk,
            verify: runtime.verify,
            appendLog,
            setModuleProgress,
            tick,
            recordModule,
            abortIfNeeded
          },
          checkpoints
        );
      } else {
        recordModule(mod.key, mod.label, "skipped", "Not implemented yet.");
      }
    } catch (e: unknown) {
      const raw = e instanceof Error ? e.message : String(e);
      const classified = classifyTransferError(raw);
      setModuleProgress(mod.key, { status: "failed", current: null, note: classified.message });
      recordModule(mod.key, mod.label, "failed", classified.message);
      appendLog({ ts: Date.now(), level: classified.isLinkIssue ? "warn" : "error", message: `${mod.label}: ${classified.message}` });
    }

    baseOverall += moduleChunk;
  }

  const { outcome, cleanupActions } = await finalizeTransfer({
    modules,
    sourceId,
    targetId,
    isDiskTarget,
    backupEncryptEnabled,
    backupEncryptPassphrase,
    outDir,
    cleanupModeEnabled,
    cleanupRemoveTransferFolders,
    removeHelperAfter: runtime.removeHelperAfter,
    appendLog,
    tick,
    sleep,
    abortIfNeeded
  });

  return { outcome, modules, cleanupActions };
}
