import type { ModuleResult, TransferLog, TransferReport } from "../model/types";
import { encryptBackupFolder } from "../backup/encryption";
import { adbShell } from "../native/adb";
import { helperUninstall } from "../native/helper";
import type { TransferTickPayload } from "./engineTypes";

type FinalizeTransferParams = {
  modules: ModuleResult[];
  sourceId: string;
  targetId: string;
  isDiskTarget: boolean;
  backupEncryptEnabled: boolean;
  backupEncryptPassphrase: string;
  outDir: string | null;
  cleanupModeEnabled: boolean;
  cleanupRemoveTransferFolders: boolean;
  removeHelperAfter: boolean;
  appendLog: (log: TransferLog) => void;
  tick: (payload: TransferTickPayload) => void;
  sleep: (ms: number) => Promise<void>;
  abortIfNeeded: () => void;
};

export async function finalizeTransfer(params: FinalizeTransferParams): Promise<{
  outcome: TransferReport["outcome"];
  cleanupActions: NonNullable<TransferReport["cleanup"]>["actions"];
}> {
  const {
    modules,
    sourceId,
    targetId,
    isDiskTarget,
    backupEncryptEnabled,
    backupEncryptPassphrase,
    outDir,
    cleanupModeEnabled,
    cleanupRemoveTransferFolders,
    removeHelperAfter,
    appendLog,
    tick,
    sleep,
    abortIfNeeded
  } = params;

  abortIfNeeded();
  tick({ overall: 0.92, phaseLabel: "Finalizing", phaseProgress: 0.5, message: "Finalizing..." });
  await sleep(250);

  if (isDiskTarget && backupEncryptEnabled) {
    tick({ overall: 0.94, phaseLabel: "Finalizing", phaseProgress: 0.68, message: "Encrypting backup files..." });
    await encryptBackupFolder(outDir!, backupEncryptPassphrase);
    appendLog({ ts: Date.now(), level: "info", message: "Backup encryption complete." });
    tick({ overall: 0.96, phaseLabel: "Finalizing", phaseProgress: 0.78, message: "Backup encrypted." });
  }

  const anyFailed = modules.some((m) => m.status === "failed");
  const anySkipped = modules.some((m) => m.status === "skipped");
  let outcome: TransferReport["outcome"] = anyFailed || anySkipped ? (modules.every((m) => m.status !== "transferred") ? "failed" : "partial") : "success";

  const cleanupActions: NonNullable<TransferReport["cleanup"]>["actions"] = [];
  if (cleanupModeEnabled && (outcome === "success" || outcome === "partial")) {
    const cleanupTargets = [sourceId, targetId].filter((id) => id.startsWith("adb:"));
    const uniqueCleanupTargets = [...new Set(cleanupTargets)];

    if (uniqueCleanupTargets.length > 0 && removeHelperAfter) {
      tick({ overall: 0.97, phaseLabel: "Finalizing", phaseProgress: 0.82, message: "Cleanup: removing helper app(s)..." });
      let cleanupFailures = 0;
      for (const id of uniqueCleanupTargets) {
        try {
          await helperUninstall(id);
          appendLog({ ts: Date.now(), level: "info", message: `Cleanup: helper removed from ${id}.` });
        } catch (e: unknown) {
          cleanupFailures += 1;
          const msg = e instanceof Error ? e.message : String(e);
          appendLog({ ts: Date.now(), level: "warn", message: `Cleanup: failed to remove helper from ${id}: ${msg}` });
        }
      }
      cleanupActions.push({
        key: "remove_helper",
        label: "Remove helper app",
        attempted: true,
        success: cleanupFailures === 0,
        detail: cleanupFailures === 0 ? "Removed from all connected phones." : `${cleanupFailures} phone(s) failed helper removal.`
      });
      if (cleanupFailures > 0 && outcome === "success") outcome = "partial";
    } else {
      cleanupActions.push({
        key: "remove_helper",
        label: "Remove helper app",
        attempted: false,
        success: true,
        detail: removeHelperAfter ? "No eligible connected Android phone." : "Skipped by cleanup settings."
      });
    }

    if (cleanupRemoveTransferFolders && uniqueCleanupTargets.length > 0) {
      tick({ overall: 0.985, phaseLabel: "Finalizing", phaseProgress: 0.9, message: "Cleanup: removing transfer folders..." });
      let folderFailures = 0;
      for (const id of uniqueCleanupTargets) {
        try {
          await adbShell(id, [
            "sh",
            "-c",
            "rm -rf /sdcard/Pictures/PhoneTransfer /sdcard/Movies/PhoneTransfer /sdcard/Music/PhoneTransfer"
          ], 20);
          appendLog({ ts: Date.now(), level: "info", message: `Cleanup: removed transfer folders on ${id}.` });
        } catch (e: unknown) {
          folderFailures += 1;
          const msg = e instanceof Error ? e.message : String(e);
          appendLog({ ts: Date.now(), level: "warn", message: `Cleanup: failed folder removal on ${id}: ${msg}` });
        }
      }
      cleanupActions.push({
        key: "remove_transfer_folders",
        label: "Remove transfer folders",
        attempted: true,
        success: folderFailures === 0,
        detail: folderFailures === 0 ? "Transfer folders removed from connected phones." : `${folderFailures} phone(s) failed folder cleanup.`
      });
      if (folderFailures > 0 && outcome === "success") outcome = "partial";
    } else {
      cleanupActions.push({
        key: "remove_transfer_folders",
        label: "Remove transfer folders",
        attempted: false,
        success: true,
        detail: cleanupRemoveTransferFolders ? "No eligible connected Android phone." : "Skipped by cleanup settings."
      });
    }
  }

  return { outcome, cleanupActions };
}
