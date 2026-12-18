import type { ModuleResult, TransferModuleKey, TransferLog } from "../model/types";
import { fileSha256, mkdirAll, pathExists } from "../native/fs";
import { adbPull, adbPush, adbShell } from "../native/adb";
import type { TransferModuleProgressPatch, TransferTickPayload } from "./engineTypes";
import type { CheckpointStore } from "./checkpoints";
export type { CheckpointStore } from "./checkpoints";

export const joinPathMany = (base: string, ...parts: string[]) => parts.reduce((acc, p) => (acc.endsWith("/") ? `${acc}${p}` : `${acc}/${p}`), base);

export const basename = (p: string) => {
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(i + 1) : p;
};

const dirname = (p: string) => {
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(0, i) : "";
};

const mediaRootCandidates = (root: string) => {
  const roots = [root];
  if (root.startsWith("/sdcard/")) {
    const suffix = root.slice("/sdcard/".length);
    roots.push(`/storage/emulated/0/${suffix}`);
    roots.push(`/storage/self/primary/${suffix}`);
  }
  return [...new Set(roots)];
};

const parseDigest = (text: string): string | null => {
  const token = text
    .trim()
    .split(/\s+/)
    .find((t) => /^[a-fA-F0-9]{64}$/.test(t));
  return token ? token.toLowerCase() : null;
};

export const remoteSha256 = async (serialOrId: string, remotePath: string): Promise<string> => {
  const tryRead = async (args: string[]) => {
    const out = await adbShell(serialOrId, args, 45);
    return parseDigest(out);
  };

  const direct = await tryRead(["sha256sum", remotePath]).catch(() => null);
  if (direct) return direct;
  const toybox = await tryRead(["toybox", "sha256sum", remotePath]).catch(() => null);
  if (toybox) return toybox;
  throw new Error(`Could not compute sha256 on device for ${remotePath}`);
};

export async function listRemoteFiles(params: {
  roots: string[];
  exts: Set<string>;
  moduleKey: ModuleResult["key"];
  label: string;
  scanOverall: number;
  sourceId: string;
  appendLog: (log: TransferLog) => void;
  setModuleProgress: (key: TransferModuleKey, patch: TransferModuleProgressPatch) => void;
  tick: (payload: TransferTickPayload) => void;
  abortIfNeeded: () => void;
}): Promise<string[]> {
  const { roots, exts, moduleKey, label, scanOverall, sourceId, appendLog, setModuleProgress, tick, abortIfNeeded } = params;
  const all: string[] = [];
  for (const root of roots) {
    abortIfNeeded();
    setModuleProgress(moduleKey, { status: "running", current: `Scanning ${root}...`, note: null });
    tick({ overall: scanOverall, phaseLabel: label, phaseProgress: 0.2 });

    const candidates = mediaRootCandidates(root);
    for (const candidate of candidates) {
      const out = await adbShell(sourceId, ["find", "-L", candidate, "-type", "f"], 120).catch(() => "");
      const lines = out
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.startsWith("/") && l.length > 1);
      for (const p of lines) {
        const lower = p.toLowerCase();
        const dot = lower.lastIndexOf(".");
        const ext = dot >= 0 ? lower.slice(dot + 1) : "";
        if (!exts.has(ext)) continue;
        if (lower.includes("/android/data/")) continue;
        if (lower.includes("/.thumbnails/")) continue;
        all.push(p);
      }
    }
  }

  const seen = new Set<string>();
  const uniq: string[] = [];
  for (const p of all) {
    if (seen.has(p)) continue;
    seen.add(p);
    uniq.push(p);
  }
  appendLog({ ts: Date.now(), level: "info", message: `${label}: Found ${uniq.length.toLocaleString()} files on source.` });
  return uniq;
}

