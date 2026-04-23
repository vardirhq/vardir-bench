import { classifyTransferError } from "../src/transfer/errors";
import { applyComplianceProfile } from "../src/transfer/compliance";
import { attachHandoffPackage } from "../src/transfer/handoff";
import { buildTransferReport } from "../src/transfer/report";
import { buildDeviceHealthSuite } from "../src/diagnostics/healthSuite";
import { buildDiagnosticsExport } from "../src/diagnostics/export";
import { decodeHelperCounts, decodeHelperHealth } from "../src/helper/contracts";
import { getHelperCompatibilityError } from "../src/helper/health";
import { formatHelperSetupError } from "../src/helper/compat";
import { buildIosWipeConfirmationToken, validateIosWipeConfirmation } from "../src/ios/restoreSafety";
import { APP_PREFERENCE_DEFAULTS, readAppPreferences, writeAppPreference, type StorageLike } from "../src/settings/preferences";
import { canContinueFrom, createInitialWizardState, wizardReducer } from "../src/wizard/state";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

function testCanContinueSetupRequiresHelperReady() {
  let state = createInitialWizardState();
  state = { ...state, step: "setup_source", sourceDeviceId: "adb:ABC123", sourceStatus: "connected", sourceHelperReady: false };
  const blocked = canContinueFrom(state);
  assert(!blocked.ok, "setup_source should block when helper is not ready");

  const next = wizardReducer(state, { type: "setHelperReady", which: "source", ready: true });
  const allowed = canContinueFrom(next);
  assert(allowed.ok, "setup_source should allow continue when helper is ready");
}

function testTargetMustDifferFromSource() {
  const state = {
    ...createInitialWizardState(),
    step: "select_target" as const,
    sourceDeviceId: "adb:SAME",
    targetDeviceId: "adb:SAME",
    targetStatus: "connected" as const
  };
  const check = canContinueFrom(state);
  assert(!check.ok, "select_target should block if source and target are the same adb device");
}

function testClassifyTransferErrorDetectsLinkDrop() {
  const r = classifyTransferError("adb: device offline");
  assert(r.isLinkIssue, "device offline should be classified as link issue");
  assert(r.message.includes("USB/ADB connection interrupted"), "link issue should include recovery guidance");
}

function testClassifyTransferErrorPassesThroughGeneric() {
  const r = classifyTransferError("Missing READ_SMS permission");
  assert(!r.isLinkIssue, "generic permission error should not be classified as link issue");
  assert(r.message === "Missing READ_SMS permission", "generic error should pass through unchanged");
}

function testFormatHelperSetupErrorOlderSdk() {
  const r = formatHelperSetupError(
    "adb: failed to install app-debug.apk: Failure [INSTALL_FAILED_OLDER_SDK: Failed parse ... Requires newer sdk version #24 (current version is #23)]"
  );
  assert(r.includes("Unsupported Android version"), "older sdk install failure should map to unsupported-android message");
  assert(r.includes("API 23"), "mapped message should include current API level");
  assert(r.includes("API 24"), "mapped message should include required API level");
}

function testFormatHelperSetupErrorPassthrough() {
  const msg = "adb: device offline";
  const r = formatHelperSetupError(msg);
  assert(r === msg, "non-compat errors should pass through unchanged");
}

function testSetAppMigrationPersistsOnReport() {
  let state = createInitialWizardState();
  state = wizardReducer(state, {
    type: "transferFinished",
    payload: {
      report: {
        createdAtIso: new Date().toISOString(),
        source: { status: "connected", info: null, batteryPercent: null, storageFreeGb: null },
        target: { status: "connected", info: null, batteryPercent: null, storageFreeGb: null },
        verifyHashes: true,
        outcome: "success",
        modules: [],
        logs: []
      }
    }
  });
  const updated = wizardReducer(state, {
    type: "setAppMigration",
    payload: {
      analyzedAtIso: new Date().toISOString(),
      sourcePackageCount: 10,
      targetPackageCount: 8,
      missingPackages: ["com.example.app"]
    }
  });
  assert(updated.transfer.report?.appMigration?.missingPackages.length === 1, "setAppMigration should update transfer report");
}

