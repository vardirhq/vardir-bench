import { tauriInvoke } from "./adb";

export const HELPER_PACKAGE = "dev.madsens.phonetransfer.helper";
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

export async function helperUninstall(serialOrId: string): Promise<void> {
  try {
    // Use shell uninstall to keep this in the existing ADB command surface.
    await tauriInvoke("adb_shell", { serial: serialOrId, timeoutSecs: 30, args: ["pm", "uninstall", HELPER_PACKAGE] });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    // Treat "not installed" as success for idempotent UX.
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

export async function helperImportSms(localPort: number, jsonText: string): Promise<{ ok: boolean; inserted?: number; skipped?: number; error?: string }> {
  const r = (await tauriInvoke("http_request_localhost", { port: localPort, method: "POST", path: "/v1/import/sms", body: jsonText })) as {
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

export async function helperSessionPing(localPort: number): Promise<void> {
  const r = (await tauriInvoke("http_request_localhost", { port: localPort, method: "POST", path: "/v1/session/ping", body: null })) as {
    ok: boolean;
    status?: number | null;
    body?: string | null;
    error?: string | null;
  };
  if (!r.ok) throw new Error(r.error ?? r.body ?? `Session ping failed (status ${r.status ?? "?"}).`);
}

export type BatteryDiagnosticStatus = {
  ok: boolean;
  active?: boolean;
  phase?: string;
  usbConnected?: boolean;
  targetDropPct?: number;
  startBatteryPct?: number | null;
  currentBatteryPct?: number | null;
  endBatteryPct?: number | null;
  dropPct?: number;
  disconnectedObserved?: boolean;
  startedAtMs?: number | null;
  completedAtMs?: number | null;
  startChargeCounterUah?: number | null;
  currentChargeCounterUah?: number | null;
  endChargeCounterUah?: number | null;
  deltaChargeUah?: number | null;
  designCapacityMah?: number | null;
  estimatedFullChargeMah?: number | null;
  estimatedHealthPct?: number | null;
  healthConfidence?: string | null;
  vendorDesignCapacityMah?: number | null;
  vendorFullChargeMah?: number | null;
  vendorHealthPct?: number | null;
  cycleCount?: number | null;
  vendorHealthText?: string | null;
  healthMethod?: string | null;
  instruction?: string;
  error?: string;
};

export type ChargingDiagnosticStatus = {
  ok: boolean;
  active?: boolean;
  phase?: string;
  holdSeconds?: number;
  remainingSeconds?: number;
  powerSource?: string;
  startedAtMs?: number | null;
  wallConnectedAtMs?: number | null;
  wallCompletedAtMs?: number | null;
  completedAtMs?: number | null;
  pcCurrentMa?: number | null;
  wallCurrentMa?: number | null;
  deltaMa?: number | null;
  improvementPct?: number | null;
  verdict?: string | null;
  wallSampleCount?: number | null;
  wallCurrentAvgMa?: number | null;
  wallCurrentMinMa?: number | null;
  wallCurrentMaxMa?: number | null;
  wallCurrentStdDevMa?: number | null;
  wallDropEvents?: number | null;
  stabilityScore?: string | null;
  tempStartC?: number | null;
  tempEndC?: number | null;
  tempDeltaC?: number | null;
  thermalStatus?: string | null;
  thermalThrottleLikely?: boolean | null;
  estimatedGainPctPer10Min?: number | null;
  instruction?: string;
  error?: string;
};

export async function helperGetBatteryDiagnostic(localPort: number): Promise<BatteryDiagnosticStatus> {
  const r = (await tauriInvoke("http_request_localhost", { port: localPort, method: "GET", path: "/v1/diagnostics/battery", body: null })) as {
    ok: boolean;
    status?: number | null;
    body?: string | null;
    error?: string | null;
  };
  const text = r.body ?? "";
  let json: any = {};
  try {
    json = JSON.parse(text);
  } catch {
    // ignore
  }
  if (!r.ok) {
    const fallback = `Battery diagnostic request failed (status ${r.status ?? "?"}).`;
    return { ok: false, error: json.error ?? r.error ?? (text.trim().length > 0 ? text : fallback) };
  }
  return {
    ok: json.ok !== false,
    active: json.active,
    phase: json.phase,
    usbConnected: json.usbConnected,
    targetDropPct: json.targetDropPct,
    startBatteryPct: json.startBatteryPct,
    currentBatteryPct: json.currentBatteryPct,
    endBatteryPct: json.endBatteryPct,
    dropPct: json.dropPct,
    disconnectedObserved: json.disconnectedObserved,
    startedAtMs: json.startedAtMs,
    completedAtMs: json.completedAtMs,
    startChargeCounterUah: json.startChargeCounterUah,
    currentChargeCounterUah: json.currentChargeCounterUah,
    endChargeCounterUah: json.endChargeCounterUah,
    deltaChargeUah: json.deltaChargeUah,
    designCapacityMah: json.designCapacityMah,
    estimatedFullChargeMah: json.estimatedFullChargeMah,
    estimatedHealthPct: json.estimatedHealthPct,
    healthConfidence: json.healthConfidence,
    vendorDesignCapacityMah: json.vendorDesignCapacityMah,
    vendorFullChargeMah: json.vendorFullChargeMah,
    vendorHealthPct: json.vendorHealthPct,
    cycleCount: json.cycleCount,
    vendorHealthText: json.vendorHealthText,
    healthMethod: json.healthMethod,
    instruction: json.instruction
  };
}

export async function helperStartBatteryDiagnostic(localPort: number, targetDropPct = 5): Promise<BatteryDiagnosticStatus> {
  const r = (await tauriInvoke("http_request_localhost", {
    port: localPort,
    method: "POST",
    path: "/v1/diagnostics/battery/start",
    body: JSON.stringify({ targetDropPct })
  })) as {
    ok: boolean;
    status?: number | null;
    body?: string | null;
    error?: string | null;
  };
  const text = r.body ?? "";
  let json: any = {};
  try {
    json = JSON.parse(text);
  } catch {
    // ignore
  }
  if (!r.ok) {
    const fallback = `Battery diagnostic start failed (status ${r.status ?? "?"}).`;
    return { ok: false, error: json.error ?? r.error ?? (text.trim().length > 0 ? text : fallback) };
  }
  return {
    ok: json.ok !== false,
    active: json.active,
    phase: json.phase,
    usbConnected: json.usbConnected,
    targetDropPct: json.targetDropPct,
    startBatteryPct: json.startBatteryPct,
    currentBatteryPct: json.currentBatteryPct,
    dropPct: json.dropPct,
    startChargeCounterUah: json.startChargeCounterUah,
    currentChargeCounterUah: json.currentChargeCounterUah,
    designCapacityMah: json.designCapacityMah,
    vendorDesignCapacityMah: json.vendorDesignCapacityMah,
    vendorFullChargeMah: json.vendorFullChargeMah,
    vendorHealthPct: json.vendorHealthPct,
    cycleCount: json.cycleCount,
    healthMethod: json.healthMethod,
    instruction: json.instruction
  };
}

export async function helperResetBatteryDiagnostic(localPort: number): Promise<BatteryDiagnosticStatus> {
  const r = (await tauriInvoke("http_request_localhost", { port: localPort, method: "POST", path: "/v1/diagnostics/battery/reset", body: null })) as {
    ok: boolean;
    status?: number | null;
    body?: string | null;
    error?: string | null;
  };
  const text = r.body ?? "";
  let json: any = {};
  try {
    json = JSON.parse(text);
  } catch {
    // ignore
  }
  if (!r.ok) {
    const fallback = `Battery diagnostic reset failed (status ${r.status ?? "?"}).`;
    return { ok: false, error: json.error ?? r.error ?? (text.trim().length > 0 ? text : fallback) };
  }
  return {
    ok: json.ok !== false,
    active: json.active,
    phase: json.phase,
    usbConnected: json.usbConnected,
    startChargeCounterUah: json.startChargeCounterUah,
    currentChargeCounterUah: json.currentChargeCounterUah,
    designCapacityMah: json.designCapacityMah,
    vendorDesignCapacityMah: json.vendorDesignCapacityMah,
    vendorFullChargeMah: json.vendorFullChargeMah,
    vendorHealthPct: json.vendorHealthPct,
    cycleCount: json.cycleCount,
    healthMethod: json.healthMethod,
    instruction: json.instruction
  };
}

export async function helperGetChargingDiagnostic(localPort: number): Promise<ChargingDiagnosticStatus> {
  const r = (await tauriInvoke("http_request_localhost", { port: localPort, method: "GET", path: "/v1/diagnostics/charging", body: null })) as {
    ok: boolean;
    status?: number | null;
    body?: string | null;
    error?: string | null;
  };
  const text = r.body ?? "";
  let json: any = {};
  try {
    json = JSON.parse(text);
  } catch {
    // ignore
  }
  if (!r.ok) {
    const fallback = `Charging diagnostic request failed (status ${r.status ?? "?"}).`;
    return { ok: false, error: json.error ?? r.error ?? (text.trim().length > 0 ? text : fallback) };
  }
  return {
    ok: json.ok !== false,
    active: json.active,
    phase: json.phase,
    holdSeconds: json.holdSeconds,
    remainingSeconds: json.remainingSeconds,
    powerSource: json.powerSource,
    startedAtMs: json.startedAtMs,
    wallConnectedAtMs: json.wallConnectedAtMs,
    wallCompletedAtMs: json.wallCompletedAtMs,
    completedAtMs: json.completedAtMs,
    pcCurrentMa: json.pcCurrentMa,
    wallCurrentMa: json.wallCurrentMa,
    deltaMa: json.deltaMa,
    improvementPct: json.improvementPct,
    verdict: json.verdict,
    wallSampleCount: json.wallSampleCount,
    wallCurrentAvgMa: json.wallCurrentAvgMa,
    wallCurrentMinMa: json.wallCurrentMinMa,
    wallCurrentMaxMa: json.wallCurrentMaxMa,
    wallCurrentStdDevMa: json.wallCurrentStdDevMa,
    wallDropEvents: json.wallDropEvents,
    stabilityScore: json.stabilityScore,
    tempStartC: json.tempStartC,
    tempEndC: json.tempEndC,
    tempDeltaC: json.tempDeltaC,
    thermalStatus: json.thermalStatus,
    thermalThrottleLikely: json.thermalThrottleLikely,
    estimatedGainPctPer10Min: json.estimatedGainPctPer10Min,
    instruction: json.instruction
  };
}

export async function helperStartChargingDiagnostic(localPort: number, holdSeconds = 60): Promise<ChargingDiagnosticStatus> {
  const r = (await tauriInvoke("http_request_localhost", {
    port: localPort,
    method: "POST",
    path: "/v1/diagnostics/charging/start",
    body: JSON.stringify({ holdSeconds })
  })) as {
    ok: boolean;
    status?: number | null;
    body?: string | null;
    error?: string | null;
  };
  const text = r.body ?? "";
  let json: any = {};
  try {
    json = JSON.parse(text);
  } catch {
    // ignore
  }
  if (!r.ok) {
    const fallback = `Charging diagnostic start failed (status ${r.status ?? "?"}).`;
    return { ok: false, error: json.error ?? r.error ?? (text.trim().length > 0 ? text : fallback) };
  }
  return {
    ok: json.ok !== false,
    active: json.active,
    phase: json.phase,
    holdSeconds: json.holdSeconds,
    remainingSeconds: json.remainingSeconds,
    powerSource: json.powerSource,
    startedAtMs: json.startedAtMs,
    wallConnectedAtMs: json.wallConnectedAtMs,
    wallCompletedAtMs: json.wallCompletedAtMs,
    completedAtMs: json.completedAtMs,
    pcCurrentMa: json.pcCurrentMa,
    wallCurrentMa: json.wallCurrentMa,
    deltaMa: json.deltaMa,
    improvementPct: json.improvementPct,
    verdict: json.verdict,
    wallSampleCount: json.wallSampleCount,
    wallCurrentAvgMa: json.wallCurrentAvgMa,
    wallCurrentMinMa: json.wallCurrentMinMa,
    wallCurrentMaxMa: json.wallCurrentMaxMa,
    wallCurrentStdDevMa: json.wallCurrentStdDevMa,
    wallDropEvents: json.wallDropEvents,
    stabilityScore: json.stabilityScore,
    tempStartC: json.tempStartC,
    tempEndC: json.tempEndC,
    tempDeltaC: json.tempDeltaC,
    thermalStatus: json.thermalStatus,
    thermalThrottleLikely: json.thermalThrottleLikely,
    estimatedGainPctPer10Min: json.estimatedGainPctPer10Min,
    instruction: json.instruction
  };
}

export async function helperResetChargingDiagnostic(localPort: number): Promise<ChargingDiagnosticStatus> {
  const r = (await tauriInvoke("http_request_localhost", { port: localPort, method: "POST", path: "/v1/diagnostics/charging/reset", body: null })) as {
    ok: boolean;
    status?: number | null;
    body?: string | null;
    error?: string | null;
  };
  const text = r.body ?? "";
  let json: any = {};
  try {
    json = JSON.parse(text);
  } catch {
    // ignore
  }
  if (!r.ok) {
    const fallback = `Charging diagnostic reset failed (status ${r.status ?? "?"}).`;
    return { ok: false, error: json.error ?? r.error ?? (text.trim().length > 0 ? text : fallback) };
  }
  return {
    ok: json.ok !== false,
    active: json.active,
    phase: json.phase,
    holdSeconds: json.holdSeconds,
    remainingSeconds: json.remainingSeconds,
    powerSource: json.powerSource,
    startedAtMs: json.startedAtMs,
    wallConnectedAtMs: json.wallConnectedAtMs,
    wallCompletedAtMs: json.wallCompletedAtMs,
    completedAtMs: json.completedAtMs,
    pcCurrentMa: json.pcCurrentMa,
    wallCurrentMa: json.wallCurrentMa,
    deltaMa: json.deltaMa,
    improvementPct: json.improvementPct,
    verdict: json.verdict,
    wallSampleCount: json.wallSampleCount,
    wallCurrentAvgMa: json.wallCurrentAvgMa,
    wallCurrentMinMa: json.wallCurrentMinMa,
    wallCurrentMaxMa: json.wallCurrentMaxMa,
    wallCurrentStdDevMa: json.wallCurrentStdDevMa,
    wallDropEvents: json.wallDropEvents,
    stabilityScore: json.stabilityScore,
    tempStartC: json.tempStartC,
    tempEndC: json.tempEndC,
    tempDeltaC: json.tempDeltaC,
    thermalStatus: json.thermalStatus,
    thermalThrottleLikely: json.thermalThrottleLikely,
    estimatedGainPctPer10Min: json.estimatedGainPctPer10Min,
    instruction: json.instruction
  };
}
