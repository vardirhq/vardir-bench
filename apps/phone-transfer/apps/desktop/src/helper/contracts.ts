export const HELPER_API_SCHEMA_VERSION = 1;

export type HelperHttpResult = {
  ok: boolean;
  status?: number | null;
  body?: string | null;
  error?: string | null;
};

export type HelperHealthStatus = {
  ok: boolean;
  status: number | null;
  version?: string;
  schemaVersion?: number;
  bodyText?: string;
};

export type HelperPermissionsStatus = {
  ok: boolean;
  status?: number | null;
  bodyText?: string;
  sdkInt?: number;
  wizard?: { contacts?: boolean; photos_media?: boolean; sms?: boolean };
};

export type HelperCountsStatus = {
  ok: boolean;
  status?: number | null;
  bodyText?: string;
  counts?: { contacts?: number | null; photos?: number | null; videos?: number | null; music?: number | null; sms?: number | null };
};

export type HelperExportStatus = { ok: boolean; count?: number; runAsPath?: string; error?: string };
export type HelperImportStatus = { ok: boolean; inserted?: number; skipped?: number; error?: string };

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

function parseJsonObject(text: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // ignore
  }
  return {};
}

function pickError(http: HelperHttpResult, json: Record<string, unknown>, fallback: string) {
  const payloadError = typeof json.error === "string" ? json.error : null;
  const transportError = typeof http.error === "string" ? http.error : null;
  const bodyText = (http.body ?? "").trim();
  return payloadError ?? transportError ?? (bodyText.length > 0 ? bodyText : fallback);
}

export function decodeHelperHealth(http: HelperHttpResult): HelperHealthStatus {
  const bodyText = http.body ?? "";
  if (!http.ok) return { ok: false, status: null, bodyText: http.error ?? bodyText };
  const json = parseJsonObject(bodyText);
  return {
    ok: json.ok !== false,
    status: http.status ?? 200,
    version: typeof json.version === "string" ? json.version : undefined,
    schemaVersion: typeof json.schemaVersion === "number" ? json.schemaVersion : undefined,
    bodyText
  };
}

export function decodeHelperPermissions(http: HelperHttpResult): HelperPermissionsStatus {
  const bodyText = http.body ?? "";
  if (!http.ok) return { ok: false, status: http.status ?? null, bodyText: http.error ?? bodyText };
  const json = parseJsonObject(bodyText);
  const wizard = json.wizard;
  return {
    ok: json.ok !== false,
    status: http.status ?? 200,
    bodyText,
    sdkInt: typeof json.sdkInt === "number" ? json.sdkInt : undefined,
    wizard: wizard && typeof wizard === "object" ? (wizard as HelperPermissionsStatus["wizard"]) : undefined
  };
}

export function decodeHelperCounts(http: HelperHttpResult): HelperCountsStatus {
  const bodyText = http.body ?? "";
  if (!http.ok) return { ok: false, status: http.status ?? null, bodyText: http.error ?? bodyText };
  const json = parseJsonObject(bodyText);
  const counts = json.counts;
  return {
    ok: json.ok !== false,
    status: http.status ?? 200,
    bodyText,
    counts: counts && typeof counts === "object" ? (counts as HelperCountsStatus["counts"]) : undefined
  };
}

export function decodeHelperExport(http: HelperHttpResult, label: string): HelperExportStatus {
  const json = parseJsonObject(http.body ?? "");
  if (!http.ok) return { ok: false, error: pickError(http, json, `${label} request failed (status ${http.status ?? "?"}).`) };
  return {
    ok: json.ok !== false,
    count: typeof json.count === "number" ? json.count : undefined,
    runAsPath: typeof json.runAsPath === "string" ? json.runAsPath : undefined
  };
}

export function decodeHelperImport(http: HelperHttpResult, label: string): HelperImportStatus {
  const json = parseJsonObject(http.body ?? "");
  if (!http.ok) return { ok: false, error: pickError(http, json, `${label} request failed (status ${http.status ?? "?"}).`) };
  return {
    ok: json.ok !== false,
    inserted: typeof json.inserted === "number" ? json.inserted : undefined,
    skipped: typeof json.skipped === "number" ? json.skipped : undefined
  };
}