function testTransferFinishedCanCarryCleanupSummary() {
  const state = createInitialWizardState();
  const updated = wizardReducer(state, {
    type: "transferFinished",
    payload: {
      report: {
        createdAtIso: new Date().toISOString(),
        source: { status: "connected", info: null, batteryPercent: null, storageFreeGb: null },
        target: { status: "connected", info: null, batteryPercent: null, storageFreeGb: null },
        verifyHashes: true,
        outcome: "partial",
        modules: [],
        logs: [],
        cleanup: {
          enabled: true,
          actions: [{ key: "remove_helper", label: "Remove helper app", attempted: true, success: true, detail: "Removed from all phones." }]
        }
      }
    }
  });
  assert(updated.transfer.report?.cleanup?.enabled === true, "cleanup summary should persist on transfer report");
  assert((updated.transfer.report?.cleanup?.actions.length ?? 0) === 1, "cleanup summary actions should persist on transfer report");
}

function testComplianceModeRedactsSensitiveStrings() {
  const now = new Date().toISOString();
  const report = applyComplianceProfile(
    {
      createdAtIso: now,
      source: { status: "connected", info: null, batteryPercent: null, storageFreeGb: null },
      target: { status: "connected", info: null, batteryPercent: null, storageFreeGb: null },
      verifyHashes: true,
      outcome: "success",
      modules: [{ key: "sms", label: "SMS", status: "transferred", details: "Owner +1 (555) 123-4567 at /home/chris/phone-transfer.", counts: { transferred: 1 } }],
      logs: [{ ts: Date.now(), level: "info", message: "Contacted alice@example.com via adb:ABCDEF123456" }]
    },
    true
  );
  assert(report.compliance?.enabled === true, "compliance metadata should be attached when enabled");
  assert((report.compliance?.redactedLogEntries ?? 0) === 1, "one log entry should be redacted");
  assert((report.compliance?.redactedModuleDetails ?? 0) === 1, "one module detail should be redacted");
  assert(report.logs[0]?.message.includes("[REDACTED_EMAIL]"), "email should be redacted");
  assert(report.logs[0]?.message.includes("[REDACTED_SERIAL]"), "adb serial should be redacted");
  assert(report.modules[0]?.details.includes("[REDACTED_PHONE]"), "phone-like value should be redacted");
  assert(report.modules[0]?.details.includes("/home/[REDACTED_USER]"), "home path should be redacted");
}

function testHandoffPackageReadinessAndChecklist() {
  const now = new Date().toISOString();
  const report = attachHandoffPackage({
    createdAtIso: now,
    source: { status: "connected", info: null, batteryPercent: null, storageFreeGb: null },
    target: { status: "connected", info: null, batteryPercent: null, storageFreeGb: null },
    verifyHashes: true,
    outcome: "partial",
    modules: [
      { key: "photos", label: "Photos", status: "transferred", details: "ok" },
      { key: "sms", label: "SMS", status: "failed", details: "blocked" }
    ],
    logs: []
  });
  assert(!!report.handoff, "handoff package should be attached");
  assert((report.handoff?.checklist.length ?? 0) === 6, "handoff checklist should have 6 items");
  const moduleItem = report.handoff?.checklist.find((c) => c.key === "module_failures_reviewed");
  assert(moduleItem?.done === false, "module failures item should be pending when failures exist");
}

function testBuildTransferReportCloneSetupForSmsSuccess() {
  const report = buildTransferReport({
    source: { status: "connected", info: null, batteryPercent: null, storageFreeGb: null },
    target: { status: "connected", info: null, batteryPercent: null, storageFreeGb: null },
    verifyHashes: true,
    outcome: "success",
    modules: [{ key: "sms", label: "SMS", status: "transferred", details: "ok", counts: { transferred: 2, skipped: 0, failed: 0 } }],
    logs: []
  });
  const messagingTask = report.cloneSetup?.tasks.find((t) => t.key === "messaging");
  assert(messagingTask?.done === true, "messaging task should auto-complete when SMS module is fully successful");
  assert(messagingTask?.recommended === true, "messaging task should be recommended when SMS module is present and not failed");
}

