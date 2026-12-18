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

export async function readBytes(path: string): Promise<Uint8Array> {
  const b64 = await tauriInvoke<string>("fs_read_bytes_base64", { path });
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export async function writeBytes(path: string, content: Uint8Array): Promise<void> {
  let bin = "";
  for (let i = 0; i < content.length; i += 1) bin += String.fromCharCode(content[i]!);
  const b64 = btoa(bin);
  await tauriInvoke("fs_write_bytes_base64", { path, contentB64: b64 });
}

export async function removeFile(path: string): Promise<void> {
  await tauriInvoke("fs_remove_file", { path });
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

export async function listFilesRecursive(path: string): Promise<string[]> {
  return await tauriInvoke<string[]>("fs_list_files_recursive", { path });
}

export async function fileSha256(path: string): Promise<string> {
  return await tauriInvoke<string>("fs_sha256", { path });
}

export function joinPath(dir: string, file: string) {
  if (dir.endsWith("/")) return `${dir}${file}`;
  return `${dir}/${file}`;
}
