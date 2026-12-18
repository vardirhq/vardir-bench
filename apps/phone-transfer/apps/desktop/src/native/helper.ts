import {
  decodeBatteryDiagnostic,
  decodeChargingDiagnostic,
  decodeHelperCounts,
  decodeHelperExport,
  decodeHelperHealth,
  decodeHelperImport,
  decodeHelperPermissions,
  type BatteryDiagnosticStatus,
  type ChargingDiagnosticStatus,
  type HelperCountsStatus,
  type HelperExportStatus,
  type HelperHealthStatus,
  type HelperHttpResult,
  type HelperImportStatus,
  type HelperPermissionsStatus
} from "../helper/contracts";
import { tauriInvoke } from "./adb";

export const HELPER_PACKAGE = "dev.madsens.phonetransfer.helper";
export const HELPER_MAIN_ACTIVITY = `${HELPER_PACKAGE}/.MainActivity`;
export const HELPER_SERVICE = `${HELPER_PACKAGE}/.HelperService`;
export const HELPER_REMOTE_PORT = 27183;
export const SOURCE_HELPER_LOCAL_PORT = 27183;
export const TARGET_HELPER_LOCAL_PORT = 27184;

async function helperRequest(localPort: number, method: "GET" | "POST", path: string, body: string | null): Promise<HelperHttpResult> {
  return (await tauriInvoke("http_request_localhost", { port: localPort, method, path, body })) as HelperHttpResult;
}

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
    "android.permission.READ_MEDIA_IMAGES",
    "android.permission.READ_MEDIA_VIDEO",
    "android.permission.READ_MEDIA_AUDIO",
    "android.permission.READ_EXTERNAL_STORAGE"
  ];

  return await tauriInvoke("adb_pm_grant_permissions", { serial: serialOrId, package: HELPER_PACKAGE, permissions });
}

export async function helperInstall(serialOrId: string): Promise<void> {
  await tauriInvoke("helper_install", { serial: serialOrId });
}

export async function helperUninstall(serialOrId: string): Promise<void> {
  try {
    await tauriInvoke("adb_shell", { serial: serialOrId, timeoutSecs: 30, args: ["pm", "uninstall", HELPER_PACKAGE] });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.toLowerCase().includes("not installed")) return;
    throw e;
  }
}

export async function helperReinstall(serialOrId: string): Promise<void> {
  await helperUninstall(serialOrId);
  await helperInstall(serialOrId);
}

export async function adbLaunchHelper(serialOrId: string): Promise<void> {
  await tauriInvoke("adb_start_activity", { serial: serialOrId, component: HELPER_MAIN_ACTIVITY });
}

export async function adbStartHelperService(serialOrId: string): Promise<void> {
  await tauriInvoke("adb_start_foreground_service", { serial: serialOrId, component: HELPER_SERVICE });
}

export async function adbForwardHelperPort(serialOrId: string, localPort: number): Promise<void> {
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

export async function helperGetPermissions(localPort: number): Promise<HelperPermissionsStatus> {
  return decodeHelperPermissions(await helperRequest(localPort, "GET", "/v1/permissions", null));
}

export async function helperGetCounts(localPort: number): Promise<HelperCountsStatus> {
  return decodeHelperCounts(await helperRequest(localPort, "GET", "/v1/counts", null));
}

export async function helperExportContacts(localPort: number): Promise<HelperExportStatus> {
  return decodeHelperExport(await helperRequest(localPort, "POST", "/v1/export/contacts", null), "Contacts export");
}

export async function helperExportSms(localPort: number): Promise<HelperExportStatus> {
  return decodeHelperExport(await helperRequest(localPort, "POST", "/v1/export/sms", null), "SMS export");
}

export async function helperImportContacts(localPort: number, jsonText: string): Promise<HelperImportStatus> {
  return decodeHelperImport(await helperRequest(localPort, "POST", "/v1/import/contacts", jsonText), "Contacts import");
}

export async function helperImportSms(localPort: number, jsonText: string): Promise<HelperImportStatus> {
  return decodeHelperImport(await helperRequest(localPort, "POST", "/v1/import/sms", jsonText), "SMS import");
}

export async function helperHealthCheck(localPort: number): Promise<HelperHealthStatus> {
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

    return decodeHelperHealth({ ok: true, status: 200, body: r.body ?? "", error: null });
  } catch {
    // Fall back to WebView fetch.
  }

  try {
    const res = await fetch(`http://127.0.0.1:${localPort}/v1/health`, { method: "GET" });
    const bodyText = await res.text().catch(() => "");
    return decodeHelperHealth({ ok: res.ok, status: res.status, body: bodyText, error: null });
  } catch (e: unknown) {
    return { ok: false, status: null, bodyText: e instanceof Error ? e.message : String(e) };
  }
}

export async function helperSessionPing(localPort: number): Promise<void> {
  const r = await helperRequest(localPort, "POST", "/v1/session/ping", null);
  if (!r.ok) throw new Error(r.error ?? r.body ?? `Session ping failed (status ${r.status ?? "?"}).`);
}

export async function helperGetBatteryDiagnostic(localPort: number): Promise<BatteryDiagnosticStatus> {
  return decodeBatteryDiagnostic(await helperRequest(localPort, "GET", "/v1/diagnostics/battery", null), "Battery diagnostic request");
}

export async function helperStartBatteryDiagnostic(localPort: number, targetDropPct = 5): Promise<BatteryDiagnosticStatus> {
  return decodeBatteryDiagnostic(
    await helperRequest(localPort, "POST", "/v1/diagnostics/battery/start", JSON.stringify({ targetDropPct })),
    "Battery diagnostic start"
  );
}

export async function helperResetBatteryDiagnostic(localPort: number): Promise<BatteryDiagnosticStatus> {
  return decodeBatteryDiagnostic(await helperRequest(localPort, "POST", "/v1/diagnostics/battery/reset", null), "Battery diagnostic reset");
}

export async function helperGetChargingDiagnostic(localPort: number): Promise<ChargingDiagnosticStatus> {
  return decodeChargingDiagnostic(await helperRequest(localPort, "GET", "/v1/diagnostics/charging", null), "Charging diagnostic request");
}

export async function helperStartChargingDiagnostic(localPort: number, holdSeconds = 60): Promise<ChargingDiagnosticStatus> {
  return decodeChargingDiagnostic(
    await helperRequest(localPort, "POST", "/v1/diagnostics/charging/start", JSON.stringify({ holdSeconds })),
    "Charging diagnostic start"
  );
}

export async function helperResetChargingDiagnostic(localPort: number): Promise<ChargingDiagnosticStatus> {
  return decodeChargingDiagnostic(await helperRequest(localPort, "POST", "/v1/diagnostics/charging/reset", null), "Charging diagnostic reset");
}

export type { BatteryDiagnosticStatus, ChargingDiagnosticStatus } from "../helper/contracts";
