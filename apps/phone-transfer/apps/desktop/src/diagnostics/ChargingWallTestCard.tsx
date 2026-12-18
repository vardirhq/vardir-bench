import type { ChargingWallTestResult } from "./chargingWallTest";
import { Button } from "../ui/primitives";

type ChargingWallTestCardProps = {
  busy: boolean;
  status: ChargingWallTestResult | null;
  message: string | null;
  canRun: boolean;
  onStart: () => void;
  onMarkAwaitReconnect: () => void;
  onCapture: () => void;
  onReset: () => void;
};

function toneClass(verdict: ChargingWallTestResult["verdict"] | null): string {
  if (verdict === "pass") return "bg-emerald-100 text-emerald-800 ring-emerald-300/70";
  if (verdict === "warn") return "bg-amber-100 text-amber-800 ring-amber-300/70";
  if (verdict === "fail") return "bg-rose-100 text-rose-800 ring-rose-300/70";
  return "bg-slate-100 text-slate-700 ring-slate-300/70";
}

export function ChargingWallTestCard({ busy, status, message, canRun, onStart, onMarkAwaitReconnect, onCapture, onReset }: ChargingWallTestCardProps) {
  const phase = status?.phase ?? "idle";
  return (
    <div className="rounded-2xl bg-white/85 p-6 ring-1 ring-emerald-900/15">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm font-semibold text-stone-900">Wall charger diagnostic</div>
        <div className={["rounded-full px-3 py-1 text-xs font-semibold ring-1", toneClass(status?.verdict ?? null)].join(" ")}>
          {(status?.verdict ?? "unknown").toUpperCase()}
        </div>
      </div>
      <div className="mt-2 text-sm text-stone-700">{status?.instruction ?? "Compare charging current on PC USB vs wall charger path."}</div>
      {message ? <div className="mt-2 text-sm text-stone-600">{message}</div> : null}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">Phase</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">{phase}</div>
        </div>
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">PC sample</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">{typeof status?.pcCurrentMa === "number" ? `${status.pcCurrentMa} mA` : "—"}</div>
        </div>
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">Wall sample</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">{typeof status?.wallCurrentMa === "number" ? `${status.wallCurrentMa} mA` : "—"}</div>
        </div>
        <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
          <div className="text-[11px] font-semibold text-stone-500">Improvement</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">
            {typeof status?.deltaMa === "number" ? `+${status.deltaMa} mA` : "—"} {typeof status?.improvementPct === "number" ? `(${status.improvementPct > 0 ? "+" : ""}${status.improvementPct}%)` : ""}
          </div>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!canRun || busy} onClick={onStart}>
          Start wall test
        </Button>
        <Button variant="secondary" disabled={!canRun || busy || !status || status.phase !== "await_wall"} onClick={onMarkAwaitReconnect}>
          I switched to wall charger
        </Button>
        <Button variant="secondary" disabled={!canRun || busy || !status || status.phase === "idle" || status.phase === "completed"} onClick={onCapture}>
          Capture wall sample
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onReset}>
          Reset
        </Button>
      </div>
    </div>
  );
}
