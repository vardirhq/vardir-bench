// src/transfer/errors.ts
function classifyTransferError(raw) {
  const lower = raw.toLowerCase();
  const linkIssue = lower.includes("device offline") || lower.includes("device not found") || lower.includes("no devices/emulators found") || lower.includes("closed") || lower.includes("connection reset") || lower.includes("transport") || lower.includes("timed out after") || lower.includes("broken pipe");
  if (linkIssue) {
    return {
      isLinkIssue: true,
      message: `USB/ADB connection interrupted. Reconnect cable, keep phone unlocked, and approve any USB debugging prompts. Details: ${raw}`
    };
  }
  return { isLinkIssue: false, message: raw };
}

// src/transfer/compliance.ts
var EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
var PHONE_PATTERN = /(?<!\w)(?:\+?\d[\d(). -]{7,}\d)(?!\w)/g;
var ADB_SERIAL_PATTERN = /\badb:[A-Za-z0-9._:-]+\b/g;
var POSIX_HOME_PATH_PATTERN = /\/home\/[A-Za-z0-9._-]+(?:\/[^\s]*)?/g;
var WINDOWS_HOME_PATH_PATTERN = /[A-Za-z]:\\Users\\[^\\\s]+(?:\\[^\s]*)?/g;
function redactText(raw) {
  let text = raw;
  text = text.replace(EMAIL_PATTERN, "[REDACTED_EMAIL]");
  text = text.replace(PHONE_PATTERN, "[REDACTED_PHONE]");
  text = text.replace(ADB_SERIAL_PATTERN, "adb:[REDACTED_SERIAL]");
  text = text.replace(POSIX_HOME_PATH_PATTERN, "/home/[REDACTED_USER]");
  text = text.replace(WINDOWS_HOME_PATH_PATTERN, "C:\\Users\\[REDACTED_USER]");
  return { text, changed: text !== raw };
}
function applyComplianceProfile(report, enabled) {
  if (!enabled) return report;
  let redactedLogEntries = 0;
  let redactedModuleDetails = 0;
  const logs = report.logs.map((log) => {
    const redacted = redactText(log.message);
    if (redacted.changed) redactedLogEntries += 1;
    return redacted.changed ? { ...log, message: redacted.text } : log;
  });
  const modules = report.modules.map((module) => {
    const redacted = redactText(module.details);
    if (redacted.changed) redactedModuleDetails += 1;
    return redacted.changed ? { ...module, details: redacted.text } : module;
  });
  return {
    ...report,
    logs,
    modules,
    compliance: {
      enabled: true,
      profile: "pii_basic",
      redactedLogEntries,
      redactedModuleDetails
    }
  };
}