function testBuildTransferReportCloneSetupForSmsFailure() {
  const report = buildTransferReport({
    source: { status: "connected", info: null, batteryPercent: null, storageFreeGb: null },
    target: { status: "connected", info: null, batteryPercent: null, storageFreeGb: null },
    verifyHashes: true,
    outcome: "partial",
    modules: [{ key: "sms", label: "SMS", status: "failed", details: "blocked", counts: { failed: 1 } }],
    logs: []
  });
  const messagingTask = report.cloneSetup?.tasks.find((t) => t.key === "messaging");
  assert(messagingTask?.done === false, "messaging task should remain pending when SMS module failed");
  assert(messagingTask?.recommended === false, "messaging task should not be recommended when SMS module failed");
}

function testDeviceHealthSuiteDetectsWarningsAndFailures() {
  const suite = buildDeviceHealthSuite({
    storageDfText: "Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/fuse 100 96 4 96% /storage/emulated",
    batteryDumpsysText: "Current Battery Service state:\n  temperature: 468",
    currentNowText: "120000",
    usbConnected: true,
    linkFailures: 3
  });
  assert(suite.overall === "fail", "overall should fail when any module fails");
  const storage = suite.modules.find((m) => m.key === "storage");
  const thermal = suite.modules.find((m) => m.key === "thermal");
  const charge = suite.modules.find((m) => m.key === "charge_speed");
  const usb = suite.modules.find((m) => m.key === "usb_stability");
  assert(storage?.status === "fail", "high storage use should fail");
  assert(thermal?.status === "fail", "high battery temp should fail");
  assert(charge?.status === "fail", "very low current sample should fail");
  assert(usb?.status === "fail", "high link failures should fail");
}

function testDiagnosticsExportCarriesBatteryAndHealthData() {
  const suite = buildDeviceHealthSuite({
    storageDfText: "Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/fuse 100 40 60 40% /storage/emulated",
    batteryDumpsysText: "temperature: 330",
    currentNowText: "650000",
    usbConnected: true,
    linkFailures: 0
  });
  const payload = buildDiagnosticsExport({
    sourceDeviceId: "adb:ABC123",
    battery: { ok: true, phase: "completed", dropPct: 5, usbConnected: true },
    healthSuite: suite,
    chargingWallTest: null
  });
  assert(payload.workflow === "diagnostics", "diagnostics export workflow marker should be set");
  assert(payload.schemaVersion === 2, "diagnostics export should include schema version");
  assert(payload.sourceDeviceId === "adb:ABC123", "diagnostics export should include source device id");
  assert(payload.battery?.phase === "completed", "diagnostics export should include battery diagnostic payload");
  assert(payload.healthSuite?.modules.length === 6, "diagnostics export should include health suite modules");
}

function testReadAppPreferencesAppliesDefaultsAndOverrides() {
  const store = new Map<string, string>([
    ["phone_transfer_ui_compact_mode", "1"],
    ["phone_transfer_ios_scan_interval_sec", "999"],
    ["phone_transfer_transfer_default_cleanup", "1"]
  ]);
  const storage: StorageLike = {
    getItem(key) {
      return store.get(key) ?? null;
    },
    setItem() {}
  };
  const prefs = readAppPreferences(storage, false, false);
  assert(prefs.uiCompactMode === true, "persisted compact mode should be loaded");
  assert(prefs.transferDefaultCleanupMode === true, "persisted cleanup default should be loaded");
  assert(prefs.iosScanIntervalSec === APP_PREFERENCE_DEFAULTS.iosScanIntervalSec, "invalid scan interval should fall back to default");
}

