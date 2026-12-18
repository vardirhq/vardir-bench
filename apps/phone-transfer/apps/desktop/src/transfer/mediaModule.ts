import type { ModuleResult, TransferModuleKey, TransferLog } from "../model/types";
import { fileSha256, joinPath, listFilesRecursive, pathExists } from "../native/fs";
import type { TransferModuleProgressPatch, TransferTickPayload } from "./engineTypes";
import { basename, CheckpointStore, joinPathMany, listRemoteFiles, pullFiles, pushFiles, remoteSha256 } from "./mediaOps";

type MediaModuleSpec = {
  key: "photos" | "videos" | "music";
  label: string;
};

type RunMediaModuleParams = {
  mod: MediaModuleSpec;
  sourceId: string;
  targetId: string;
  isDiskTarget: boolean;
  isFileSource: boolean;
  outDir: string | null;
  effectiveRestoreDir: string | null;
  stagingRoot: string;
  baseOverall: number;
  moduleChunk: number;
  verify: boolean;
  appendLog: (log: TransferLog) => void;
  setModuleProgress: (key: TransferModuleKey, patch: TransferModuleProgressPatch) => void;
  tick: (payload: TransferTickPayload) => void;
  recordModule: (key: ModuleResult["key"], label: string, status: ModuleResult["status"], details: string, counts?: ModuleResult["counts"]) => void;
  abortIfNeeded: () => void;
};


