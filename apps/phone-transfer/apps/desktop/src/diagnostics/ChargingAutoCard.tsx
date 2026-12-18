import type { ChargingDiagnosticStatus } from "../native/helper";
import { Button } from "../ui/primitives";

type ChargingAutoCardProps = {
  status: ChargingDiagnosticStatus | null;
  busy: boolean;
  message: string | null;
  canRun: boolean;
  onStart: () => void;
  onReset: () => void;
};

function toneClass(verdict: string | null | undefined): string {
  if (verdict === "pass") return "bg-emerald-100 text-emerald-800 ring-emerald-300/70";
  if (verdict === "warn") return "bg-amber-100 text-amber-800 ring-amber-300/70";
  if (verdict === "fail") return "bg-rose-100 text-rose-800 ring-rose-300/70";
  return "bg-slate-100 text-slate-700 ring-slate-300/70";
}

export function ChargingAutoCard({ status, busy, message, canRun, onStart, onReset }: ChargingAutoCardProps) {
  return (
    <div className="rounded-2xl bg-white/85 p-6 ring-1 ring-emerald-900/15">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-stone-900">Automated charging diagnostic</div>
          <div className="mt-1 text-sm text-stone-600">One click start. Then only cable actions: unplug, wall charge, unplug, reconnect.</div>
        </div>
        <div className={["rounded-full px-3 py-1 text-xs font-semibold ring-1", toneClass(status?.verdict)].join(" ")}>
          {(status?.verdict ?? "unknown").toUpperCase()}
        </div>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">Phase</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">{status?.phase ?? "idle"}</div>
        </div>
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">Power source</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">{status?.powerSource ?? "unknown"}</div>
        </div>
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">PC sample</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">{typeof status?.pcCurrentMa === "number" ? `${status.pcCurrentMa} mA` : "—"}</div>
        </div>
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">Wall sample</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">{typeof status?.wallCurrentMa === "number" ? `${status.wallCurrentMa} mA` : "—"}</div>
        </div>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">Delta (wall - PC)</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">{typeof status?.deltaMa === "number" ? `${status.deltaMa > 0 ? "+" : ""}${status.deltaMa} mA` : "—"}</div>
        </div>
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">Improvement</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">{typeof status?.improvementPct === "number" ? `${status.improvementPct > 0 ? "+" : ""}${status.improvementPct}%` : "—"}</div>
        </div>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">Stability</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">{status?.stabilityScore?.toUpperCase() ?? "—"}</div>
          <div className="mt-1 text-xs text-stone-600">
            {typeof status?.wallCurrentStdDevMa === "number" ? `StdDev ${status.wallCurrentStdDevMa} mA` : "No current spread data"}
            {typeof status?.wallDropEvents === "number" ? ` • Drops ${status.wallDropEvents}` : ""}
          </div>
        </div>
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">Thermal</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">{status?.thermalStatus?.toUpperCase() ?? "—"}</div>
          <div className="mt-1 text-xs text-stone-600">
            {typeof status?.tempDeltaC === "number" ? `Δ ${status.tempDeltaC.toFixed(1)}C` : "No temp delta"}
            {typeof status?.tempEndC === "number" ? ` • End ${status.tempEndC.toFixed(1)}C` : ""}
            {status?.thermalThrottleLikely ? " • Throttle likely" : ""}
          </div>
        </div>
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">Est. gain / 10 min</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">{typeof status?.estimatedGainPctPer10Min === "number" ? `${status.estimatedGainPctPer10Min.toFixed(2)}%` : "—"}</div>
          <div className="mt-1 text-xs text-stone-600">{typeof status?.wallSampleCount === "number" ? `${status.wallSampleCount} samples` : "No sample count"}</div>
        </div>
      </div>
      <div className="mt-3 text-sm text-stone-700">{status?.instruction ?? "Start charging diagnostic to begin guided flow."}</div>
      <div className="mt-1 text-xs text-stone-600">
        {status?.verdict === "unknown"
          ? "If verdict stays UNKNOWN, this phone likely does not expose reliable charge-current sensors."
          : "PASS means strong wall-charger gain over PC USB; WARN means modest gain; FAIL means weak/no gain."}
      </div>
      {message ? <div className="mt-2 text-sm text-stone-600">{message}</div> : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!canRun || busy || !!status?.active} onClick={onStart}>
          {busy ? "Starting…" : "Start test"}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onReset}>
          Reset
        </Button>
      </div>
    </div>
  );
}