function testWriteAppPreferenceSerializesBooleans() {
  const written = new Map<string, string>();
  const storage: StorageLike = {
    getItem() {
      return null;
    },
    setItem(key, value) {
      written.set(key, value);
    }
  };
  writeAppPreference(storage, "ui_reduced_motion", true);
  writeAppPreference(storage, "ios_scan_interval_sec", 15);
  assert(written.get("phone_transfer_ui_reduced_motion") === "1", "boolean preference should be written as 1/0");
  assert(written.get("phone_transfer_ios_scan_interval_sec") === "15", "numeric preference should be written as text");
}

function testIosWipeConfirmationTokenUsesUdidSuffix() {
  const token = buildIosWipeConfirmationToken("00008020-001C195E3C88002E");
  assert(token === "ERASE-88002E", "wipe token should use sanitized uppercase UDID suffix");
}

function testIosWipeConfirmationValidationIsCaseInsensitive() {
  assert(validateIosWipeConfirmation("00008020-001C195E3C88002E", "erase-88002e"), "wipe confirmation should be case-insensitive");
  assert(!validateIosWipeConfirmation("00008020-001C195E3C88002E", "ERASE-123456"), "wrong wipe confirmation token should be rejected");
}

function testDecodeHelperHealthCarriesSchemaVersion() {
  const decoded = decodeHelperHealth({
    ok: true,
    status: 200,
    body: JSON.stringify({ ok: true, version: "0.1.0", schemaVersion: 1 })
  });
  assert(decoded.ok === true, "health decoder should preserve ok status");
  assert(decoded.schemaVersion === 1, "health decoder should expose schema version");
  assert(decoded.version === "0.1.0", "health decoder should expose helper version");
}

function testDecodeHelperCountsPreservesTransportErrorText() {
  const decoded = decodeHelperCounts({
    ok: false,
    status: 503,
    body: "",
    error: "helper unavailable"
  });
  assert(decoded.ok === false, "counts decoder should preserve failed transport state");
  assert(decoded.bodyText === "helper unavailable", "counts decoder should surface transport error text");
}

function testHelperCompatibilityRejectsSchemaMismatch() {
  const err = getHelperCompatibilityError({
    ok: true,
    status: 200,
    version: "0.1.0",
    schemaVersion: 99,
    bodyText: "{\"ok\":true}"
  });
  assert(err?.includes("incompatible"), "schema mismatch should produce upgrade guidance");
  assert(err?.includes("99"), "schema mismatch should include installed schema version");
}

function testHelperCompatibilityAllowsReachableMatchingSchema() {
  const err = getHelperCompatibilityError({
    ok: true,
    status: 200,
    version: "0.1.0",
    schemaVersion: 1,
    bodyText: "{\"ok\":true}"
  });
  assert(err == null, "matching schema should be treated as compatible");
}

function run() {
  const tests = [
    testCanContinueSetupRequiresHelperReady,
    testTargetMustDifferFromSource,
    testClassifyTransferErrorDetectsLinkDrop,
    testClassifyTransferErrorPassesThroughGeneric,
    testFormatHelperSetupErrorOlderSdk,
    testFormatHelperSetupErrorPassthrough,
    testSetAppMigrationPersistsOnReport,
    testTransferFinishedCanCarryCleanupSummary,
    testComplianceModeRedactsSensitiveStrings,
    testHandoffPackageReadinessAndChecklist,
    testBuildTransferReportCloneSetupForSmsSuccess,
    testBuildTransferReportCloneSetupForSmsFailure,
    testDeviceHealthSuiteDetectsWarningsAndFailures,
    testDiagnosticsExportCarriesBatteryAndHealthData,
    testReadAppPreferencesAppliesDefaultsAndOverrides,
    testWriteAppPreferenceSerializesBooleans,
    testIosWipeConfirmationTokenUsesUdidSuffix,
    testIosWipeConfirmationValidationIsCaseInsensitive,
    testDecodeHelperHealthCarriesSchemaVersion,
    testDecodeHelperCountsPreservesTransportErrorText,
    testHelperCompatibilityRejectsSchemaMismatch,
    testHelperCompatibilityAllowsReachableMatchingSchema
  ];
  for (const t of tests) t();
  console.log(`[logic.spec] ${tests.length} tests passed`);
}

run();