export function decodeBatteryDiagnostic(http: HelperHttpResult, actionLabel: string): BatteryDiagnosticStatus {
  const json = parseJsonObject(http.body ?? "");
  if (!http.ok) return { ok: false, error: pickError(http, json, `${actionLabel} failed (status ${http.status ?? "?"}).`) };
  return {
    ok: json.ok !== false,
    active: json.active as boolean | undefined,
    phase: json.phase as string | undefined,
    usbConnected: json.usbConnected as boolean | undefined,
    targetDropPct: json.targetDropPct as number | undefined,
    startBatteryPct: json.startBatteryPct as number | null | undefined,
    currentBatteryPct: json.currentBatteryPct as number | null | undefined,
    endBatteryPct: json.endBatteryPct as number | null | undefined,
    dropPct: json.dropPct as number | undefined,
    disconnectedObserved: json.disconnectedObserved as boolean | undefined,
    startedAtMs: json.startedAtMs as number | null | undefined,
    completedAtMs: json.completedAtMs as number | null | undefined,
    startChargeCounterUah: json.startChargeCounterUah as number | null | undefined,
    currentChargeCounterUah: json.currentChargeCounterUah as number | null | undefined,
    endChargeCounterUah: json.endChargeCounterUah as number | null | undefined,
    deltaChargeUah: json.deltaChargeUah as number | null | undefined,
    designCapacityMah: json.designCapacityMah as number | null | undefined,
    estimatedFullChargeMah: json.estimatedFullChargeMah as number | null | undefined,
    estimatedHealthPct: json.estimatedHealthPct as number | null | undefined,
    healthConfidence: json.healthConfidence as string | null | undefined,
    vendorDesignCapacityMah: json.vendorDesignCapacityMah as number | null | undefined,
    vendorFullChargeMah: json.vendorFullChargeMah as number | null | undefined,
    vendorHealthPct: json.vendorHealthPct as number | null | undefined,
    cycleCount: json.cycleCount as number | null | undefined,
    vendorHealthText: json.vendorHealthText as string | null | undefined,
    healthMethod: json.healthMethod as string | null | undefined,
    instruction: json.instruction as string | undefined
  };
}

export function decodeChargingDiagnostic(http: HelperHttpResult, actionLabel: string): ChargingDiagnosticStatus {
  const json = parseJsonObject(http.body ?? "");
  if (!http.ok) return { ok: false, error: pickError(http, json, `${actionLabel} failed (status ${http.status ?? "?"}).`) };
  return {
    ok: json.ok !== false,
    active: json.active as boolean | undefined,
    phase: json.phase as string | undefined,
    holdSeconds: json.holdSeconds as number | undefined,
    remainingSeconds: json.remainingSeconds as number | undefined,
    powerSource: json.powerSource as string | undefined,
    startedAtMs: json.startedAtMs as number | null | undefined,
    wallConnectedAtMs: json.wallConnectedAtMs as number | null | undefined,
    wallCompletedAtMs: json.wallCompletedAtMs as number | null | undefined,
    completedAtMs: json.completedAtMs as number | null | undefined,
    pcCurrentMa: json.pcCurrentMa as number | null | undefined,
    wallCurrentMa: json.wallCurrentMa as number | null | undefined,
    deltaMa: json.deltaMa as number | null | undefined,
    improvementPct: json.improvementPct as number | null | undefined,
    verdict: json.verdict as string | null | undefined,
    wallSampleCount: json.wallSampleCount as number | null | undefined,
    wallCurrentAvgMa: json.wallCurrentAvgMa as number | null | undefined,
    wallCurrentMinMa: json.wallCurrentMinMa as number | null | undefined,
    wallCurrentMaxMa: json.wallCurrentMaxMa as number | null | undefined,
    wallCurrentStdDevMa: json.wallCurrentStdDevMa as number | null | undefined,
    wallDropEvents: json.wallDropEvents as number | null | undefined,
    stabilityScore: json.stabilityScore as string | null | undefined,
    tempStartC: json.tempStartC as number | null | undefined,
    tempEndC: json.tempEndC as number | null | undefined,
    tempDeltaC: json.tempDeltaC as number | null | undefined,
    thermalStatus: json.thermalStatus as string | null | undefined,
    thermalThrottleLikely: json.thermalThrottleLikely as boolean | null | undefined,
    estimatedGainPctPer10Min: json.estimatedGainPctPer10Min as number | null | undefined,
    instruction: json.instruction as string | undefined
  };
}
