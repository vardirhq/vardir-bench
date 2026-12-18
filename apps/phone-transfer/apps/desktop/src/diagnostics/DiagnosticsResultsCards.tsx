import type { BatteryDiagnosticStatus } from "../native/helper";
import type { DeviceHealthSuiteResult, HealthModuleStatus } from "./healthSuite";

type DiagnosticsResultsCardsProps = {
  battery: BatteryDiagnosticStatus | null;
  deviceHealthSuite: DeviceHealthSuiteResult | null;
  deviceHealthMsg: string | null;
  showBattery?: boolean;
  showHealthSuite?: boolean;
};

function dataSourceLabel(battery: BatteryDiagnosticStatus | null): string {
  const vendorAvailable = !!battery && (typeof battery.vendorHealthPct === "number" || typeof battery.vendorFullChargeMah === "number");
  const empiricalAvailable = !!battery && (typeof battery.estimatedHealthPct === "number" || battery.phase === "completed");
  if (vendorAvailable && empiricalAvailable) return "Mixed (vendor + drain)";
  if (vendorAvailable) return "Vendor metadata";
  if (empiricalAvailable) return "Empirical drain test";
  return "Unknown";
}

function statusToneClass(status: HealthModuleStatus): string {
  if (status === "pass") return "bg-emerald-100 text-emerald-800 ring-emerald-300/70";
  if (status === "warn") return "bg-amber-100 text-amber-800 ring-amber-300/70";
  if (status === "fail") return "bg-rose-100 text-rose-800 ring-rose-300/70";
  return "bg-slate-100 text-slate-700 ring-slate-300/70";
}

export function DiagnosticsResultsCards({
  battery,
  deviceHealthSuite,
  deviceHealthMsg,
  showBattery = true,
  showHealthSuite = true
}: DiagnosticsResultsCardsProps) {
  return (
    <>
      {showBattery ? (
        <div className="rounded-2xl bg-white/85 p-6 ring-1 ring-emerald-900/15">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm font-semibold text-stone-900">Battery diagnostic result</div>
            <div className="rounded-full bg-stone-100 px-3 py-1 text-xs font-semibold text-stone-700 ring-1 ring-emerald-900/10">Data source: {dataSourceLabel(battery)}</div>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">Phase</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{battery?.phase ?? "idle"}</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">Start battery</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{battery?.startBatteryPct ?? "—"}%</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">End battery</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{battery?.endBatteryPct ?? battery?.currentBatteryPct ?? "—"}%</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">Drop</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">
                {battery?.dropPct ?? 0}% / {battery?.targetDropPct ?? 5}%
              </div>
            </div>
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">Estimated health</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{typeof battery?.estimatedHealthPct === "number" ? `${battery.estimatedHealthPct.toFixed(1)}%` : "—"}</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">Vendor health</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{typeof battery?.vendorHealthPct === "number" ? `${battery.vendorHealthPct.toFixed(1)}%` : "—"}</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">Design capacity</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{typeof battery?.designCapacityMah === "number" ? `${Math.round(battery.designCapacityMah)} mAh` : "—"}</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">Vendor design</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{typeof battery?.vendorDesignCapacityMah === "number" ? `${Math.round(battery.vendorDesignCapacityMah)} mAh` : "—"}</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">Estimated FCC</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{typeof battery?.estimatedFullChargeMah === "number" ? `${Math.round(battery.estimatedFullChargeMah)} mAh` : "—"}</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">Vendor FCC</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{typeof battery?.vendorFullChargeMah === "number" ? `${Math.round(battery.vendorFullChargeMah)} mAh` : "—"}</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">Cycle count</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{typeof battery?.cycleCount === "number" ? battery.cycleCount : "—"}</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">Confidence</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{battery?.healthConfidence ?? "—"}</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
              <div className="text-[11px] font-semibold text-stone-500">Health method</div>
              <div className="mt-1 text-sm font-semibold text-stone-900">{battery?.healthMethod ?? "—"}</div>
            </div>
          </div>
          <div className="mt-4 text-sm text-stone-700">{battery?.instruction ?? "No diagnostic data received yet."}</div>
        </div>
      ) : null}
      {showHealthSuite ? (
      <div className="rounded-2xl bg-white/85 p-6 ring-1 ring-emerald-900/15">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-semibold text-stone-900">Device health suite</div>
          {deviceHealthSuite ? (
            <div className={["rounded-full px-3 py-1 text-xs font-semibold ring-1", statusToneClass(deviceHealthSuite.overall)].join(" ")}>
              {deviceHealthSuite.overall.toUpperCase()}
            </div>
          ) : null}
        </div>
        <div className="mt-2 text-sm text-stone-600">Storage pressure, thermal snapshot, charge sample, USB link stability, sensor snapshot, and radio connectivity.</div>
        {deviceHealthMsg ? <div className="mt-3 text-sm text-stone-700">{deviceHealthMsg}</div> : null}
        {deviceHealthSuite ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {deviceHealthSuite.modules.map((module) => (
              <div key={module.key} className="rounded-xl bg-stone-100 px-4 py-3 ring-1 ring-emerald-900/10">
                <div className="flex items-center justify-between gap-3">
                  <div className="text-sm font-semibold text-stone-900">{module.label}</div>
                  <div className={["rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1", statusToneClass(module.status)].join(" ")}>{module.status.toUpperCase()}</div>
                </div>
                <div className="mt-1 text-xs text-stone-600">{module.detail}</div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      ) : null}
    </>
  );
}
