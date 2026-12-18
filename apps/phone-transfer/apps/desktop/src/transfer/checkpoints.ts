import { joinPath, mkdirAll, pathExists, readTextFile, writeTextFile } from "../native/fs";

export type CheckpointStore = {
  makeCheckpointKey: (parts: string[]) => string;
  loadCheckpoint: (key: string) => Promise<Set<string>>;
  saveCheckpoint: (key: string, completed: Set<string>) => Promise<void>;
};

export function createCheckpointStore(rootDir = "/tmp/phone-transfer-checkpoints"): CheckpointStore {
  const checkpointPath = (key: string) => joinPath(rootDir, `${key.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`);
  const makeCheckpointKey = (parts: string[]) => parts.join("__");

  const loadCheckpoint = async (key: string): Promise<Set<string>> => {
    const path = checkpointPath(key);
    const exists = await pathExists(path);
    if (!exists) return new Set<string>();
    try {
      const text = await readTextFile(path);
      const parsed = JSON.parse(text) as { completed?: string[] };
      return new Set((parsed.completed ?? []).filter((v): v is string => typeof v === "string" && v.length > 0));
    } catch {
      return new Set<string>();
    }
  };

  const saveCheckpoint = async (key: string, completed: Set<string>) => {
    await mkdirAll(rootDir);
    const path = checkpointPath(key);
    await writeTextFile(
      path,
      JSON.stringify(
        {
          schemaVersion: 1,
          updatedAt: Date.now(),
          completed: [...completed].sort()
        },
        null,
        2
      )
    );
  };

  return { makeCheckpointKey, loadCheckpoint, saveCheckpoint };
}