// src/transfer/handoff.ts
function summarizeOutcome(outcome) {
  if (outcome === "success") return "Transfer finished successfully.";
  if (outcome === "partial") return "Transfer finished with partial success.";
  if (outcome === "canceled") return "Transfer was canceled.";
  return "Transfer failed.";
}
function attachHandoffPackage(report) {
  const failedModules = report.modules.filter((m) => m.status === "failed").map((m) => m.label);
  const cloneReady = (report.cloneSetup?.scorePct ?? 0) >= 80;
  const cleanupDone = !report.cleanup?.enabled || report.cleanup.actions.every((a) => !a.attempted || a.success);
  const complianceExported = !report.compliance?.enabled || !!report.compliance.reportHashSha256;
  const checklist = [
    {
      key: "transfer_completed",
      label: "Transfer outcome acknowledged",
      done: report.outcome === "success" || report.outcome === "partial",
      detail: summarizeOutcome(report.outcome)
    },
    {
      key: "module_failures_reviewed",
      label: "Module failures reviewed",
      done: failedModules.length === 0,
      detail: failedModules.length === 0 ? "No module failures." : `Review issues in: ${failedModules.join(", ")}.`
    },
    {
      key: "clone_setup",
      label: "Clone setup tasks reviewed",
      done: cloneReady,
      detail: report.cloneSetup ? `${report.cloneSetup.scorePct}% complete.` : "Clone setup checklist not available."
    },
    {
      key: "app_migration",
      label: "App migration reviewed",
      done: !!report.appMigration,
      detail: report.appMigration ? `Missing apps: ${report.appMigration.missingPackages.length}.` : "Run app migration analysis."
    },
    {
      key: "cleanup",
      label: "Cleanup actions verified",
      done: cleanupDone,
      detail: !report.cleanup?.enabled ? "Cleanup mode disabled." : cleanupDone ? "Cleanup actions succeeded or were skipped safely." : "One or more cleanup actions failed."
    },
    {
      key: "compliance_export",
      label: "Compliance export captured",
      done: complianceExported,
      detail: !report.compliance?.enabled ? "Compliance mode disabled." : report.compliance.reportHashSha256 ? `Report hash: ${report.compliance.reportHashSha256.slice(0, 16)}...` : "Save report to generate signed hash."
    }
  ];
  const readinessPct = checklist.length > 0 ? Math.round(checklist.filter((c) => c.done).length / checklist.length * 100) : 0;
  return {
    ...report,
    handoff: {
      generatedAtIso: report.handoff?.generatedAtIso ?? (/* @__PURE__ */ new Date()).toISOString(),
      readinessPct,
      checklist
    }
  };
}

// src/transfer/report.ts
function buildCloneSetup(modules) {
  const smsModule = modules.find((m) => m.key === "sms");
  const smsFullySuccessful = !!smsModule && smsModule.status === "transferred" && (typeof smsModule.counts?.failed !== "number" || smsModule.counts.failed === 0) && (typeof smsModule.counts?.skipped !== "number" || smsModule.counts.skipped === 0);
  const tasks = [
    { key: "accounts", label: "Sign in to key accounts", detail: "Google account and any required work/school profiles.", done: false, recommended: true },
    { key: "lock_screen", label: "Set lock screen and biometrics", detail: "PIN/pattern, fingerprint, and face unlock if used.", done: false, recommended: true },
    { key: "notifications", label: "Review notification settings", detail: "Quiet hours, app alerts, and high-priority app behavior.", done: false, recommended: true },
    { key: "default_apps", label: "Set default apps", detail: "Browser, phone, messages, and launcher defaults.", done: false, recommended: true },
    { key: "accessibility", label: "Restore accessibility preferences", detail: "Font size, display settings, hearing/vision/input accessibility.", done: false, recommended: false },
    {
      key: "messaging",
      label: "Verify messaging app setup",
      detail: "Confirm SMS app default and message delivery/receive works.",
      done: smsFullySuccessful,
      recommended: !!smsModule && smsModule.status !== "failed"
    }
  ];
  const scorePct = tasks.length > 0 ? Math.round(tasks.filter((t) => t.done).length / tasks.length * 100) : 0;
  return { scorePct, tasks };
}
function buildTransferReport(params) {
  const { source, target, verifyHashes, outcome, modules, logs } = params;
  return {
    createdAtIso: (/* @__PURE__ */ new Date()).toISOString(),
    source,
    target,
    verifyHashes,
    outcome,
    modules,
    logs,
    cloneSetup: buildCloneSetup(modules)
  };
}

