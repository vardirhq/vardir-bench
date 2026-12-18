import type { BatteryDiagnosticStatus } from "../native/helper";
import { Button } from "../ui/primitives";

type BatteryRunMode = "auto" | "force_drain" | "metadata_only";

type BatteryDiagnosticCardProps = {
  which: "source" | "target";
  workflowMode: "transfer" | "diagnostics" | null;
  deviceId: string;
  connected: boolean;
  ready: boolean;
  status: BatteryDiagnosticStatus | null;
  message: string | null;
  selectedTargetDrop: 3 | 5 | 10;
  selectedRunMode: BatteryRunMode;
  onRunModeChange: (mode: BatteryRunMode) => void;
  onTargetDropChange: (drop: 3 | 5 | 10) => void;
  onStart: (drop: 3 | 5 | 10, mode: BatteryRunMode) => void;
  onReset: () => void;
};

export function BatteryDiagnosticCard(props: BatteryDiagnosticCardProps) {
  const {
    which,
    workflowMode,
    deviceId,
    connected,
    ready,
    status,
    message,
    selectedTargetDrop,
    selectedRunMode,
    onRunModeChange,
    onTargetDropChange,
    onStart,
    onReset
  } = props;

  const diagnosticsSingleDevice = workflowMode === "diagnostics" && which === "source";
  const canRun = deviceId.startsWith("adb:") && connected && (diagnosticsSingleDevice || ready);
  const label = which === "source" ? "Source" : "Target";

  const observedRatePctPerMin = (() => {
    const startedAt = status?.startedAtMs ?? null;
    const drop = status?.dropPct ?? 0;
    if (!startedAt || drop <= 0) return null;
    const elapsedMin = Math.max(0.1, (Date.now() - startedAt) / 60_000);
    return drop / elapsedMin;
  })();

  const estimateMinutes = (pct: number) => {
    if (observedRatePctPerMin === null) return null;
    const rate = Math.max(0.05, observedRatePctPerMin);
    return Math.max(1, Math.round(pct / rate));
  };

  return (
    <div className="rounded-2xl bg-white/82 p-5 ring-1 ring-emerald-900/15 backdrop-blur-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-stone-900">{label} battery diagnostic</div>
          <div className="mt-1 text-sm text-stone-600">
            {status?.instruction ??
              (!deviceId.startsWith("adb:")
                ? "Select an ADB phone to run diagnostics."
                : !connected
                  ? "Phone must be connected."
                  : !ready
                    ? diagnosticsSingleDevice
                      ? "Helper link is checking. You can still try Start test."
                      : "Finish helper setup first."
                    : "Ready to start.")}
          </div>
        </div>
        <div className="rounded-full bg-stone-100 px-3 py-1 text-xs font-semibold text-stone-700 ring-1 ring-emerald-900/10">{status?.phase ?? "idle"}</div>
      </div>
      {status ? (
        <div className="mt-3 grid gap-2 sm:grid-cols-3 text-xs text-stone-600">
          <div className="rounded-xl bg-stone-100 px-3 py-2 ring-1 ring-emerald-900/10">Start: {status.startBatteryPct ?? "—"}%</div>
          <div className="rounded-xl bg-stone-100 px-3 py-2 ring-1 ring-emerald-900/10">Current: {status.currentBatteryPct ?? "—"}%</div>
          <div className="rounded-xl bg-stone-100 px-3 py-2 ring-1 ring-emerald-900/10">Drop: {status.dropPct ?? 0}% / {status.targetDropPct ?? 5}%</div>
          <div className="rounded-xl bg-stone-100 px-3 py-2 ring-1 ring-emerald-900/10">Health: {typeof status.estimatedHealthPct === "number" ? `${status.estimatedHealthPct.toFixed(1)}%` : "—"}</div>
          <div className="rounded-xl bg-stone-100 px-3 py-2 ring-1 ring-emerald-900/10">Vendor health: {typeof status.vendorHealthPct === "number" ? `${status.vendorHealthPct.toFixed(1)}%` : "—"}</div>
          <div className="rounded-xl bg-stone-100 px-3 py-2 ring-1 ring-emerald-900/10">Design: {typeof status.designCapacityMah === "number" ? `${Math.round(status.designCapacityMah)} mAh` : "—"}</div>
          <div className="rounded-xl bg-stone-100 px-3 py-2 ring-1 ring-emerald-900/10">Vendor FCC: {typeof status.vendorFullChargeMah === "number" ? `${Math.round(status.vendorFullChargeMah)} mAh` : "—"}</div>
          <div className="rounded-xl bg-stone-100 px-3 py-2 ring-1 ring-emerald-900/10">FCC est: {typeof status.estimatedFullChargeMah === "number" ? `${Math.round(status.estimatedFullChargeMah)} mAh` : "—"}</div>
          <div className="rounded-xl bg-stone-100 px-3 py-2 ring-1 ring-emerald-900/10">Cycles: {typeof status.cycleCount === "number" ? status.cycleCount : "—"}</div>
          <div className="rounded-xl bg-stone-100 px-3 py-2 ring-1 ring-emerald-900/10">Method: {status.healthMethod ?? "—"}</div>
        </div>
      ) : null}
      <div className="mt-3 rounded-xl bg-stone-100 px-3 py-3 text-xs text-stone-700 ring-1 ring-emerald-900/10">
        <div className="font-semibold text-stone-900">Run mode</div>
        <div className="mt-1">`Auto` uses vendor metadata instantly when available. `Force drain` always runs discharge. `Metadata only` never drains.</div>
        <div className="mt-2 flex flex-wrap gap-2">
          {([
            { key: "auto", label: "Auto" },
            { key: "force_drain", label: "Force drain" },
            { key: "metadata_only", label: "Metadata only" }
          ] as const).map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => onRunModeChange(opt.key)}
              className={[
                "rounded-full px-3 py-1 text-xs font-semibold ring-1 transition",
                selectedRunMode === opt.key ? "bg-emerald-50 text-emerald-800 ring-emerald-300" : "bg-white text-stone-700 ring-emerald-900/15 hover:ring-emerald-300"
              ].join(" ")}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3 rounded-xl bg-stone-100 px-3 py-3 text-xs text-stone-700 ring-1 ring-emerald-900/10">
        <div className="font-semibold text-stone-900">Target drop</div>
        <div className="mt-1">Higher drop gives better accuracy. 10% is best for health confidence.</div>
        <div className="mt-2 flex flex-wrap gap-2">
          {([3, 5, 10] as const).map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => onTargetDropChange(pct)}
              className={[
                "rounded-full px-3 py-1 text-xs font-semibold ring-1 transition",
                selectedTargetDrop === pct ? "bg-emerald-50 text-emerald-800 ring-emerald-300" : "bg-white text-stone-700 ring-emerald-900/15 hover:ring-emerald-300"
              ].join(" ")}
            >
              {pct}% {(() => {
                const etaMin = estimateMinutes(pct);
                return etaMin === null ? "(ETA pending)" : `(~${etaMin}m)`;
              })()} {pct === 3 ? "fast" : pct === 5 ? "balanced" : "accurate"}
            </button>
          ))}
        </div>
      </div>
      {message ? <div className="mt-3 text-xs text-stone-600">{message}</div> : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!canRun} onClick={() => onStart(selectedTargetDrop, selectedRunMode)}>
          Start test
        </Button>
        <Button variant="secondary" disabled={!canRun} onClick={onReset}>
          Reset
        </Button>
      </div>
    </div>
  );
}
