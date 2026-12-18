import type { Dispatch, SetStateAction } from "react";
import { PiBatteryChargingVerticalFill, PiCheckCircleFill, PiHourglassHighFill, PiPlugChargingFill } from "react-icons/pi";
import type { BatteryDiagnosticStatus, ChargingDiagnosticStatus } from "../native/helper";
import { BatteryDiagnosticCard } from "../diagnostics/BatteryDiagnosticCard";
import { ChargingAutoCard } from "../diagnostics/ChargingAutoCard";
import { DiagnosticsActionBar } from "../diagnostics/DiagnosticsActionBar";
import { DiagnosticsResultsCards } from "../diagnostics/DiagnosticsResultsCards";
import type { DeviceHealthSuiteResult } from "../diagnostics/healthSuite";
import type { WizardState } from "../wizard/state";

export function DiagnosticsWorkflowContent(props: {
  step: string;
  state: WizardState;
  isTauri: boolean;
  diagnosticsTrack: "battery" | "health";
  setDiagnosticsTrack: Dispatch<SetStateAction<"battery" | "health">>;
  batteryDiagSource: BatteryDiagnosticStatus | null;
  batteryDiagMsgSource: string | null;
  batteryTargetDropSource: 3 | 5 | 10;
  batteryRunModeSource: "auto" | "force_drain" | "metadata_only";
  setBatteryRunModeSource: (mode: "auto" | "force_drain" | "metadata_only") => void;
  setBatteryRunTriggeredSource: (value: boolean) => void;
  setBatteryTargetDropSource: (drop: 3 | 5 | 10) => void;
  runBatteryDiagnostic: (which: "source" | "target", drop: 3 | 5 | 10, mode: "auto" | "force_drain" | "metadata_only") => Promise<void>;
  resetBatteryDiagnostic: (which: "source" | "target") => Promise<void>;
  effectiveContinueCheck: { ok: boolean; reason?: string };
  chargingDiagBusy: boolean;
  chargingDiag: ChargingDiagnosticStatus | null;
  chargingDiagMsg: string | null;
  startChargingDiagnostic: () => Promise<void>;
  resetChargingDiagnostic: () => Promise<void>;
  deviceHealthSuite: DeviceHealthSuiteResult | null;
  deviceHealthMsg: string | null;
  deviceHealthBusy: boolean;
  runDeviceHealthSuite: (goToResults?: boolean) => Promise<void>;
  downloadDeviceHealthSuite: () => void;
  downloadDiagnosticsJson: () => void;
  hasTransferReport: boolean;
  onDownloadHandoff: () => void;
  onDownloadReport: () => void;
  onResetSession: () => void;
}) {
  const {
    step,
    state,
    isTauri,
    diagnosticsTrack,
    setDiagnosticsTrack,
    batteryDiagSource,
    batteryDiagMsgSource,
    batteryTargetDropSource,
    batteryRunModeSource,
    setBatteryRunModeSource,
    setBatteryRunTriggeredSource,
    setBatteryTargetDropSource,
    runBatteryDiagnostic,
    resetBatteryDiagnostic,
    effectiveContinueCheck,
    chargingDiagBusy,
    chargingDiag,
    chargingDiagMsg,
    startChargingDiagnostic,
    resetChargingDiagnostic,
    deviceHealthSuite,
    deviceHealthMsg,
    deviceHealthBusy,
    runDeviceHealthSuite,
    downloadDeviceHealthSuite,
    downloadDiagnosticsJson,
    hasTransferReport,
    onDownloadHandoff,
    onDownloadReport,
    onResetSession
  } = props;

  if (step === "select") {
    return (
      <div className="space-y-6">
        <section className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(280px,0.8fr)]">
          <div className="rounded-[18px] bg-white p-5 ring-1 ring-slate-300">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-500">Diagnostics mode</div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">{diagnosticsTrack === "battery" ? "Battery intake check" : "Health and charging check"}</div>
            <div className="mt-2 max-w-[54ch] text-sm leading-6 text-slate-600">
              {diagnosticsTrack === "battery"
                ? "Run a controlled drain and reconnect flow to estimate battery condition."
                : "Run a desk-side health check and a guided charging diagnostic on the selected phone."}
            </div>
          </div>
          <div className="rounded-[18px] bg-white p-5 ring-1 ring-slate-300">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-500">Check type</div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setDiagnosticsTrack("battery")}
                className={[
                  "rounded-full px-4 py-2 text-xs font-bold uppercase tracking-[0.12em] ring-1 transition",
                  diagnosticsTrack === "battery"
                    ? "bg-blue-50 text-blue-800 ring-blue-200"
                    : "bg-white text-stone-700 ring-slate-300 hover:bg-slate-50"
                ].join(" ")}
              >
                Battery drain
              </button>
              <button
                type="button"
                onClick={() => setDiagnosticsTrack("health")}
                className={[
                  "rounded-full px-4 py-2 text-xs font-bold uppercase tracking-[0.12em] ring-1 transition",
                  diagnosticsTrack === "health"
                    ? "bg-blue-50 text-blue-800 ring-blue-200"
                    : "bg-white text-stone-700 ring-slate-300 hover:bg-slate-50"
                ].join(" ")}
              >
                Health + charging
              </button>
            </div>
          </div>
        </section>
        <div className="rounded-[18px] bg-white p-5 ring-1 ring-slate-300">
          <div className="mt-2 flex flex-wrap gap-2">
            <div className="text-sm text-stone-700">
              {diagnosticsTrack === "battery"
                ? "Battery diagnostic uses controlled drain and reconnect steps."
                : "Health checks run storage/thermal/sensors/radio scans and a separate wall-charger test."}
            </div>
          </div>
        </div>
        {diagnosticsTrack === "battery" ? (
          <>
            <BatteryDiagnosticCard
              which="source"
              workflowMode="diagnostics"
              deviceId={state.sourceDeviceId}
              connected={state.sourceStatus === "connected"}
              ready={state.sourceHelperReady}
              status={batteryDiagSource}
              message={batteryDiagMsgSource}
              selectedTargetDrop={batteryTargetDropSource}
              selectedRunMode={batteryRunModeSource}
              onRunModeChange={(mode) => {
                setBatteryRunModeSource(mode);
                setBatteryRunTriggeredSource(false);
              }}
              onTargetDropChange={setBatteryTargetDropSource}
              onStart={(drop, mode) => void runBatteryDiagnostic("source", drop, mode)}
              onReset={() => void resetBatteryDiagnostic("source")}
            />
            <div className="rounded-[18px] bg-slate-50 px-5 py-4 text-sm text-stone-700 ring-1 ring-slate-200">
              {effectiveContinueCheck.ok ? "Battery test complete and phone reconnected. Moving to results automatically." : effectiveContinueCheck.reason}
            </div>
          </>
        ) : (
          <ChargingAutoCard
            busy={chargingDiagBusy}
            status={chargingDiag}
            message={chargingDiagMsg}
            canRun={isTauri && state.sourceDeviceId.startsWith("adb:") && state.sourceStatus === "connected"}
            onStart={() => void startChargingDiagnostic()}
            onReset={() => void resetChargingDiagnostic()}
          />
        )}
      </div>
    );
  }

  if (step === "progress") {
    if (diagnosticsTrack === "battery") {
      const d = batteryDiagSource;
      const phase = d?.phase ?? "idle";
      const panelState =
        phase === "await_disconnect"
          ? {
              title: "Unplug To Begin",
              subtitle: "Disconnect USB on the phone to start active battery drain.",
              tone: "bg-amber-50 text-amber-900 ring-amber-200",
              icon: <PiPlugChargingFill size={22} />,
              chip: "Waiting for unplug"
            }
          : phase === "draining"
            ? {
                title: "Drain Test Running",
                subtitle: `Drop ${d?.dropPct ?? 0}% / ${d?.targetDropPct ?? 5}%. Keep the helper screen open and the phone active.`,
                tone: "bg-orange-50 text-orange-900 ring-orange-200",
                icon: <PiBatteryChargingVerticalFill size={22} />,
                chip: "Draining"
              }
            : phase === "completed" && !d?.usbConnected
              ? {
                  title: "Reconnect To Finish",
                  subtitle: "Target drop reached. Reconnect USB so desktop can finalize the result.",
                  tone: "bg-teal-50 text-teal-900 ring-teal-200",
                  icon: <PiPlugChargingFill size={22} />,
                  chip: "Waiting for reconnect"
                }
              : phase === "completed" && d?.usbConnected
                ? {
                    title: "Finalizing Results",
                    subtitle: "Phone reconnected. Finishing up now.",
                    tone: "bg-emerald-50 text-emerald-900 ring-emerald-200",
                    icon: <PiCheckCircleFill size={22} />,
                    chip: "Almost done"
                  }
                : {
                    title: "Waiting",
                    subtitle: "Reading battery-test status from the phone.",
                    tone: "bg-slate-100 text-slate-800 ring-slate-300/70",
                    icon: <PiHourglassHighFill size={22} />,
                    chip: "Syncing"
                  };
      return (
        <div className="grid min-h-[52vh] place-items-center">
          <div className="w-full max-w-2xl rounded-[22px] bg-white p-8 text-center ring-1 ring-slate-300 shadow-sm">
            <div className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-slate-100 ring-1 ring-slate-300 text-slate-700">
              {panelState.icon}
            </div>
            <div className={`mt-6 inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.1em] ring-1 ${panelState.tone}`}>
              {panelState.chip}
            </div>
            <div className="mt-4 text-3xl font-semibold tracking-tight text-stone-900">{panelState.title}</div>
            <div className="mx-auto mt-3 max-w-[44ch] text-sm leading-6 text-stone-600">{panelState.subtitle}</div>
            <div className="mt-6 inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ring-1 bg-white text-stone-700 ring-slate-300">
              {d?.instruction ?? "Keep this window open."}
            </div>
            <div className="mx-auto mt-6 grid max-w-[520px] gap-2 sm:grid-cols-3">
              <div className="rounded-xl bg-slate-50 px-3 py-2 text-left ring-1 ring-slate-200">
                <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">USB</div>
                <div className="mt-1 text-sm font-semibold text-slate-900">{d?.usbConnected ? "Connected" : "Disconnected"}</div>
              </div>
              <div className="rounded-xl bg-slate-50 px-3 py-2 text-left ring-1 ring-slate-200">
                <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Drop</div>
                <div className="mt-1 text-sm font-semibold text-slate-900">
                  {d?.dropPct ?? 0}% / {d?.targetDropPct ?? 5}%
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 px-3 py-2 text-left ring-1 ring-slate-200">
                <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Battery</div>
                <div className="mt-1 text-sm font-semibold text-slate-900">{d?.currentBatteryPct ?? "—"}%</div>
              </div>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="grid min-h-[52vh] place-items-center">
        <div className="w-full max-w-5xl">
          <ChargingAutoCard
            busy={chargingDiagBusy}
            status={chargingDiag}
            message={chargingDiagMsg}
            canRun={isTauri && state.sourceDeviceId.startsWith("adb:") && state.sourceStatus === "connected"}
            onStart={() => void startChargingDiagnostic()}
            onReset={() => void resetChargingDiagnostic()}
          />
        </div>
      </div>
    );
  }

  if (step === "results") {
    return (
      <div className="space-y-6">
        <section className="rounded-[18px] bg-white p-5 ring-1 ring-slate-300">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-500">Diagnostics results</div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">Review the check outcome</div>
          <div className="mt-2 max-w-[54ch] text-sm leading-6 text-slate-600">Use the summary below with the customer first, then save exports or run follow-up checks if the desk needs them.</div>
        </section>
        <DiagnosticsResultsCards
          battery={batteryDiagSource}
          deviceHealthSuite={deviceHealthSuite}
          deviceHealthMsg={deviceHealthMsg}
          showBattery={diagnosticsTrack === "battery"}
          showHealthSuite={false}
        />
        {diagnosticsTrack === "health" ? (
          <ChargingAutoCard
            busy={chargingDiagBusy}
            status={chargingDiag}
            message={chargingDiagMsg}
            canRun={isTauri && state.sourceDeviceId.startsWith("adb:") && state.sourceStatus === "connected"}
            onStart={() => void startChargingDiagnostic()}
            onReset={() => void resetChargingDiagnostic()}
          />
        ) : null}
        <DiagnosticsActionBar
          workflowMode="diagnostics"
          showHealthActions={false}
          deviceHealthBusy={deviceHealthBusy}
          sourceDeviceId={state.sourceDeviceId}
          hasTransferReport={hasTransferReport}
          batterySource={batteryDiagSource}
          deviceHealthSuite={deviceHealthSuite}
          onRunDeviceHealthSuite={runDeviceHealthSuite}
          onDownloadDeviceHealthSuite={downloadDeviceHealthSuite}
          onDownloadDiagnosticsJson={downloadDiagnosticsJson}
          onDownloadHandoff={onDownloadHandoff}
          onDownloadReport={onDownloadReport}
          onResetSession={onResetSession}
        />
      </div>
    );
  }

  return null;
}