// src/diagnostics/healthSuite.ts
function parseStorageUsedPct(dfText) {
  for (const line of dfText.split("\n")) {
    const m = line.match(/(\d+)%/);
    if (!m) continue;
    const v = Number(m[1]);
    if (Number.isFinite(v) && v >= 0 && v <= 100) return v;
  }
  return null;
}
function parseBatteryTempC(text) {
  const m = text.match(/temperature:\s*(-?\d+)/i);
  if (!m) return null;
  const raw = Number(m[1]);
  if (!Number.isFinite(raw)) return null;
  return raw / 10;
}
function parseCurrentNowUa(text) {
  const m = text.match(/-?\d+/);
  if (!m) return null;
  const raw = Number(m[0]);
  return Number.isFinite(raw) ? raw : null;
}
function parseSensorSnapshot(text) {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return { status: "unknown", detail: "Could not read sensor list from device." };
  const lower = trimmed.toLowerCase();
  const probeNames = ["accelerometer", "gyroscope", "proximity", "light", "magnetic", "gravity", "rotation"];
  const found = probeNames.filter((name) => lower.includes(name));
  const uniqueFound = [...new Set(found)];
  if (uniqueFound.length >= 4) return { status: "pass", detail: `Detected ${uniqueFound.length} common sensors (${uniqueFound.join(", ")}).` };
  if (uniqueFound.length >= 2) return { status: "warn", detail: `Detected limited sensor set (${uniqueFound.join(", ")}).` };
  return { status: "fail", detail: "Common motion/proximity sensors were not detected in dumpsys output." };
}
function parseRadioSnapshot(input) {
  const wifiLower = input.wifiText.toLowerCase();
  const btLower = input.bluetoothText.toLowerCase();
  const telephonyLower = input.telephonyText.toLowerCase();
  const hasAny = !!(wifiLower.trim() || btLower.trim() || telephonyLower.trim());
  if (!hasAny) return { status: "unknown", detail: "Could not read radio state from device." };
  const wifiEnabled = /wifi.*enabled|wifi is enabled|mwifienabled\s*=\s*true|wifi state: enabled/.test(wifiLower);
  const wifiConnected = /networkinfo.*connected|connectedstate|wifiinfo.*ssid|supplicantstate.*completed/.test(wifiLower);
  const btEnabled = /enabled:\s*true|state:\s*on|adapterstate:\s*on/.test(btLower);
  const telephonyInService = /mservicestate\s*=\s*0|state:\s*in service|data reg state.*in service/.test(telephonyLower);
  const connectedCount = [wifiConnected, telephonyInService].filter(Boolean).length;
  const enabledCount = [wifiEnabled, btEnabled].filter(Boolean).length;
  const detail = [
    `Wi-Fi ${wifiConnected ? "connected" : wifiEnabled ? "enabled" : "off/unknown"}`,
    `Bluetooth ${btEnabled ? "enabled" : "off/unknown"}`,
    `Mobile ${telephonyInService ? "in service" : "off/unknown"}`
  ].join(" \u2022 ");
  if (connectedCount >= 1) return { status: "pass", detail };
  if (enabledCount >= 1) return { status: "warn", detail };
  return { status: "fail", detail };
}
function overallFromModules(modules) {
  if (modules.some((m) => m.status === "fail")) return "fail";
  if (modules.some((m) => m.status === "warn")) return "warn";
  if (modules.some((m) => m.status === "pass")) return "pass";
  return "unknown";
}
function buildDeviceHealthSuite(input) {
  const usedPct = parseStorageUsedPct(input.storageDfText);
  const tempC = parseBatteryTempC(input.batteryDumpsysText);
  const currentUa = parseCurrentNowUa(input.currentNowText);
  const absCurrentUa = typeof currentUa === "number" ? Math.abs(currentUa) : null;
  const storage = {
    key: "storage",
    label: "Storage pressure",
    status: typeof usedPct !== "number" ? "unknown" : usedPct >= 95 ? "fail" : usedPct >= 85 ? "warn" : "pass",
    detail: typeof usedPct === "number" ? `Data partition usage is ${usedPct}%.` : "Could not read storage usage from device."
  };
  const thermal = {
    key: "thermal",
    label: "Thermal snapshot",
    status: typeof tempC !== "number" ? "unknown" : tempC > 45 ? "fail" : tempC > 40 ? "warn" : "pass",
    detail: typeof tempC === "number" ? `Battery temperature is ${tempC.toFixed(1)}C.` : "Could not read battery temperature."
  };
  const chargeSpeed = {
    key: "charge_speed",
    label: "Charge speed sample",
    status: !input.usbConnected ? "unknown" : typeof absCurrentUa !== "number" ? "unknown" : absCurrentUa >= 5e5 ? "pass" : absCurrentUa >= 2e5 ? "warn" : "fail",
    detail: !input.usbConnected ? "USB disconnected; reconnect to sample charging current." : typeof absCurrentUa === "number" ? `Sample current is ${Math.round(absCurrentUa / 1e3)} mA (absolute).` : "Could not read charge current from device."
  };
  const usbStability = {
    key: "usb_stability",
    label: "USB link stability",
    status: input.linkFailures >= 3 ? "fail" : input.linkFailures > 0 ? "warn" : "pass",
    detail: input.linkFailures >= 3 ? "Repeated helper ping failures detected; cable/port quality is likely poor." : input.linkFailures > 0 ? "Intermittent helper ping failures detected during session." : "No helper ping failures detected."
  };
  const sensorSnapshotParsed = parseSensorSnapshot(input.sensorServiceText);
  const sensorSnapshot = {
    key: "sensor_snapshot",
    label: "Sensor snapshot",
    status: sensorSnapshotParsed.status,
    detail: sensorSnapshotParsed.detail
  };
  const radioSnapshotParsed = parseRadioSnapshot({
    wifiText: input.wifiText ?? "",
    bluetoothText: input.bluetoothText ?? "",
    telephonyText: input.telephonyText ?? ""
  });
  const radioSnapshot = {
    key: "radio_snapshot",
    label: "Radio snapshot",
    status: radioSnapshotParsed.status,
    detail: radioSnapshotParsed.detail
  };
  const modules = [storage, thermal, chargeSpeed, usbStability, sensorSnapshot, radioSnapshot];
  return {
    generatedAtIso: (/* @__PURE__ */ new Date()).toISOString(),
    overall: overallFromModules(modules),
    modules
  };
}

