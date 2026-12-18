import type { BatteryDiagnosticStatus } from "../native/helper";
import type { DeviceHealthSuiteResult } from "./healthSuite";
import { Button } from "../ui/primitives";

type DiagnosticsActionBarProps = {
  workflowMode: "transfer" | "diagnostics" | null;
  showHealthActions?: boolean;
  deviceHealthBusy: boolean;
  sourceDeviceId: string;
  hasTransferReport: boolean;
  batterySource: BatteryDiagnosticStatus | null;
  deviceHealthSuite: DeviceHealthSuiteResult | null;
  onRunDeviceHealthSuite: () => void;
  onDownloadDeviceHealthSuite: () => void;
  onDownloadDiagnosticsJson: () => void;
  onDownloadHandoff: () => void;
  onDownloadReport: () => void;
  onResetSession: () => void;
};

export function DiagnosticsActionBar({
  workflowMode,
  showHealthActions = true,
  deviceHealthBusy,
  sourceDeviceId,
  hasTransferReport,
  batterySource,
  deviceHealthSuite,
  onRunDeviceHealthSuite,
  onDownloadDeviceHealthSuite,
  onDownloadDiagnosticsJson,
  onDownloadHandoff,
  onDownloadReport,
  onResetSession
}: DiagnosticsActionBarProps) {
  return (
    <div className="flex flex-wrap gap-2">
      {workflowMode === "diagnostics" && showHealthActions ? (
        <Button variant="secondary" onClick={onRunDeviceHealthSuite} disabled={deviceHealthBusy || !sourceDeviceId.startsWith("adb:")}>
          {deviceHealthBusy ? "Running health suite…" : "Run health suite"}
        </Button>
      ) : null}
      {workflowMode === "diagnostics" && showHealthActions ? (
        <Button variant="secondary" onClick={onDownloadDeviceHealthSuite} disabled={!deviceHealthSuite}>
          Save health report
        </Button>
      ) : null}
      {workflowMode === "diagnostics" ? (
        <Button variant="secondary" onClick={onDownloadDiagnosticsJson} disabled={!batterySource && !deviceHealthSuite}>
          Save diagnostics JSON
        </Button>
      ) : null}
      {workflowMode !== "diagnostics" ? (
        <Button variant="secondary" onClick={onDownloadHandoff} disabled={!hasTransferReport}>
          Download handoff sheet
        </Button>
      ) : null}
      {workflowMode !== "diagnostics" ? (
        <Button variant="secondary" onClick={onDownloadReport} disabled={!hasTransferReport}>
          Save report
        </Button>
      ) : null}
      <Button variant="primary" onClick={onResetSession}>
        Start over
      </Button>
    </div>
  );
}
