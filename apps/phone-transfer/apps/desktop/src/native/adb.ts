import type { DeviceInfo } from "../model/types";

export type AdbDevice = {
  serial: string;
  state: string;
  model?: string | null;
  android_version?: string | null;
  android_sdk_int?: number | null;
};

export type AdbScanResult = {
  devices: AdbDevice[];
  error?: string | null;
  adb_path?: string | null;
  raw_devices_output?: string | null;
};

export function getTauriInvoke(): ((cmd: string, args?: unknown) => Promise<unknown>) | null {
  const w = window as unknown as {
    __TAURI__?: { core?: { invoke?: unknown }; invoke?: unknown };
    __TAURI_INTERNALS__?: { invoke?: unknown };
  };

  const candidates = [w.__TAURI__?.core?.invoke, w.__TAURI__?.invoke, w.__TAURI_INTERNALS__?.invoke];
  for (const c of candidates) {
    if (typeof c === "function") return c as (cmd: string, args?: unknown) => Promise<unknown>;
  }
  return null;
}

export async function tauriInvoke<T>(cmd: string, args?: unknown): Promise<T> {
  const invoke = getTauriInvoke();
  if (!invoke) throw new Error("This feature is available in the desktop app (Tauri) only.");
  return (await invoke(cmd, args)) as T;
}

export async function adbScan(): Promise<AdbScanResult> {
  try {
    return await tauriInvoke<AdbScanResult>("adb_scan");
  } catch (e: unknown) {
    return { devices: [], error: e instanceof Error ? e.message : String(e) };
  }
}

export async function adbShell(serialOrId: string, args: string[], timeoutSecs = 10): Promise<string> {
  return await tauriInvoke<string>("adb_shell", { serial: serialOrId, timeoutSecs, args });
}

export async function adbPull(serialOrId: string, remote: string, local: string, timeoutSecs = 60 * 60): Promise<string> {
  return await tauriInvoke<string>("adb_pull", { serial: serialOrId, remote, local, timeoutSecs });
}

export async function adbPush(serialOrId: string, local: string, remote: string, timeoutSecs = 60 * 60): Promise<string> {
  return await tauriInvoke<string>("adb_push", { serial: serialOrId, local, remote, timeoutSecs });
}

export function adbDeviceId(serial: string) {
  return `adb:${serial}`;
}

export function adbDeviceToDeviceInfo(d: AdbDevice): DeviceInfo {
  const name = (d.model ?? "").trim() || "Android phone";
  const androidVersion = (d.android_version ?? "").trim() || "—";
  return {
    id: adbDeviceId(d.serial),
    name,
    model: d.serial,
    androidVersion,
    storageTotalGb: 0
  };
}