// src/diagnostics/export.ts
function buildDiagnosticsExport(input) {
  return {
    schemaVersion: 2,
    generatedAtIso: (/* @__PURE__ */ new Date()).toISOString(),
    workflow: "diagnostics",
    sourceDeviceId: input.sourceDeviceId,
    battery: input.battery,
    healthSuite: input.healthSuite,
    chargingWallTest: input.chargingWallTest
  };
}

// src/helper/compat.ts
var HELPER_MIN_SDK = 24;
function formatHelperSetupError(err) {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes("INSTALL_FAILED_OLDER_SDK")) {
    const m = raw.match(/Requires newer sdk version #(\d+).*\(current version is #(\d+)\)/);
    const required = m?.[1] ?? String(HELPER_MIN_SDK);
    const current = m?.[2] ?? "?";
    const floorLabel = Number(required) >= 26 ? "Android 8.0+" : Number(required) >= 24 ? "Android 7.0+" : `API ${required}+`;
    return `Unsupported Android version on this phone (API ${current}). Helper requires API ${required} (${floorLabel}).`;
  }
  return raw;
}

// src/wizard/state.ts
function createInitialWizardState() {
  const modules = [
    { key: "photos", label: "Photos", enabled: true, estimatedItems: 0, estimatedSizeGb: 0 },
    { key: "videos", label: "Videos", enabled: true, estimatedItems: 0, estimatedSizeGb: 0 },
    { key: "music", label: "Music", enabled: false, estimatedItems: 0, estimatedSizeGb: 0 },
    { key: "contacts", label: "Contacts", enabled: true, estimatedItems: 0, estimatedSizeGb: 0 },
    { key: "sms", label: "SMS", enabled: true, estimatedItems: 0, estimatedSizeGb: 0 }
  ];
  const defaultPermissions = () => ({ contacts: "unknown", photos_media: "unknown", sms: "unknown" });
  const moduleProgress = Object.fromEntries(
    modules.map((m) => [
      m.key,
      { key: m.key, label: m.label, status: "idle", done: 0, total: null, current: null, note: null }
    ])
  );
  return {
    step: "welcome",
    autoDetectDevices: true,
    sourceStatus: "empty",
    targetStatus: "empty",
    sourceDeviceId: "",
    targetDeviceId: "",
    sourceHelperReady: false,
    targetHelperReady: false,
    verify: true,
    removeHelperAfter: true,
    helperInstallPct: { source: 0, target: 0 },
    permissions: { source: defaultPermissions(), target: defaultPermissions() },
    modules,
    transfer: {
      status: "idle",
      overall: 0,
      phaseLabel: "Idle",
      phaseProgress: 0,
      etaSeconds: 0,
      logs: [],
      errorMessage: null,
      report: null,
      moduleProgress
    }
  };
}
function wizardReducer(state, action) {
  switch (action.type) {
    case "goto":
      return { ...state, step: action.step };
    case "toggleAutoDetectDevices":
      return { ...state, autoDetectDevices: !state.autoDetectDevices };
    case "setDeviceStatus":
      return action.which === "source" ? { ...state, sourceStatus: action.status } : { ...state, targetStatus: action.status };
    case "setDeviceId":
      return action.which === "source" ? { ...state, sourceDeviceId: action.deviceId, sourceHelperReady: false } : { ...state, targetDeviceId: action.deviceId, targetHelperReady: false };
    case "setHelperReady":
      return action.which === "source" ? { ...state, sourceHelperReady: action.ready } : { ...state, targetHelperReady: action.ready };
    case "toggleVerify":
      return { ...state, verify: !state.verify };
    case "toggleRemoveHelperAfter":
      return { ...state, removeHelperAfter: !state.removeHelperAfter };
    case "helperInstallStart":
      return { ...state, helperInstallPct: { source: 0.02, target: 0.02 } };
    case "helperInstallTick": {
      const bump = (v) => Math.min(1, v + 0.12);
      return { ...state, helperInstallPct: { source: bump(state.helperInstallPct.source), target: bump(state.helperInstallPct.target) } };
    }
    case "setPermission":
      return { ...state, permissions: { ...state.permissions, [action.which]: { ...state.permissions[action.which], [action.key]: action.value } } };
    case "grantAll":
      return { ...state, permissions: { ...state.permissions, [action.which]: { contacts: "granted", photos_media: "granted", sms: "granted" } } };
    case "toggleModule":
      return { ...state, modules: state.modules.map((m) => m.key === action.key ? { ...m, enabled: !m.enabled } : m) };
    case "startTransfer":
      return {
        ...state,
        transfer: {
          ...state.transfer,
          status: "running",
          overall: 0,
          phaseLabel: "Preparing",
          phaseProgress: 0,
          etaSeconds: 0,
          errorMessage: null,
          report: null,
          moduleProgress: Object.fromEntries(
            state.modules.map((m) => [
              m.key,
              { key: m.key, label: m.label, status: m.enabled ? "idle" : "skipped", done: 0, total: null, current: null, note: null }
            ])
          )
        }
      };
    case "transferModuleProgress": {
      const prev = state.transfer.moduleProgress[action.payload.key];
      if (!prev) return state;
      return {
        ...state,
        transfer: {
          ...state.transfer,
          moduleProgress: {
            ...state.transfer.moduleProgress,
            [action.payload.key]: { ...prev, ...action.payload.patch }
          }
        }
      };
    }
    case "transferTick":
      return {
        ...state,
        transfer: {
          ...state.transfer,
          status: "running",
          overall: action.payload.overall,
          phaseLabel: action.payload.phaseLabel,
          phaseProgress: action.payload.phaseProgress,
          etaSeconds: action.payload.etaSeconds,
          logs: [...state.transfer.logs, ...action.payload.logsDelta]
        }
      };
    case "transferFailed":
      return { ...state, transfer: { ...state.transfer, status: "failed", logs: action.payload.report.logs, errorMessage: action.payload.errorMessage, report: action.payload.report } };
    case "transferFinished":
      return { ...state, transfer: { ...state.transfer, status: "completed", logs: action.payload.report.logs, report: action.payload.report } };
    case "cancelTransfer":
      return { ...state, transfer: { ...state.transfer, status: "failed", logs: action.payload.report.logs, errorMessage: "Canceled by user.", report: action.payload.report } };
    case "setCloneTaskDone": {
      const report = state.transfer.report;
      if (!report?.cloneSetup) return state;
      const tasks = report.cloneSetup.tasks.map((t) => t.key === action.key ? { ...t, done: action.done } : t);
      const doneCount = tasks.filter((t) => t.done).length;
      const scorePct = tasks.length > 0 ? Math.round(doneCount / tasks.length * 100) : 0;
      return {
        ...state,
        transfer: {
          ...state.transfer,
          report: {
            ...report,
            cloneSetup: { ...report.cloneSetup, tasks, scorePct }
          }
        }
      };
    }
    case "setAppMigration": {
      if (!state.transfer.report) return state;
      return {
        ...state,
        transfer: {
          ...state.transfer,
          report: {
            ...state.transfer.report,
            appMigration: action.payload
          }
        }
      };
    }
    case "reset":
      return createInitialWizardState();
    default:
      return state;
  }
}
function canContinueFrom(state) {
  if (state.step === "welcome") return { ok: true };
  if (state.step === "select_source") {
    if (!state.sourceDeviceId || state.sourceStatus !== "connected") return { ok: false, reason: "Select a source to continue." };
    return { ok: true };
  }
  if (state.step === "setup_source") {
    if (state.sourceDeviceId.startsWith("file:")) return { ok: true };
    if (!state.sourceHelperReady) return { ok: false, reason: "Finish setting up the source phone." };
    return { ok: true };
  }
  if (state.step === "select_target") {
    if (!state.targetDeviceId || state.targetStatus !== "connected") return { ok: false, reason: "Select a connected target phone to continue." };
    if (state.targetDeviceId === state.sourceDeviceId && !state.targetDeviceId.startsWith("disk:"))
      return { ok: false, reason: "Choose a different target." };
    return { ok: true };
  }
  if (state.step === "setup_target") {
    if (state.targetDeviceId.startsWith("disk:")) return { ok: true };
    if (!state.targetHelperReady) return { ok: false, reason: "Finish setting up the target phone." };
    return { ok: true };
  }
  if (state.step === "select") {
    if (!state.modules.some((m) => m.enabled)) return { ok: false, reason: "Select at least one category." };
    return { ok: true };
  }
  if (state.step === "progress") {
    if (state.transfer.status === "running") return { ok: false, reason: "Transfer in progress." };
    if (!state.transfer.report) return { ok: false, reason: "Start the transfer to continue." };
    return { ok: true };
  }
  return { ok: true };
}

// tests/logic.spec.ts
function assert(condition, message) {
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
    step: "select_target",
    sourceDeviceId: "adb:SAME",
    targetDeviceId: "adb:SAME",
    targetStatus: "connected"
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
        createdAtIso: (/* @__PURE__ */ new Date()).toISOString(),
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
      analyzedAtIso: (/* @__PURE__ */ new Date()).toISOString(),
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
        createdAtIso: (/* @__PURE__ */ new Date()).toISOString(),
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
  const now = (/* @__PURE__ */ new Date()).toISOString();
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
  const now = (/* @__PURE__ */ new Date()).toISOString();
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
    testDiagnosticsExportCarriesBatteryAndHealthData
  ];
  for (const t of tests) t();
  console.log(`[logic.spec] ${tests.length} tests passed`);
}
run();