export async function pullFiles(params: {
  files: string[];
  localBase: string;
  moduleKey: ModuleResult["key"];
  label: string;
  overallFrom: number;
  overallTo: number;
  checkpointKey: string;
  sourceId: string;
  verify: boolean;
  appendLog: (log: TransferLog) => void;
  setModuleProgress: (key: TransferModuleKey, patch: TransferModuleProgressPatch) => void;
  tick: (payload: TransferTickPayload) => void;
  abortIfNeeded: () => void;
  checkpoints: CheckpointStore;
}): Promise<{ copied: number; failed: number }> {
  const {
    files,
    localBase,
    moduleKey,
    label,
    overallFrom,
    overallTo,
    checkpointKey,
    sourceId,
    verify,
    appendLog,
    setModuleProgress,
    tick,
    abortIfNeeded,
    checkpoints
  } = params;

  await mkdirAll(localBase);
  setModuleProgress(moduleKey, { total: files.length, done: 0, current: null, note: files.length ? "Copying files..." : "No files found." });
  if (files.length === 0) return { copied: 0, failed: 0 };

  const completed = await checkpoints.loadCheckpoint(checkpointKey);
  if (completed.size > 0) {
    appendLog({
      ts: Date.now(),
      level: "info",
      message: `${label}: Resuming from checkpoint (${completed.size.toLocaleString()} files previously completed).`
    });
    setModuleProgress(moduleKey, {
      note: `Resuming from checkpoint (${completed.size.toLocaleString()} done previously)`
    });
  }

  let copied = 0;
  let failed = 0;
  let resumed = 0;
  for (let i = 0; i < files.length; i += 1) {
    abortIfNeeded();
    const remote = files[i]!;
    const rel = remote.startsWith("/sdcard/") ? remote.slice("/sdcard/".length) : remote.replace(/^\//, "");
    const local = joinPathMany(localBase, rel);
    setModuleProgress(moduleKey, { done: i, current: basename(remote) });

    const frac = (i + 1) / files.length;
    tick({
      overall: overallFrom + (overallTo - overallFrom) * frac,
      phaseLabel: label,
      phaseProgress: Math.max(0.05, Math.min(0.95, frac))
    });

    try {
      if (completed.has(rel) && (await pathExists(local))) {
        copied += 1;
        resumed += 1;
        setModuleProgress(moduleKey, { done: i + 1 });
        continue;
      }

      await adbPull(sourceId, remote, local, 8 * 60 * 60);
      if (verify) {
        const [localHash, sourceHash] = await Promise.all([fileSha256(local), remoteSha256(sourceId, remote)]);
        if (localHash !== sourceHash) {
          throw new Error(`Verification mismatch for ${remote}`);
        }
      }
      completed.add(rel);
      await checkpoints.saveCheckpoint(checkpointKey, completed);
      copied += 1;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      appendLog({ ts: Date.now(), level: "warn", message: `${label}: Skipped ${remote} - ${msg}` });
      failed += 1;
    }
    setModuleProgress(moduleKey, { done: i + 1 });
  }

  const resumeNote = resumed > 0 ? ` (${resumed.toLocaleString()} resumed)` : "";
  setModuleProgress(moduleKey, { current: null, note: `Copied ${copied.toLocaleString()} files${resumeNote}.` });
  return { copied, failed };
}

export async function pushFiles(params: {
  localBase: string;
  remoteBase: string;
  filesRel: string[];
  moduleKey: ModuleResult["key"];
  label: string;
  overallFrom: number;
  overallTo: number;
  checkpointKey: string;
  targetId: string;
  appendLog: (log: TransferLog) => void;
  setModuleProgress: (key: TransferModuleKey, patch: TransferModuleProgressPatch) => void;
  tick: (payload: TransferTickPayload) => void;
  abortIfNeeded: () => void;
  checkpoints: CheckpointStore;
}): Promise<{ pushed: number; failed: number }> {
  const {
    localBase,
    remoteBase,
    filesRel,
    moduleKey,
    label,
    overallFrom,
    overallTo,
    checkpointKey,
    targetId,
    appendLog,
    setModuleProgress,
    tick,
    abortIfNeeded,
    checkpoints
  } = params;

  const created = new Set<string>();
  setModuleProgress(moduleKey, { current: "Preparing target folders...", note: remoteBase });
  await adbShell(targetId, ["mkdir", "-p", remoteBase], 10);
  created.add(remoteBase);

  const completed = await checkpoints.loadCheckpoint(checkpointKey);
  if (completed.size > 0) {
    appendLog({
      ts: Date.now(),
      level: "info",
      message: `${label}: Resuming target push from checkpoint (${completed.size.toLocaleString()} files previously pushed).`
    });
    setModuleProgress(moduleKey, {
      note: `Resuming from checkpoint (${completed.size.toLocaleString()} pushed previously)`
    });
  }

  let pushed = 0;
  let failed = 0;
  let resumed = 0;
  for (let i = 0; i < filesRel.length; i += 1) {
    abortIfNeeded();
    const rel = filesRel[i]!;
    const local = joinPathMany(localBase, rel);
    const remote = joinPathMany(remoteBase, rel);
    const rdir = dirname(remote);
    if (rdir && !created.has(rdir)) {
      await adbShell(targetId, ["mkdir", "-p", rdir], 10);
      created.add(rdir);
    }

    setModuleProgress(moduleKey, { current: basename(rel), done: i, total: filesRel.length, note: "Pushing files..." });
    const frac = (i + 1) / filesRel.length;
    tick({
      overall: overallFrom + (overallTo - overallFrom) * frac,
      phaseLabel: label,
      phaseProgress: Math.max(0.05, Math.min(0.95, frac))
    });

    try {
      if (completed.has(rel)) {
        pushed += 1;
        resumed += 1;
        setModuleProgress(moduleKey, { done: i + 1 });
        continue;
      }
      await adbPush(targetId, local, remote, 8 * 60 * 60);
      completed.add(rel);
      await checkpoints.saveCheckpoint(checkpointKey, completed);
      pushed += 1;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      appendLog({ ts: Date.now(), level: "warn", message: `${label}: Skipped push ${rel} - ${msg}` });
      failed += 1;
    }
    setModuleProgress(moduleKey, { done: i + 1 });
  }

  const resumeNote = resumed > 0 ? ` (${resumed.toLocaleString()} resumed)` : "";
  setModuleProgress(moduleKey, { current: null, note: `Pushed ${pushed.toLocaleString()} files${resumeNote} to ${remoteBase}` });
  return { pushed, failed };
}