export async function runMediaModule(params: RunMediaModuleParams, checkpoints: CheckpointStore): Promise<void> {
  const {
    mod,
    sourceId,
    targetId,
    isDiskTarget,
    isFileSource,
    outDir,
    effectiveRestoreDir,
    stagingRoot,
    baseOverall,
    moduleChunk,
    verify,
    appendLog,
    setModuleProgress,
    tick,
    recordModule,
    abortIfNeeded
  } = params;

  const remotePaths =
    mod.key === "photos"
      ? ["/sdcard/DCIM", "/sdcard/Pictures"]
      : mod.key === "videos"
        ? ["/sdcard/DCIM", "/sdcard/Movies", "/sdcard/Pictures"]
        : ["/sdcard/Music"];

  const localBase = isDiskTarget ? joinPath(outDir!, mod.key) : isFileSource ? joinPath(effectiveRestoreDir!, mod.key) : joinPath(stagingRoot, mod.key);
  const remoteBaseParent =
    mod.key === "photos"
      ? "/sdcard/Pictures/PhoneTransfer"
      : mod.key === "videos"
        ? "/sdcard/Movies/PhoneTransfer"
        : "/sdcard/Music/PhoneTransfer";

  const exts =
    mod.key === "photos"
      ? new Set(["jpg", "jpeg", "png", "webp", "heic", "heif", "gif", "bmp", "dng"])
      : mod.key === "videos"
        ? new Set(["mp4", "m4v", "mov", "mkv", "webm", "3gp"])
        : new Set(["mp3", "m4a", "aac", "flac", "ogg", "wav", "opus"]);

  let mediaFound = 0;
  let mediaCopied = 0;
  let mediaFailed = 0;
  let sourceMediaFiles: string[] = [];

  if (sourceId.startsWith("adb:") && (targetId.startsWith("adb:") || isDiskTarget)) {
    tick({ overall: baseOverall + moduleChunk * 0.12, phaseLabel: mod.label, phaseProgress: 0.15, message: `Scanning ${mod.label.toLowerCase()} files...` });
    sourceMediaFiles = await listRemoteFiles({
      roots: remotePaths,
      exts,
      moduleKey: mod.key,
      label: mod.label,
      scanOverall: baseOverall + moduleChunk * 0.12,
      sourceId,
      appendLog,
      setModuleProgress,
      tick,
      abortIfNeeded
    });
    mediaFound = sourceMediaFiles.length;
    setModuleProgress(mod.key, { total: sourceMediaFiles.length, done: 0, current: null, note: `Found ${sourceMediaFiles.length.toLocaleString()} files` });
    const pullCheckpointKey = checkpoints.makeCheckpointKey([mod.key, "pull", sourceId, targetId, localBase]);
    const pulled = await pullFiles({
      files: sourceMediaFiles,
      localBase,
      moduleKey: mod.key,
      label: mod.label,
      overallFrom: baseOverall + moduleChunk * 0.18,
      overallTo: baseOverall + moduleChunk * 0.72,
      checkpointKey: pullCheckpointKey,
      sourceId,
      verify,
      appendLog,
      setModuleProgress,
      tick,
      abortIfNeeded,
      checkpoints
    });
    mediaCopied = pulled.copied;
    mediaFailed = pulled.failed;
    if (sourceMediaFiles.length > 0 && pulled.copied === 0) {
      throw new Error("No files could be copied from the source. Check USB connection and that ADB can access /sdcard.");
    }
  } else if (isFileSource) {
    const ok = await pathExists(localBase);
    if (!ok) throw new Error(`Missing backup folder: ${localBase}`);
  } else {
    throw new Error(`${mod.label} transfer requires an Android source or backup folder source.`);
  }

  abortIfNeeded();
  if (isDiskTarget) {
    if (sourceId.startsWith("adb:") && mediaFound === 0) {
      setModuleProgress(mod.key, { status: "skipped", current: null, note: "No files found on source." });
      recordModule(mod.key, mod.label, "skipped", "No files found on source.", { found: 0, transferred: 0, failed: 0, skipped: 0 });
    } else {
      setModuleProgress(mod.key, {
        status: "done",
        current: null,
        note: sourceId.startsWith("adb:") ? `Saved ${mediaCopied.toLocaleString()} files under ${localBase}` : `Saved under ${localBase}`
      });
      recordModule(
        mod.key,
        mod.label,
        "transferred",
        sourceId.startsWith("adb:") ? `Saved ${mediaCopied.toLocaleString()} files under ${localBase}.` : `Saved under ${localBase}.`,
        sourceId.startsWith("adb:") ? { found: mediaFound, transferred: mediaCopied, failed: mediaFailed } : undefined
      );
    }
  } else if (targetId.startsWith("adb:")) {
    tick({ overall: baseOverall + moduleChunk * 0.76, phaseLabel: mod.label, phaseProgress: 0.78, message: `Preparing ${mod.label.toLowerCase()} restore...` });
    tick({ overall: baseOverall + moduleChunk * 0.8, phaseLabel: mod.label, phaseProgress: 0.85, message: `Pushing ${mod.label.toLowerCase()} files...` });
    const rootName = basename(localBase);
    const remoteBase = joinPathMany(remoteBaseParent, rootName);
    const localFiles = sourceId.startsWith("adb:")
      ? sourceMediaFiles.map((remote) => (remote.startsWith("/sdcard/") ? remote.slice("/sdcard/".length) : remote.replace(/^\//, "")))
      : (await listFilesRecursive(localBase)).map((p) => (p.startsWith(`${localBase}/`) ? p.slice(localBase.length + 1) : basename(p)));
    const uniqueRel = [...new Set(localFiles)].filter((r) => r.length > 0);
    const pushCheckpointKey = checkpoints.makeCheckpointKey([mod.key, "push", sourceId, targetId, localBase, remoteBase]);
    const pushed = await pushFiles({
      localBase,
      remoteBase,
      filesRel: uniqueRel,
      moduleKey: mod.key,
      label: mod.label,
      overallFrom: baseOverall + moduleChunk * 0.8,
      overallTo: baseOverall + moduleChunk * 0.9,
      checkpointKey: pushCheckpointKey,
      targetId,
      appendLog,
      setModuleProgress,
      tick,
      abortIfNeeded,
      checkpoints
    });
    if (pushed.failed > 0 && pushed.pushed === 0) {
      throw new Error(`Failed to push ${mod.label.toLowerCase()} files to target.`);
    }

    if (verify) {
      tick({ overall: baseOverall + moduleChunk * 0.91, phaseLabel: mod.label, phaseProgress: 0.94, message: `Verifying ${mod.label.toLowerCase()} on target...` });
      for (const rel of uniqueRel) {
        const localFile = joinPathMany(localBase, rel);
        const targetFile = joinPathMany(remoteBase, rel);
        const [localHash, targetHash] = await Promise.all([fileSha256(localFile), remoteSha256(targetId, targetFile)]);
        if (localHash !== targetHash) {
          throw new Error(`Verification mismatch on target for ${targetFile}`);
        }
      }
      appendLog({ ts: Date.now(), level: "info", message: `${mod.label}: Verification passed (${uniqueRel.length.toLocaleString()} files).` });
    }

    recordModule(mod.key, mod.label, "transferred", `Pushed ${pushed.pushed.toLocaleString()} files to ${remoteBase}.`, {
      found: uniqueRel.length,
      transferred: pushed.pushed,
      failed: pushed.failed
    });
  } else {
    throw new Error(`${mod.label} target must be Android phone or backup folder.`);
  }
}
