import type { BatteryDiagnosticStatus } from "../native/helper";
import type { ChargingDiagnosticStatus } from "../native/helper";
import type { DeviceHealthSuiteResult } from "./healthSuite";

export type DiagnosticsExport = {
  schemaVersion: 2;
  generatedAtIso: string;
  workflow: "diagnostics";
  sourceDeviceId: string;
  battery: BatteryDiagnosticStatus | null;
  healthSuite: DeviceHealthSuiteResult | null;
  chargingWallTest: ChargingDiagnosticStatus | null;
};

export function buildDiagnosticsExport(input: {
  sourceDeviceId: string;
  battery: BatteryDiagnosticStatus | null;
  healthSuite: DeviceHealthSuiteResult | null;
  chargingWallTest: ChargingDiagnosticStatus | null;
}): DiagnosticsExport {
  return {
    schemaVersion: 2,
    generatedAtIso: new Date().toISOString(),
    workflow: "diagnostics",
    sourceDeviceId: input.sourceDeviceId,
    battery: input.battery,
    healthSuite: input.healthSuite,
    chargingWallTest: input.chargingWallTest
  };
}
