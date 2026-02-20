import { tauriInvoke } from "./adb";

export async function pickFolder(): Promise<string | null> {
  return await tauriInvoke<string | null>("dialog_pick_folder");
}

export async function readTextFile(path: string): Promise<string> {
  return await tauriInvoke<string>("fs_read_text", { path });
}

export async function writeTextFile(path: string, content: string): Promise<void> {
  await tauriInvoke("fs_write_text", { path, content });
}

export async function mkdirAll(path: string): Promise<void> {
  await tauriInvoke("fs_mkdir_all", { path });
}

export async function pathExists(path: string): Promise<boolean> {
  return await tauriInvoke<boolean>("fs_exists", { path });
}

export async function tempDir(): Promise<string> {
  return await tauriInvoke<string>("fs_temp_dir");
}

export function joinPath(dir: string, file: string) {
  if (dir.endsWith("/")) return `${dir}${file}`;
  return `${dir}/${file}`;
}
