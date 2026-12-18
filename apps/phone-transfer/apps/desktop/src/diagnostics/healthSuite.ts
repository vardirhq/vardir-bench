export type HealthModuleStatus = "pass" | "warn" | "fail" | "unknown";

export type HealthModuleResult = {
  key: "storage" | "thermal" | "charge_speed" | "usb_stability" | "sensor_snapshot" | "radio_snapshot";
  label: string;
  status: HealthModuleStatus;
  detail: string;
};

export type DeviceHealthSuiteResult = {
  generatedAtIso: string;
  overall: HealthModuleStatus;
  modules: HealthModuleResult[];
};

function parseStorageUsedPct(dfText: string): number | null {
  for (const line of dfText.split("\n")) {
    const m = line.match(/(\d+)%/);
    if (!m) continue;
    const v = Number(m[1]);
    if (Number.isFinite(v) && v >= 0 && v <= 100) return v;
  }
  return null;
}

function parseBatteryTempC(text: string): number | null {
  const m = text.match(/temperature:\s*(-?\d+)/i);
  if (!m) return null;
  const raw = Number(m[1]);
  if (!Number.isFinite(raw)) return null;
  return raw / 10;
}

function parseCurrentNowUa(text: string): number | null {
  const m = text.match(/-?\d+/);
  if (!m) return null;
  const raw = Number(m[0]);
  return Number.isFinite(raw) ? raw : null;
}

function parseSensorSnapshot(text: string | undefined): {
  status: HealthModuleStatus;
  detail: string;
} {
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

function parseRadioSnapshot(input: { wifiText: string; bluetoothText: string; telephonyText: string }): {
  status: HealthModuleStatus;
  detail: string;
} {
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
  ].join(" • ");

  if (connectedCount >= 1) return { status: "pass", detail };
  if (enabledCount >= 1) return { status: "warn", detail };
  return { status: "fail", detail };
}

function overallFromModules(modules: HealthModuleResult[]): HealthModuleStatus {
  if (modules.some((m) => m.status === "fail")) return "fail";
  if (modules.some((m) => m.status === "warn")) return "warn";
  if (modules.some((m) => m.status === "pass")) return "pass";
  return "unknown";
}

export function buildDeviceHealthSuite(input: {
  storageDfText: string;
  batteryDumpsysText: string;
  currentNowText: string;
  sensorServiceText?: string;
  wifiText?: string;
  bluetoothText?: string;
  telephonyText?: string;
  usbConnected: boolean;
  linkFailures: number;
}): DeviceHealthSuiteResult {
  const usedPct = parseStorageUsedPct(input.storageDfText);
  const tempC = parseBatteryTempC(input.batteryDumpsysText);
  const currentUa = parseCurrentNowUa(input.currentNowText);
  const absCurrentUa = typeof currentUa === "number" ? Math.abs(currentUa) : null;

  const storage: HealthModuleResult = {
    key: "storage",
    label: "Storage pressure",
    status:
      typeof usedPct !== "number"
        ? "unknown"
        : usedPct >= 95
          ? "fail"
          : usedPct >= 85
            ? "warn"
            : "pass",
    detail: typeof usedPct === "number" ? `Data partition usage is ${usedPct}%.` : "Could not read storage usage from device."
  };

  const thermal: HealthModuleResult = {
    key: "thermal",
    label: "Thermal snapshot",
    status:
      typeof tempC !== "number"
        ? "unknown"
        : tempC > 45
          ? "fail"
          : tempC > 40
            ? "warn"
            : "pass",
    detail: typeof tempC === "number" ? `Battery temperature is ${tempC.toFixed(1)}C.` : "Could not read battery temperature."
  };

  const chargeSpeed: HealthModuleResult = {
    key: "charge_speed",
    label: "Charge speed sample",
    status: !input.usbConnected ? "unknown" : typeof absCurrentUa !== "number" ? "unknown" : absCurrentUa >= 500_000 ? "pass" : absCurrentUa >= 200_000 ? "warn" : "fail",
    detail: !input.usbConnected
      ? "USB disconnected; reconnect to sample charging current."
      : typeof absCurrentUa === "number"
        ? `Sample current is ${Math.round(absCurrentUa / 1000)} mA (absolute).`
        : "Could not read charge current from device."
  };

  const usbStability: HealthModuleResult = {
    key: "usb_stability",
    label: "USB link stability",
    status: input.linkFailures >= 3 ? "fail" : input.linkFailures > 0 ? "warn" : "pass",
    detail:
      input.linkFailures >= 3
        ? "Repeated helper ping failures detected; cable/port quality is likely poor."
        : input.linkFailures > 0
          ? "Intermittent helper ping failures detected during session."
          : "No helper ping failures detected."
  };

  const sensorSnapshotParsed = parseSensorSnapshot(input.sensorServiceText);
  const sensorSnapshot: HealthModuleResult = {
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
  const radioSnapshot: HealthModuleResult = {
    key: "radio_snapshot",
    label: "Radio snapshot",
    status: radioSnapshotParsed.status,
    detail: radioSnapshotParsed.detail
  };

  const modules = [storage, thermal, chargeSpeed, usbStability, sensorSnapshot, radioSnapshot];
  return {
    generatedAtIso: new Date().toISOString(),
    overall: overallFromModules(modules),
    modules
  };
}

export function renderDeviceHealthSuiteText(result: DeviceHealthSuiteResult): string {
  const lines: string[] = [];
  lines.push("PORTLUNE DEVICE HEALTH SUITE");
  lines.push(`Generated: ${result.generatedAtIso}`);
  lines.push(`Overall: ${result.overall.toUpperCase()}`);
  lines.push("");
  lines.push("MODULES");
  for (const module of result.modules) {
    lines.push(`- ${module.label}: ${module.status.toUpperCase()} — ${module.detail}`);
  }
  return lines.join("\n");
}
