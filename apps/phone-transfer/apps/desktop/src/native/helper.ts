import { tauriInvoke } from "./adb";

export const HELPER_PACKAGE = "com.example.phonetransferhelper";
export const HELPER_MAIN_ACTIVITY = `${HELPER_PACKAGE}/.MainActivity`;
export const HELPER_SERVICE = `${HELPER_PACKAGE}/.HelperService`;
export const HELPER_REMOTE_PORT = 27183;
export const SOURCE_HELPER_LOCAL_PORT = 27183;
export const TARGET_HELPER_LOCAL_PORT = 27184;

export async function adbGrantHelperPermissions(serialOrId: string): Promise<
  Array<{
    permission: string;
    ok: boolean;
    error?: string | null;
  }>
> {
  const permissions = [
    "android.permission.READ_CONTACTS",
    "android.permission.WRITE_CONTACTS",
    "android.permission.READ_SMS",
    // Android 13+ media permissions (will fail harmlessly on older devices).
    "android.permission.READ_MEDIA_IMAGES",
    "android.permission.READ_MEDIA_VIDEO",
    "android.permission.READ_MEDIA_AUDIO",
    // Pre-Android 13 (will fail harmlessly on newer devices).
    "android.permission.READ_EXTERNAL_STORAGE"
  ];

  return await tauriInvoke("adb_pm_grant_permissions", { serial: serialOrId, package: HELPER_PACKAGE, permissions });
}

export async function helperInstall(serialOrId: string): Promise<void> {
  await tauriInvoke("helper_install", { serial: serialOrId });
}

export async function adbLaunchHelper(serialOrId: string): Promise<void> {
  await tauriInvoke("adb_start_activity", { serial: serialOrId, component: HELPER_MAIN_ACTIVITY });
}

export async function adbStartHelperService(serialOrId: string): Promise<void> {
  await tauriInvoke("adb_start_foreground_service", { serial: serialOrId, component: HELPER_SERVICE });
}

export async function adbForwardHelperPort(serialOrId: string, localPort: number): Promise<void> {
  // Tauri invoke uses camelCase for Rust command args.
  await tauriInvoke("adb_forward", { serial: serialOrId, localPort, remotePort: HELPER_REMOTE_PORT });
}

export async function adbForwardList(serialOrId: string): Promise<string> {
  return await tauriInvoke("adb_forward_list", { serial: serialOrId });
}

export async function adbLogcat(serialOrId: string, filter: string, lines = 200): Promise<string> {
  return await tauriInvoke("adb_logcat", { serial: serialOrId, filter, lines });
}

export async function adbRunAsCat(serialOrId: string, relPath: string): Promise<string> {
  return await tauriInvoke("adb_exec_out_run_as_cat", { serial: serialOrId, package: HELPER_PACKAGE, relPath });
}

export async function helperGetPermissions(localPort: number): Promise<{
  ok: boolean;
  status?: number | null;
  bodyText?: string;
  sdkInt?: number;
  wizard?: { contacts?: boolean; photos_media?: boolean; sms?: boolean };
}> {
  const r = (await tauriInvoke("http_request_localhost", { port: localPort, method: "GET", path: "/v1/permissions", body: null })) as {
    ok: boolean;
    status?: number | null;
    body?: string | null;
    error?: string | null;
  };

  const bodyText = r.body ?? "";
  if (!r.ok) return { ok: false, status: r.status ?? null, bodyText: r.error ?? bodyText };

  const json = JSON.parse(bodyText) as {
    ok?: boolean;
    sdkInt?: number;
    wizard?: { contacts?: boolean; photos_media?: boolean; sms?: boolean };
  };
  return { ok: json.ok !== false, status: r.status ?? 200, bodyText, sdkInt: json.sdkInt, wizard: json.wizard };
}

export async function helperGetCounts(localPort: number): Promise<{
  ok: boolean;
  status?: number | null;
  bodyText?: string;
  counts?: { contacts?: number | null; photos?: number | null; videos?: number | null; music?: number | null; sms?: number | null };
}> {
  const r = (await tauriInvoke("http_request_localhost", { port: localPort, method: "GET", path: "/v1/counts", body: null })) as {
    ok: boolean;
    status?: number | null;
    body?: string | null;
    error?: string | null;
  };

  const bodyText = r.body ?? "";
  if (!r.ok) return { ok: false, status: r.status ?? null, bodyText: r.error ?? bodyText };
  const json = JSON.parse(bodyText) as { ok?: boolean; counts?: Record<string, number | null> };
  const counts = (json.counts ?? {}) as {
    contacts?: number | null;
    photos?: number | null;
    videos?: number | null;
    music?: number | null;
    sms?: number | null;
  };
  return { ok: json.ok !== false, status: r.status ?? 200, bodyText, counts };
}

export async function helperExportContacts(localPort: number): Promise<{ ok: boolean; count?: number; runAsPath?: string; error?: string }> {
  const r = (await tauriInvoke("http_request_localhost", { port: localPort, method: "POST", path: "/v1/export/contacts", body: null })) as {
    ok: boolean;
    status?: number | null;
    body?: string | null;
    error?: string | null;
  };

  const text = r.body ?? "";
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // ignore
  }
  const obj = (json ?? {}) as { ok?: boolean; count?: number; runAsPath?: string; error?: string };
  if (!r.ok) return { ok: false, error: obj.error ?? r.error ?? text };
  return { ok: obj.ok !== false, count: obj.count, runAsPath: obj.runAsPath };
}

export async function helperExportSms(localPort: number): Promise<{ ok: boolean; count?: number; runAsPath?: string; error?: string }> {
  const r = (await tauriInvoke("http_request_localhost", { port: localPort, method: "POST", path: "/v1/export/sms", body: null })) as {
    ok: boolean;
    status?: number | null;
    body?: string | null;
    error?: string | null;
  };

  const text = r.body ?? "";
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // ignore
  }
  const obj = (json ?? {}) as { ok?: boolean; count?: number; runAsPath?: string; error?: string };
  if (!r.ok) return { ok: false, error: obj.error ?? r.error ?? text };
  return { ok: obj.ok !== false, count: obj.count, runAsPath: obj.runAsPath };
}

export async function helperImportContacts(localPort: number, jsonText: string): Promise<{ ok: boolean; inserted?: number; skipped?: number; error?: string }> {
  const r = (await tauriInvoke("http_request_localhost", { port: localPort, method: "POST", path: "/v1/import/contacts", body: jsonText })) as {
    ok: boolean;
    status?: number | null;
    body?: string | null;
    error?: string | null;
  };

  const text = r.body ?? "";
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // ignore
  }
  const obj = (json ?? {}) as { ok?: boolean; inserted?: number; skipped?: number; error?: string };
  if (!r.ok) return { ok: false, error: obj.error ?? r.error ?? text };
  return { ok: obj.ok !== false, inserted: obj.inserted, skipped: obj.skipped };
}

export async function helperHealthCheck(localPort: number): Promise<{
  ok: boolean;
  status: number | null;
  version?: string;
  bodyText?: string;
}> {
  // Prefer probing via the Tauri backend (more reliable than WebView fetch on some setups).
  try {
    const r = (await tauriInvoke("http_probe_localhost", { port: localPort, path: "/v1/health" })) as {
      ok: boolean;
      status_line?: string | null;
      body?: string | null;
      error?: string | null;
    };

    if (!r.ok) {
      return { ok: false, status: null, bodyText: r.error ?? r.status_line ?? "Probe failed." };
    }

    const bodyText = r.body ?? "";
    try {
      const json = JSON.parse(bodyText) as { ok?: boolean; version?: string };
      return { ok: json.ok !== false, status: 200, version: json.version, bodyText };
    } catch {
      return { ok: true, status: 200, bodyText };
    }
  } catch {
    // Fall back to WebView fetch.
  }

  try {
    const res = await fetch(`http://127.0.0.1:${localPort}/v1/health`, { method: "GET" });
    const bodyText = await res.text().catch(() => "");
    let version: string | undefined;
    try {
      const json = JSON.parse(bodyText) as { ok?: boolean; version?: string };
      version = json.version;
      const ok = res.ok && json.ok !== false;
      return { ok, status: res.status, version, bodyText };
    } catch {
      return { ok: res.ok, status: res.status, bodyText };
    }
  } catch (e: unknown) {
    return { ok: false, status: null, bodyText: e instanceof Error ? e.message : String(e) };
  }
}
