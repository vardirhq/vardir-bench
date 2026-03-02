import { useEffect, useState, type ReactNode } from "react";
import type { CloneSetupProbeResult, CloneTaskKey, DeviceInfo, DeviceSlot, PermissionKey, TransferLog, TransferReport } from "../model/types";
import type { IosBackendStatus, IosFirmwareStage, IosScanResult } from "../native/ios";
import { PiHeartbeatBold, PiPhoneCallBold } from "react-icons/pi";
import { PiBatteryChargingVerticalFill, PiGaugeBold } from "react-icons/pi";
import { AnimatePresence, motion } from "framer-motion";
import { PhoneIcon, SmartphoneIllustration } from "../ui/icons";
import { Badge, Button, Dot, InlineStat, Progress } from "../ui/primitives";
import type { Action, WizardState } from "./state";

export function StepList({
  steps,
  currentIndex,
  onStepClick
}: {
  steps: ReadonlyArray<{ label: string }>;
  currentIndex: number;
  onStepClick?: (index: number) => void;
}) {
  return (
    <nav className="rounded-[28px] bg-[linear-gradient(165deg,rgba(255,255,255,0.96),rgba(240,249,255,0.82))] p-3 sm:p-4 ring-1 ring-slate-300/65 shadow-[0_28px_55px_-42px_rgba(15,23,42,0.75)] backdrop-blur-sm">
      <div className="px-2 pb-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-500">Journey</div>
      <ol className="space-y-1">
        {steps.map((s, i) => {
          const done = i < currentIndex;
          const current = i === currentIndex;
          const clickable = !!onStepClick && i <= currentIndex;
          return (
            <li key={s.label}>
              <button
                type="button"
                disabled={!clickable}
                onClick={() => onStepClick?.(i)}
                className={[
                  "flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition",
                  current ? "bg-gradient-to-r from-cyan-50 to-emerald-50 ring-1 ring-cyan-300/70 shadow-[0_10px_24px_-20px_rgba(6,182,212,0.8)]" : "hover:bg-white/90",
                  clickable ? "" : "cursor-not-allowed opacity-60 hover:bg-transparent"
                ].join(" ")}
                aria-current={current ? "step" : undefined}
              >
                <span
                  className={[
                    "grid h-8 w-8 shrink-0 place-items-center rounded-full border text-sm font-extrabold",
                    current
                        ? "border-cyan-300 bg-white text-slate-900"
                        : done
                        ? "border-emerald-300/70 bg-emerald-50 text-emerald-700"
                        : "border-slate-300/70 bg-white text-slate-600"
                  ].join(" ")}
                  aria-hidden="true"
                >
                  {done ? "✓" : i + 1}
                </span>
                <span className="block min-w-0 text-base font-bold tracking-tight text-slate-800">{s.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function WelcomeScreen({
  selectedMode,
  iosToolsReady,
  iosSummaryLabel,
  onOpenIosFlow,
  onChooseTransferMenu,
  onStartTransfer,
  onChooseDiagnostics,
  onChooseDiagnosticsTrack
}: {
  selectedMode: "transfer" | "diagnostics" | null;
  iosToolsReady: boolean;
  iosSummaryLabel: string;
  onOpenIosFlow: (flow: "pick" | "clone" | "backup_restore" | "firmware" | "readiness") => void;
  onChooseTransferMenu: () => void;
  onStartTransfer: () => void;
  onChooseDiagnostics: () => void;
  onChooseDiagnosticsTrack: (track: "battery" | "health") => void;
}) {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-3">
      <section className="relative overflow-hidden rounded-3xl bg-[linear-gradient(135deg,rgba(11,32,52,0.94),rgba(18,85,96,0.92)52%,rgba(11,63,52,0.9))] p-5 text-white ring-1 ring-cyan-900/35 shadow-[0_32px_64px_-44px_rgba(2,12,27,0.9)]">
        <div className="pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full bg-cyan-300/35 blur-2xl" />
        <div className="pointer-events-none absolute -left-8 -bottom-10 h-28 w-28 rounded-full bg-emerald-300/25 blur-2xl" />
        <div className="relative">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-cyan-100/90">Phone Transfer Assistant</div>
          <h2 className="mt-1 text-2xl font-extrabold tracking-tight">Choose workflow</h2>
          <p className="mt-1 text-sm text-cyan-100/85">Transfer for migration, Diagnostics for checks first.</p>
        </div>
      </section>

      <section className="grid items-start gap-3 sm:grid-cols-2">
        <div
          className={[
            "group relative overflow-hidden rounded-3xl p-5 text-left ring-1 transition duration-200",
            selectedMode === "transfer"
              ? "bg-[linear-gradient(165deg,rgba(240,253,250,0.98),rgba(224,242,254,0.94))] ring-cyan-400 shadow-[0_24px_44px_-30px_rgba(14,116,144,0.75)]"
              : "bg-[linear-gradient(165deg,rgba(255,255,255,0.95),rgba(236,253,245,0.76))] ring-slate-300/70 shadow-[0_16px_34px_-26px_rgba(15,23,42,0.6)] hover:-translate-y-0.5 hover:ring-cyan-300"
          ].join(" ")}
        >
          <div className="pointer-events-none absolute -right-8 -top-8 h-20 w-20 rounded-full bg-cyan-200/45 blur-2xl transition group-hover:bg-cyan-300/55" />
          <button type="button" onClick={onChooseTransferMenu} className="w-full text-left" aria-expanded={selectedMode === "transfer"}>
            <div className="flex items-start justify-between gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200/80">
                <PiPhoneCallBold size={20} />
              </span>
              <span className={["grid h-6 w-6 place-items-center rounded-full text-xs font-black", selectedMode === "transfer" ? "bg-cyan-600 text-white" : "bg-slate-100 text-slate-400"].join(" ")}>
                {selectedMode === "transfer" ? "✓" : ""}
              </span>
            </div>
            <div className="mt-4 text-lg font-bold text-slate-900">Transfer</div>
            <div className="mt-1 text-sm text-slate-600">Guided source-to-target migration flow.</div>
          </button>
          <AnimatePresence initial={false}>
            {selectedMode === "transfer" ? (
              <motion.div
                key="transfer-options-inline"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                className="mt-4 border-t border-cyan-200/80 pt-3"
              >
                <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-cyan-700">Transfer Options</div>
                <div className="mt-2 grid gap-2">
                  <button
                    type="button"
                    onClick={onStartTransfer}
                    className="rounded-xl bg-white/92 px-4 py-3 text-left ring-1 ring-cyan-200/80 transition hover:-translate-y-0.5 hover:ring-cyan-300"
                  >
                    <div className="text-sm font-semibold text-slate-900">Android Phone Transfer</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenIosFlow("clone")}
                    className="rounded-xl bg-white/92 px-4 py-3 text-left ring-1 ring-cyan-200/80 transition hover:-translate-y-0.5 hover:ring-cyan-300"
                  >
                    <div className="text-sm font-semibold text-slate-900">iOS to iOS Clone</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenIosFlow("backup_restore")}
                    className="rounded-xl bg-white/92 px-4 py-3 text-left ring-1 ring-cyan-200/80 transition hover:-translate-y-0.5 hover:ring-cyan-300"
                  >
                    <div className="text-sm font-semibold text-slate-900">iOS Backup & Restore</div>
                  </button>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>

        <div
          className={[
            "relative overflow-hidden rounded-3xl bg-white/95 p-5 text-left ring-1 transition duration-200",
            selectedMode === "diagnostics"
              ? "bg-[linear-gradient(165deg,rgba(255,247,237,0.98),rgba(255,237,213,0.94))] ring-orange-300 shadow-[0_24px_44px_-30px_rgba(194,65,12,0.72)]"
              : "bg-[linear-gradient(165deg,rgba(255,255,255,0.95),rgba(255,247,237,0.78))] ring-slate-300/70 shadow-[0_16px_34px_-26px_rgba(15,23,42,0.6)]"
          ].join(" ")}
        >
          <div className="pointer-events-none absolute -right-8 -top-8 h-20 w-20 rounded-full bg-orange-200/45 blur-2xl" />
          <button type="button" onClick={onChooseDiagnostics} className="w-full text-left" aria-expanded={selectedMode === "diagnostics"}>
            <div className="flex items-start justify-between gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-orange-50 text-orange-700 ring-1 ring-orange-200/80">
                <PiHeartbeatBold size={20} />
              </span>
              <span className={["grid h-6 w-6 place-items-center rounded-full text-xs font-black", selectedMode === "diagnostics" ? "bg-orange-600 text-white" : "bg-slate-100 text-slate-400"].join(" ")}>
                {selectedMode === "diagnostics" ? "✓" : ""}
              </span>
            </div>
            <div className="mt-4 text-lg font-bold text-slate-900">Diagnostics</div>
            <div className="mt-1 text-sm text-slate-600">Battery and charging checks first.</div>
          </button>
          <AnimatePresence initial={false}>
            {selectedMode === "diagnostics" ? (
              <motion.div
                key="diag-track-inline"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                className="mt-4 border-t border-orange-200/80 pt-3"
              >
                <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-orange-700">Diagnostic Track</div>
                <div className="mt-2 grid gap-2">
                  <button
                    type="button"
                    onClick={() => onChooseDiagnosticsTrack("battery")}
                    className="rounded-xl bg-white/92 px-4 py-3 text-left ring-1 ring-orange-200/80 transition hover:-translate-y-0.5 hover:ring-orange-300"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">Battery Drain Test</span>
                      <PiBatteryChargingVerticalFill size={16} className="text-orange-700" />
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onChooseDiagnosticsTrack("health")}
                    className="rounded-xl bg-white/92 px-4 py-3 text-left ring-1 ring-orange-200/80 transition hover:-translate-y-0.5 hover:ring-orange-300"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">Charging Check</span>
                      <PiGaugeBold size={16} className="text-orange-700" />
                    </div>
                  </button>
                </div>
                <div className="mt-3 border-t border-orange-200/80 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-orange-700">iOS Utilities</div>
                    <div className="text-[10px] font-semibold text-slate-500">{iosSummaryLabel}</div>
                  </div>
                  <div className="mt-2 grid gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenIosFlow("readiness")}
                      className="rounded-xl bg-white/92 px-4 py-3 text-left ring-1 ring-orange-200/80 transition hover:-translate-y-0.5 hover:ring-orange-300"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">iOS Readiness</span>
                        <span className={["inline-block h-2 w-2 rounded-full", iosToolsReady ? "bg-emerald-500" : "bg-amber-500"].join(" ")} />
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenIosFlow("firmware")}
                      className="rounded-xl bg-white/92 px-4 py-3 text-left ring-1 ring-orange-200/80 transition hover:-translate-y-0.5 hover:ring-orange-300"
                    >
                      <div className="text-sm font-semibold text-slate-900">iOS Update & Repair</div>
                    </button>
                  </div>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </section>
    </div>
  );
}

export function IosToolsPage({
  initialFlow,
  iosBackend,
  iosScanData,
  iosShowRawOutput,
  iosLastScanAt,
  iosMockEnabled,
  iosActionMsg,
  iosOperationProgress,
  onPairIosDevice,
  onBackupIosDevice,
  onRestoreFromBackupIosDevice,
  onUpdateIosDevice,
  onRestoreIosDevice,
  onBack
}: {
  initialFlow?: "pick" | "clone" | "backup_restore" | "firmware" | "readiness";
  iosBackend: IosBackendStatus | null;
  iosScanData: IosScanResult | null;
  iosShowRawOutput: boolean;
  iosLastScanAt: number | null;
  iosMockEnabled: boolean;
  iosActionMsg: string | null;
  iosOperationProgress: {
    operation: string;
    status: "running" | "completed" | "failed";
    stages: IosFirmwareStage[];
    currentStage: string | null;
    updatedAt: number;
  } | null;
  onPairIosDevice: (udid: string) => void;
  onBackupIosDevice: (udid: string) => void;
  onRestoreFromBackupIosDevice: (udid: string) => void;
  onUpdateIosDevice: (udid: string) => void;
  onRestoreIosDevice: (udid: string) => void;
  onBack: () => void;
}) {
  type IosFlow = "pick" | "clone" | "backup_restore" | "firmware" | "readiness";
  const [flow, setFlow] = useState<IosFlow>(initialFlow ?? "pick");
  const [step, setStep] = useState(0);
  const [cloneSourceUdid, setCloneSourceUdid] = useState<string>("");
  const [cloneTargetUdid, setCloneTargetUdid] = useState<string>("");
  const [cloneAction, setCloneAction] = useState<"backup_source" | "update_target" | "restore_target" | null>(null);
  const [backupDeviceUdid, setBackupDeviceUdid] = useState<string>("");
  const [backupRestoreAction, setBackupRestoreAction] = useState<"backup" | "restore" | null>(null);
  const [firmwareDeviceUdid, setFirmwareDeviceUdid] = useState<string>("");
  const [firmwareAction, setFirmwareAction] = useState<"update" | "wipe_restore" | null>(null);
  const iosDevices = iosScanData?.devices ?? [];
  const iosReadyCount = iosDevices.filter((d) => d.state === "ready").length;
  const readyDevices = iosDevices.filter((d) => d.state === "ready");
  const cloneSource = readyDevices.find((d) => d.udid === cloneSourceUdid) ?? null;
  const cloneTargets = readyDevices.filter((d) => d.udid !== cloneSourceUdid);
  const cloneTarget = cloneTargets.find((d) => d.udid === cloneTargetUdid) ?? null;
  const backupDevice = readyDevices.find((d) => d.udid === backupDeviceUdid) ?? null;
  const firmwareDevice = iosDevices.find((d) => d.udid === firmwareDeviceUdid) ?? null;
  const startFlow = (nextFlow: Exclude<IosFlow, "pick">) => {
    setFlow(nextFlow);
    setStep(0);
    if (nextFlow !== "clone") setCloneAction(null);
    if (nextFlow !== "backup_restore") setBackupRestoreAction(null);
    if (nextFlow !== "firmware") setFirmwareAction(null);
  };
  const backToFlowPicker = () => {
    setFlow("pick");
    setStep(0);
  };
  useEffect(() => {
    setFlow(initialFlow ?? "pick");
    setStep(0);
  }, [initialFlow]);
  const flowSteps: Record<Exclude<IosFlow, "pick">, string[]> = {
    clone: ["Devices", "Action", "Progress", "Result"],
    backup_restore: ["Device", "Action", "Progress", "Result"],
    firmware: ["Device", "Action", "Progress", "Result"],
    readiness: ["Checklist"]
  };
  const totalSteps = flow === "pick" ? 0 : flowSteps[flow].length;
  const currentStepLabel = flow === "pick" ? null : flowSteps[flow][step] ?? null;
  const canNext =
    flow === "pick"
      ? false
      : flow === "clone"
        ? step === 0
          ? !!cloneSource && !!cloneTarget
          : step === 1
            ? !!cloneAction
            : step < totalSteps - 1
        : flow === "backup_restore"
          ? step === 0
            ? !!backupDevice
            : step === 1
              ? !!backupRestoreAction
              : step < totalSteps - 1
          : flow === "firmware"
            ? step === 0
              ? !!firmwareDevice
              : step === 1
                ? !!firmwareAction
              : step < totalSteps - 1
            : step < totalSteps - 1;

  useEffect(() => {
    if (!iosOperationProgress || iosOperationProgress.status !== "completed") return;
    const op = iosOperationProgress.operation;
    if (
      flow === "clone" &&
      step === 2 &&
      ((cloneAction === "backup_source" && op === "Backup to Disk") ||
        (cloneAction === "update_target" && op === "Update iOS") ||
        (cloneAction === "restore_target" && op === "Restore from Backup"))
    ) {
      setStep(3);
      return;
    }
    if (flow === "backup_restore" && step === 2 && (op === "Backup to Disk" || op === "Restore from Backup")) {
      setStep(3);
      return;
    }
    if (
      flow === "firmware" &&
      step === 2 &&
      ((firmwareAction === "update" && op === "Update iOS") || (firmwareAction === "wipe_restore" && op === "Restore (Wipe)"))
    ) {
      setStep(3);
    }
  }, [
    iosOperationProgress?.updatedAt,
    iosOperationProgress?.status,
    iosOperationProgress?.operation,
    flow,
    step,
    cloneAction,
    firmwareAction
  ]);

  const opStages = iosOperationProgress?.stages ?? [];
  const currentIdx = iosOperationProgress?.currentStage ? opStages.findIndex((s) => s.stage === iosOperationProgress.currentStage) : -1;
  const opProgress = iosOperationProgress
    ? iosOperationProgress.status === "completed"
      ? 1
      : iosOperationProgress.status === "failed"
        ? Math.max(0.12, currentIdx >= 0 && opStages.length > 0 ? (currentIdx + 1) / opStages.length : 0.12)
        : Math.min(0.92, currentIdx >= 0 && opStages.length > 0 ? (currentIdx + 1) / opStages.length : 0.12)
    : 0;
  const stageLabel = (stage: string) => stage.replaceAll("_", " ");
  const showOperationCard =
    !!iosOperationProgress && (iosOperationProgress.status === "running" || currentStepLabel === "Progress");
  const iosControl =
    "inline-flex h-10 items-center justify-center rounded-full px-4 text-[13px] font-semibold tracking-tight transition focus:outline-none focus:ring-2 focus:ring-cyan-300/45 disabled:opacity-45 disabled:pointer-events-none";
  const iosControlSoft = `${iosControl} bg-white/58 text-slate-700 ring-1 ring-white/75 backdrop-blur-md hover:bg-white/72`;
  const iosControlPrimary = `${iosControl} bg-slate-900/86 text-white ring-1 ring-white/25 backdrop-blur-md hover:bg-slate-900`;
  const iosControlDanger = `${iosControl} bg-rose-600/88 text-white ring-1 ring-rose-300/45 backdrop-blur-md hover:bg-rose-500`;
  const iosGlassSection =
    "rounded-[30px] bg-[linear-gradient(155deg,rgba(255,255,255,0.62),rgba(255,255,255,0.34))] p-6 ring-1 ring-white/70 shadow-[0_22px_56px_-42px_rgba(15,23,42,0.5)] backdrop-blur-xl";
  const wizardViewKey = `${flow}:${step}`;
  return (
    <div
      className="relative mx-auto w-full max-w-4xl space-y-4 overflow-hidden rounded-[34px] bg-[linear-gradient(180deg,rgba(241,245,249,0.95),rgba(248,250,252,0.94))] p-3"
      style={{ fontFamily: "SF Pro Display, SF Pro Text, -apple-system, BlinkMacSystemFont, sans-serif" }}
    >
      <motion.div
        className="pointer-events-none absolute -left-20 -top-16 h-56 w-56 rounded-full bg-cyan-200/28 blur-3xl"
        animate={{ x: [0, 18, -10, 0], y: [0, 10, -8, 0], opacity: [0.55, 0.72, 0.5, 0.55] }}
        transition={{ duration: 14, repeat: Infinity, ease: "easeInOut" }}
      />
      <motion.div
        className="pointer-events-none absolute -right-20 top-8 h-52 w-52 rounded-full bg-sky-200/22 blur-3xl"
        animate={{ x: [0, -14, 9, 0], y: [0, -12, 8, 0], opacity: [0.48, 0.64, 0.46, 0.48] }}
        transition={{ duration: 16, repeat: Infinity, ease: "easeInOut" }}
      />
      <motion.div
        className="pointer-events-none absolute bottom-0 left-1/3 h-44 w-44 rounded-full bg-teal-200/16 blur-3xl"
        animate={{ x: [0, 12, -6, 0], y: [0, -8, 10, 0], opacity: [0.4, 0.56, 0.38, 0.4] }}
        transition={{ duration: 18, repeat: Infinity, ease: "easeInOut" }}
      />
      <section className={iosGlassSection}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500">iOS</div>
            <h2 className="mt-1 text-[28px] font-semibold tracking-tight text-slate-900">iPhone</h2>
            <p className="mt-1 text-sm text-slate-500">Guided flows</p>
          </div>
          <button type="button" className={iosControlSoft} onClick={onBack}>
            Back
          </button>
        </div>
        {flow !== "pick" ? (
          <div className="mt-3">
            <div className="text-xs font-bold uppercase tracking-[0.09em] text-slate-500">
              {flow === "clone" ? "Clone iOS to iOS" : flow === "backup_restore" ? "Backup & Restore" : flow === "firmware" ? "Update & Repair" : "Readiness"} - Step {step + 1} of {totalSteps}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {flowSteps[flow].map((s, idx) => (
                <span
                  key={s}
                  className={[
                    "rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] ring-1",
                    idx === step ? "bg-slate-900/85 text-white ring-white/25 backdrop-blur-md" : idx < step ? "bg-slate-100 text-slate-700 ring-slate-200" : "bg-white text-slate-400 ring-slate-200"
                  ].join(" ")}
                >
                  {s}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </section>
      <section className={iosGlassSection}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">Status</div>
            {iosMockEnabled ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-amber-800 ring-1 ring-amber-300/70">Mock mode</span> : null}
          </div>
          <div className="text-xs font-semibold text-slate-500">
            {iosLastScanAt ? `Updated ${new Date(iosLastScanAt).toLocaleTimeString()}` : "Waiting for scan…"}
          </div>
        </div>
        <div className="mt-2 flex items-center gap-2 text-xs">
          <span className={["inline-block h-2 w-2 rounded-full", iosBackend?.ready ? "bg-emerald-500" : "bg-amber-500"].join(" ")} />
          <span className="text-slate-600">{iosBackend?.ready ? "iOS tools ready" : "Setup required: install iOS tooling"}</span>
        </div>
        {showOperationCard ? (
          <div className="mt-2 rounded-xl bg-white/42 px-3 py-3 ring-1 ring-white/70 backdrop-blur-lg">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-700">{iosOperationProgress.operation}</div>
              <Badge
                tone={iosOperationProgress.status === "completed" ? "good" : iosOperationProgress.status === "failed" ? "bad" : "warn"}
                label={iosOperationProgress.status}
              />
            </div>
            <div className="mt-2">
              <Progress value={opProgress} />
            </div>
            {opStages.length > 0 ? <div className="mt-1 text-[11px] text-slate-500">{stageLabel(opStages[Math.max(currentIdx, 0)]?.stage ?? opStages[0]!.stage)}</div> : null}
          </div>
        ) : null}
        {iosActionMsg ? <div className="mt-2 text-xs text-slate-500">{iosActionMsg}</div> : null}
        {iosScanData?.error ? <div className="mt-2 text-xs text-rose-700">{iosScanData.error}</div> : null}
        <div className="mt-4 max-h-[62vh] overflow-y-auto pr-1">
        <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={wizardViewKey}
          initial={{ opacity: 0, y: 10, scale: 0.995 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -8, scale: 0.995 }}
          transition={{ type: "spring", stiffness: 260, damping: 28, mass: 0.9 }}
        >
        {flow === "pick" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => startFlow("clone")}
              className="rounded-2xl bg-white/48 p-4 text-left ring-1 ring-white/75 backdrop-blur-lg transition hover:bg-white/62"
            >
              <div className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-slate-500">Guided</div>
              <div className="mt-1 text-base font-bold text-slate-900">Clone iOS to iOS</div>
              <div className="mt-1 text-xs text-slate-600">Step-by-step source backup, target prep, and restore flow.</div>
            </button>
            <button
              type="button"
              onClick={() => startFlow("backup_restore")}
              className="rounded-2xl bg-white/48 p-4 text-left ring-1 ring-white/75 backdrop-blur-lg transition hover:bg-white/62"
            >
              <div className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-slate-500">Data safety</div>
              <div className="mt-1 text-base font-bold text-slate-900">Backup & Restore</div>
              <div className="mt-1 text-xs text-slate-600">Create backups or restore a chosen backup folder.</div>
            </button>
            <button
              type="button"
              onClick={() => startFlow("firmware")}
              className="rounded-2xl bg-white/48 p-4 text-left ring-1 ring-white/75 backdrop-blur-lg transition hover:bg-white/62"
            >
              <div className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-slate-500">Maintenance</div>
              <div className="mt-1 text-base font-bold text-slate-900">Update & Repair</div>
              <div className="mt-1 text-xs text-slate-600">Update iOS or run a full wipe restore for recovery workflows.</div>
            </button>
            <button
              type="button"
              onClick={() => startFlow("readiness")}
              className="rounded-2xl bg-white/48 p-4 text-left ring-1 ring-white/75 backdrop-blur-lg transition hover:bg-white/62"
            >
              <div className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-slate-600">Status</div>
              <div className="mt-1 text-base font-bold text-slate-900">Readiness</div>
              <div className="mt-1 text-xs text-slate-600">Inspect trust, lock state, and pair status for each connected iPhone.</div>
            </button>
          </div>
        ) : null}
        {flow === "clone" ? (
          <div className="space-y-4">
            {step === 0 ? (
            <div className="">
              <div className="mt-1 text-sm font-semibold text-slate-900">Select source iPhone</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {readyDevices.map((d) => (
                  <button
                    key={d.udid}
                    type="button"
                    onClick={() => {
                      setCloneSourceUdid(d.udid);
                      if (cloneTargetUdid === d.udid) setCloneTargetUdid("");
                    }}
                    className={[
                      "rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 transition",
                      cloneSourceUdid === d.udid ? "bg-slate-900/85 text-white ring-white/25 backdrop-blur-md" : "bg-white/72 text-slate-700 ring-white/80 backdrop-blur-md hover:bg-white/86"
                    ].join(" ")}
                  >
                    {d.name ?? d.udid}
                  </button>
                ))}
              </div>
              <div className="mt-4 text-sm font-semibold text-slate-900">Select target iPhone</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {cloneTargets.map((d) => (
                  <button
                    key={d.udid}
                    type="button"
                    onClick={() => setCloneTargetUdid(d.udid)}
                    className={[
                      "rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 transition",
                      cloneTargetUdid === d.udid ? "bg-slate-900/85 text-white ring-white/25 backdrop-blur-md" : "bg-white/72 text-slate-700 ring-white/80 backdrop-blur-md hover:bg-white/86"
                    ].join(" ")}
                  >
                    {d.name ?? d.udid}
                    </button>
                ))}
              </div>
            </div>
            ) : null}
            {step === 1 ? (
            <div className="">
              <div className="text-sm font-semibold text-slate-900">Choose action</div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  className={[iosControlSoft, cloneAction === "backup_source" ? "bg-slate-900/85 text-white ring-white/25 backdrop-blur-md hover:bg-slate-900" : ""].join(" ")}
                  onClick={() => setCloneAction("backup_source")}
                >
                  Backup Source
                </button>
                <button
                  type="button"
                  className={[iosControlSoft, cloneAction === "update_target" ? "bg-slate-900/85 text-white ring-white/25 backdrop-blur-md hover:bg-slate-900" : ""].join(" ")}
                  onClick={() => setCloneAction("update_target")}
                >
                  Update Target
                </button>
                <button
                  type="button"
                  className={[iosControlSoft, cloneAction === "restore_target" ? "bg-slate-900/85 text-white ring-white/25 backdrop-blur-md hover:bg-slate-900" : ""].join(" ")}
                  onClick={() => setCloneAction("restore_target")}
                >
                  Restore to Target
                </button>
              </div>
            </div>
            ) : null}
            {step === 2 ? (
            <div className="">
              <div className="text-sm font-semibold text-slate-900">Progress</div>
              <div className="mt-1 text-xs text-slate-500">
                {cloneAction === "backup_source"
                  ? "Run source backup."
                  : cloneAction === "update_target"
                    ? "Run target update."
                    : cloneAction === "restore_target"
                      ? "Run restore to target."
                      : "Choose an action first."}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  className={iosControlPrimary}
                  disabled={!cloneAction || !cloneSource || !cloneTarget}
                  onClick={() => {
                    if (!cloneAction || !cloneSource || !cloneTarget) return;
                    if (cloneAction === "backup_source") onBackupIosDevice(cloneSource.udid);
                    else if (cloneAction === "update_target") onUpdateIosDevice(cloneTarget.udid);
                    else onRestoreFromBackupIosDevice(cloneTarget.udid);
                  }}
                >
                  {cloneAction === "backup_source" ? "Start Backup" : cloneAction === "update_target" ? "Start Update" : cloneAction === "restore_target" ? "Start Restore" : "Start"}
                </button>
              </div>
            </div>
            ) : null}
            {step === 3 ? (
            <div className="">
              <div className="text-sm font-semibold text-slate-900">Result</div>
              <div className="mt-1 text-xs text-slate-600">
                {iosActionMsg ?? "No result yet. Run the selected action to see status here."}
              </div>
            </div>
            ) : null}
          </div>
        ) : null}
        {flow === "backup_restore" ? (
          <div className="space-y-3">
            {step === 0 ? (
              <div className="">
                <div className="text-sm font-semibold text-slate-900">Select iPhone</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {readyDevices.map((d) => (
                    <button
                      key={d.udid}
                      type="button"
                      onClick={() => setBackupDeviceUdid(d.udid)}
                      className={[
                        "rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 transition",
                        backupDeviceUdid === d.udid ? "bg-slate-900/85 text-white ring-white/25 backdrop-blur-md" : "bg-white/72 text-slate-700 ring-white/80 backdrop-blur-md hover:bg-white/86"
                      ].join(" ")}
                    >
                      {d.name ?? d.udid}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {step === 1 ? (
              <div className="">
                <div className="text-sm font-semibold text-slate-900">Choose action</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={[
                      iosControlSoft,
                      backupRestoreAction === "backup" ? "bg-slate-900/85 text-white ring-white/25 backdrop-blur-md hover:bg-slate-900" : ""
                    ].join(" ")}
                    onClick={() => setBackupRestoreAction("backup")}
                  >
                    Backup
                  </button>
                  <button
                    type="button"
                    className={[
                      iosControlSoft,
                      backupRestoreAction === "restore" ? "bg-slate-900/85 text-white ring-white/25 backdrop-blur-md hover:bg-slate-900" : ""
                    ].join(" ")}
                    onClick={() => setBackupRestoreAction("restore")}
                  >
                    Restore
                  </button>
                </div>
              </div>
            ) : null}
            {step === 2 ? (
              <div className="">
                <div className="text-sm font-semibold text-slate-900">Progress</div>
                <div className="mt-1 text-xs text-slate-500">
                  {backupRestoreAction === "backup" ? "Run backup and monitor progress." : backupRestoreAction === "restore" ? "Run restore and monitor progress." : "Choose an action first."}
                </div>
                <div className="mt-2">
                  <button
                    type="button"
                    className={iosControlPrimary}
                    disabled={!backupDevice || !backupRestoreAction}
                    onClick={() => {
                      if (!backupDevice || !backupRestoreAction) return;
                      if (backupRestoreAction === "backup") onBackupIosDevice(backupDevice.udid);
                      else onRestoreFromBackupIosDevice(backupDevice.udid);
                    }}
                  >
                    {backupRestoreAction === "backup" ? "Start Backup" : backupRestoreAction === "restore" ? "Start Restore" : "Start"}
                  </button>
                </div>
              </div>
            ) : null}
            {step === 3 ? (
              <div className="">
                <div className="text-sm font-semibold text-slate-900">Result</div>
                <div className="mt-1 text-xs text-slate-600">
                  {iosActionMsg ?? "No result yet. Run the selected action to see status here."}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        {flow === "firmware" ? (
          <div className="space-y-3">
            {step === 0 ? (
              <div className="">
                <div className="text-sm font-semibold text-slate-900">Select iPhone</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {iosDevices.map((d) => (
                    <button
                      key={d.udid}
                      type="button"
                      onClick={() => setFirmwareDeviceUdid(d.udid)}
                      className={[
                        "rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 transition",
                        firmwareDeviceUdid === d.udid ? "bg-slate-900/85 text-white ring-white/25 backdrop-blur-md" : "bg-white/72 text-slate-700 ring-white/80 backdrop-blur-md hover:bg-white/86"
                      ].join(" ")}
                    >
                      {d.name ?? d.udid}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {step === 1 ? (
              <div className="">
                <div className="text-sm font-semibold text-slate-900">Choose action</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={[iosControlSoft, firmwareAction === "update" ? "bg-slate-900/85 text-white ring-white/25 backdrop-blur-md hover:bg-slate-900" : ""].join(" ")}
                    onClick={() => setFirmwareAction("update")}
                  >
                    Update
                  </button>
                  <button
                    type="button"
                    className={[iosControlSoft, firmwareAction === "wipe_restore" ? "bg-slate-900/85 text-white ring-white/25 backdrop-blur-md hover:bg-slate-900" : ""].join(" ")}
                    onClick={() => setFirmwareAction("wipe_restore")}
                  >
                    Wipe Restore
                  </button>
                </div>
              </div>
            ) : null}
            {step === 2 ? (
              <div className="">
                <div className="text-sm font-semibold text-slate-900">Progress</div>
                <div className="mt-1 text-xs text-slate-500">
                  {firmwareAction === "update" ? "Run update and monitor progress." : firmwareAction === "wipe_restore" ? "Run wipe restore and monitor progress." : "Choose an action first."}
                </div>
                <div className="mt-2">
                  <button
                    type="button"
                    className={firmwareAction === "wipe_restore" ? iosControlDanger : iosControlPrimary}
                    disabled={!firmwareDevice || !firmwareAction}
                    onClick={() => {
                      if (!firmwareDevice || !firmwareAction) return;
                      if (firmwareAction === "update") onUpdateIosDevice(firmwareDevice.udid);
                      else onRestoreIosDevice(firmwareDevice.udid);
                    }}
                  >
                    {firmwareAction === "update" ? "Start Update" : firmwareAction === "wipe_restore" ? "Start Wipe Restore" : "Start"}
                  </button>
                </div>
              </div>
            ) : null}
            {step === 3 ? (
              <div className="">
                <div className="text-sm font-semibold text-slate-900">Result</div>
                <div className="mt-1 text-xs text-slate-600">
                  {iosActionMsg ?? "No result yet. Run the selected action to see status here."}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        {flow === "readiness" ? (
          <div className="space-y-3">
            {iosDevices.length === 0 ? (
              <div className="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600 ring-1 ring-slate-200/80">No iPhone/iPad detected.</div>
            ) : (
              <>
              <div className="text-xs font-semibold text-slate-600">
                {iosReadyCount}/{iosDevices.length} ready
              </div>
              {iosDevices.map((d) => (
                <div key={d.udid} className="rounded-xl bg-slate-50 px-3 py-3 ring-1 ring-slate-200/80">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-slate-900">{d.name ?? "iPhone/iPad"}</div>
                    <span
                      className={[
                        "rounded-full px-2 py-1 text-[11px] font-semibold ring-1",
                        d.state === "ready" ? "bg-emerald-50 text-emerald-800 ring-emerald-300/70" : "bg-amber-50 text-amber-800 ring-amber-300/70"
                      ].join(" ")}
                    >
                      {d.state === "ready" ? "Ready" : d.state.replaceAll("_", " ")}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">{d.product_type ?? d.model_identifier ?? "Unknown model"} • iOS {d.ios_version ?? "?"}</div>
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                    <span className={d.readiness.connected ? "text-emerald-700" : "text-rose-700"}>{d.readiness.connected ? "✓" : "•"} Connected</span>
                    <span className={d.readiness.unlocked ? "text-emerald-700" : "text-rose-700"}>{d.readiness.unlocked ? "✓" : "•"} Unlocked</span>
                    <span className={d.readiness.trusted ? "text-emerald-700" : "text-rose-700"}>{d.readiness.trusted ? "✓" : "•"} Trusted</span>
                    <span className={d.readiness.paired ? "text-emerald-700" : "text-rose-700"}>{d.readiness.paired ? "✓" : "•"} Paired</span>
                    {d.readiness.passcode_required ? <span className="text-amber-700">Passcode required</span> : null}
                    {d.readiness.trust_prompt_pending ? <span className="text-amber-700">Trust prompt pending</span> : null}
                  </div>
                  {!d.readiness.paired || !d.readiness.trusted ? (
                    <div className="mt-2">
                      <button type="button" className={iosControlSoft} onClick={() => onPairIosDevice(d.udid)}>
                        Attempt Pair
                      </button>
                    </div>
                  ) : null}
                  {d.detail ? <div className="mt-1 text-xs text-slate-500">{d.detail}</div> : null}
                </div>
              ))}
              </>
            )}
          </div>
        ) : null}
        {flow === "readiness" && iosShowRawOutput && iosScanData?.raw_list_output ? (
          <details className="mt-2 rounded-lg bg-slate-50 px-3 py-2 ring-1 ring-slate-200/80">
            <summary className="cursor-pointer text-xs font-semibold text-slate-500">Advanced output</summary>
            <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap text-[11px] leading-5 text-slate-600">{iosScanData.raw_list_output}</pre>
          </details>
        ) : null}
        </motion.div>
        </AnimatePresence>
        </div>
        {flow !== "pick" ? (
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/70 pt-4">
            <div className="flex gap-2">
              <button
                type="button"
                className={iosControlSoft}
                onClick={() => {
                  if (step > 0) setStep((s) => s - 1);
                  else backToFlowPicker();
                }}
              >
                {step > 0 ? "Back" : "All Flows"}
              </button>
            </div>
            <button
              type="button"
              className={iosControlPrimary}
              disabled={!canNext}
              onClick={() => {
                if (step < totalSteps - 1) setStep((s) => s + 1);
                else backToFlowPicker();
              }}
            >
              {step < totalSteps - 1 ? "Next" : "Finish"}
            </button>
          </div>
        ) : null}
      </section>
    </div>
  );
}

export function PreflightPanel({ title, slot, requiredFreeGb }: { title: string; slot: DeviceSlot; requiredFreeGb: number }) {
  const checks: Array<{ label: string; ok: boolean; detail: string }> = [];
  checks.push({ label: "Connected", ok: slot.status === "connected", detail: slot.status === "connected" ? "OK" : "Not connected" });
  const batt = slot.batteryPercent ?? 0;
  checks.push({ label: "Battery ≥ 20%", ok: batt >= 20, detail: slot.status === "connected" ? `${batt}%` : "n/a" });
  const free = slot.storageFreeGb ?? 0;
  checks.push({
    label: "Free storage",
    ok: free >= Math.ceil(requiredFreeGb),
    detail: slot.status === "connected" ? `${free} GB (needs ~${Math.ceil(requiredFreeGb)} GB)` : "n/a"
  });
  return (
    <div className="rounded-3xl bg-[linear-gradient(170deg,rgba(255,255,255,0.95),rgba(240,249,255,0.78))] p-6 ring-1 ring-slate-300/70">
      <div className="text-lg font-bold tracking-tight text-slate-900">{title}</div>
      <div className="mt-4 space-y-2">
        {checks.map((c) => (
          <div key={c.label} className="flex items-start justify-between gap-3 rounded-2xl bg-slate-50 px-4 py-3 ring-1 ring-slate-300/70">
            <div>
              <div className="text-sm font-semibold text-slate-900">{c.label}</div>
              <div className="mt-1 text-xs text-slate-600">{c.detail}</div>
            </div>
            <Badge tone={c.ok ? "good" : "bad"} label={c.ok ? "Pass" : "Fail"} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function InstallPanel({ title, pct }: { title: string; pct: number }) {
  return (
    <div className="rounded-3xl bg-[linear-gradient(170deg,rgba(255,255,255,0.96),rgba(240,249,255,0.8))] p-6 ring-1 ring-slate-300/70">
      <div className="flex items-center justify-between gap-3">
        <div className="text-lg font-bold tracking-tight text-slate-900">{title}</div>
        <Badge tone={pct >= 1 ? "good" : "neutral"} label={pct >= 1 ? "Installed" : "Installing"} />
      </div>
      <div className="mt-5 space-y-2">
        <Progress value={pct} />
        <div className="text-xs font-semibold text-slate-500">{Math.round(Math.min(1, pct) * 100)}%</div>
      </div>
    </div>
  );
}

export function PermissionChecklist({ state, dispatch }: { state: WizardState; dispatch: (a: Action) => void }) {
  const rows: Array<{ key: PermissionKey; label: string; hint: string }> = [
    { key: "contacts", label: "Contacts", hint: "Needed to read/export contacts." },
    { key: "photos_media", label: "Photos & media", hint: "Needed to read media files." },
    { key: "sms", label: "SMS", hint: "Needed to export message history." }
  ];
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <div key={r.key} className="rounded-2xl bg-white p-6 ring-1 ring-slate-300/70">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="text-sm font-semibold text-slate-900">{r.label}</div>
              <div className="mt-1 text-sm text-slate-600">{r.hint}</div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <PermissionDevice
                label="Source"
                value={state.permissions.source[r.key]}
                onGrant={() => dispatch({ type: "setPermission", which: "source", key: r.key, value: "granted" })}
              />
              <PermissionDevice
                label="Target"
                value={state.permissions.target[r.key]}
                onGrant={() => dispatch({ type: "setPermission", which: "target", key: r.key, value: "granted" })}
              />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function PermissionDevice({
  label,
  value,
  onGrant
}: {
  label: string;
  value: "unknown" | "granted" | "denied";
  onGrant: () => void;
}) {
  const tone = value === "granted" ? "good" : value === "denied" ? "bad" : "neutral";
  const status = value === "granted" ? "Granted" : value === "denied" ? "Needs attention" : "Waiting";
  return (
    <div className="min-w-[160px] rounded-2xl bg-slate-50 px-4 py-3 ring-1 ring-slate-300/70">
      <div className="flex items-center justify-between gap-3">
        <div className="text-[11px] font-semibold text-slate-500">{label}</div>
        <Badge tone={tone} label={status} />
      </div>
      {value !== "granted" ? (
        <div className="mt-3">
          <Button variant="secondary" onClick={onGrant}>
            I granted this
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function PermissionChecklistSingle({
  which,
  state,
  dispatch
}: {
  which: "source" | "target";
  state: WizardState;
  dispatch: (a: Action) => void;
}) {
  const rows: Array<{ key: PermissionKey; label: string; hint: string }> = [
    { key: "contacts", label: "Contacts", hint: "Needed to read/export contacts." },
    { key: "photos_media", label: "Photos & media", hint: "Needed to read media files." },
    { key: "sms", label: "SMS", hint: "Needed to export message history." }
  ];
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <div key={r.key} className="rounded-2xl bg-white p-6 ring-1 ring-slate-300/70">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="text-sm font-semibold text-slate-900">{r.label}</div>
              <div className="mt-1 text-sm text-slate-600">{r.hint}</div>
            </div>
            <PermissionDevice
              label={which === "source" ? "Source" : "Target"}
              value={state.permissions[which][r.key]}
              onGrant={() => dispatch({ type: "setPermission", which, key: r.key, value: "granted" })}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function LogPanel({ logs }: { logs: TransferLog[] }) {
  return (
    <div className="max-h-72 overflow-auto rounded-3xl bg-[linear-gradient(170deg,rgba(248,250,252,0.95),rgba(241,245,249,0.82))] p-5 font-mono text-sm leading-6 ring-1 ring-slate-300/70 shadow-[0_22px_40px_-34px_rgba(15,23,42,0.8)]">
      {logs.length === 0 ? (
        <div className="text-stone-500">No logs yet.</div>
      ) : (
        logs.slice(-200).map((l, i) => (
          <div key={i} className="flex gap-3">
            <span className="w-24 shrink-0 text-stone-500">{new Date(l.ts).toLocaleTimeString()}</span>
            <span className={l.level === "error" ? "text-rose-700" : l.level === "warn" ? "text-amber-700" : "text-stone-600"}>[{l.level}]</span>
            <span className="text-stone-700">{l.message}</span>
          </div>
        ))
      )}
    </div>
  );
}

export function ResultsPanel({
  report,
  onCloneTaskToggle,
  onCloneTaskOpen,
  onCloneAutoVerify,
  cloneAssistBusyKey,
  cloneAssistMsg,
  cloneProbeByKey,
  cloneAssistIssuesOnly,
  onToggleCloneAssistIssuesOnly,
  appMigrationBusy,
  appMigrationMsg,
  onAnalyzeAppMigration,
  canAnalyzeAppMigration
}: {
  report: TransferReport;
  onCloneTaskToggle?: (key: CloneTaskKey, done: boolean) => void;
  onCloneTaskOpen?: (key: CloneTaskKey) => void;
  onCloneAutoVerify?: () => void;
  cloneAssistBusyKey?: CloneTaskKey | "verify_all" | null;
  cloneAssistMsg?: string | null;
  cloneProbeByKey?: Partial<Record<CloneTaskKey, CloneSetupProbeResult>>;
  cloneAssistIssuesOnly?: boolean;
  onToggleCloneAssistIssuesOnly?: () => void;
  appMigrationBusy?: boolean;
  appMigrationMsg?: string | null;
  onAnalyzeAppMigration?: () => void;
  canAnalyzeAppMigration?: boolean;
}) {
  const outcomeTone = report.outcome === "success" ? "good" : report.outcome === "partial" ? "warn" : report.outcome === "canceled" ? "neutral" : "bad";
  const outcomeLabel = report.outcome === "success" ? "Success" : report.outcome === "partial" ? "Partial success" : report.outcome === "canceled" ? "Canceled" : "Failed";
  return (
    <div className="space-y-3">
    <div className="rounded-3xl bg-gradient-to-r from-white via-cyan-50/45 to-emerald-50/55 px-6 py-5 ring-1 ring-cyan-200/70 shadow-[0_24px_50px_-42px_rgba(6,182,212,0.7)]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xl font-extrabold tracking-tight text-stone-900">{outcomeLabel}</div>
            <div className="mt-1 text-xs text-stone-600">{new Date(report.createdAtIso).toLocaleString()}</div>
          </div>
          <Badge tone={outcomeTone} label={outcomeLabel} />
        </div>
      </div>
      <div className="grid gap-2 xl:grid-cols-2">
        {report.modules.map((m) => (
          <div key={m.key} className="flex items-start justify-between gap-3 rounded-2xl bg-white/90 px-6 py-5 ring-1 ring-slate-300/65 backdrop-blur-sm">
            <div>
              <div className="text-base font-bold tracking-tight text-stone-900">{m.label}</div>
              <div className="mt-1 text-sm text-stone-600">{m.details}</div>
              {m.counts ? (
                <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold text-stone-600">
                  {typeof m.counts.found === "number" ? <span className="rounded-full bg-stone-100 px-2 py-1">Found: {m.counts.found.toLocaleString()}</span> : null}
                  {typeof m.counts.transferred === "number" ? (
                    <span className="rounded-full bg-emerald-50 px-2 py-1 text-emerald-700">Transferred: {m.counts.transferred.toLocaleString()}</span>
                  ) : null}
                  {typeof m.counts.failed === "number" ? <span className="rounded-full bg-rose-50 px-2 py-1 text-rose-700">Failed: {m.counts.failed.toLocaleString()}</span> : null}
                  {typeof m.counts.skipped === "number" ? <span className="rounded-full bg-amber-50 px-2 py-1 text-amber-800">Skipped: {m.counts.skipped.toLocaleString()}</span> : null}
                  {typeof m.counts.duplicates === "number" ? (
                    <span className="rounded-full bg-sky-50 px-2 py-1 text-sky-700">Duplicates: {m.counts.duplicates.toLocaleString()}</span>
                  ) : null}
                </div>
              ) : null}
            </div>
            <Badge
              tone={m.status === "transferred" ? "good" : m.status === "skipped" ? "neutral" : "bad"}
              label={m.status === "failed" ? "Blocked" : m.status === "skipped" ? "Skipped" : "Transferred"}
            />
          </div>
        ))}
      </div>
      {report.cloneSetup ? (
        <div className="rounded-3xl bg-[linear-gradient(170deg,rgba(255,255,255,0.96),rgba(240,249,255,0.76))] p-6 ring-1 ring-slate-300/70 shadow-[0_24px_50px_-40px_rgba(15,23,42,0.7)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xl font-extrabold tracking-tight text-stone-900">Clone setup checklist</div>
              <div className="mt-1 text-sm text-stone-600">Finish these steps on the new phone for a complete handoff.</div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" onClick={onToggleCloneAssistIssuesOnly} disabled={cloneAssistBusyKey !== null}>
                {cloneAssistIssuesOnly ? "Show all tasks" : "Show unresolved auto-checks"}
              </Button>
              <Button variant="secondary" onClick={onCloneAutoVerify} disabled={cloneAssistBusyKey !== null}>
                {cloneAssistBusyKey === "verify_all" ? "Auto-verifying…" : "Auto-verify tasks"}
              </Button>
              <Badge tone={report.cloneSetup.scorePct >= 80 ? "good" : report.cloneSetup.scorePct >= 40 ? "warn" : "neutral"} label={`${report.cloneSetup.scorePct}% ready`} />
            </div>
          </div>
          {cloneAssistMsg ? <div className="mt-3 text-sm text-stone-700">{cloneAssistMsg}</div> : null}
          <div className="mt-4 grid gap-2">
            {report.cloneSetup.tasks
              .filter((task) => {
                if (!cloneAssistIssuesOnly) return true;
                const status = cloneProbeByKey?.[task.key]?.status;
                return status === "not_detected" || status === "error";
              })
              .map((t) => {
                const probe = cloneProbeByKey?.[t.key];
                const probeLabel =
                  probe?.status === "confirmed"
                    ? "Auto: confirmed"
                    : probe?.status === "not_detected"
                      ? "Auto: not detected"
                      : probe?.status === "unsupported"
                        ? "Auto: unsupported"
                        : probe?.status === "error"
                          ? "Auto: error"
                          : "Auto: not checked";
                const probeTone =
                  probe?.status === "confirmed"
                    ? "bg-emerald-100 text-emerald-800 ring-emerald-300/70"
                    : probe?.status === "not_detected"
                      ? "bg-amber-100 text-amber-800 ring-amber-300/70"
                      : probe?.status === "unsupported"
                        ? "bg-slate-100 text-slate-700 ring-slate-300/70"
                        : probe?.status === "error"
                          ? "bg-rose-100 text-rose-800 ring-rose-300/70"
                          : "bg-stone-100 text-stone-700 ring-slate-300/70";
                return (
              <div
                key={t.key}
                className={[
                  "w-full rounded-2xl px-4 py-3 text-left ring-1 transition",
                  t.done ? "bg-emerald-50 text-emerald-900 ring-emerald-300/70" : "bg-white text-stone-700 ring-slate-300/70"
                ].join(" ")}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold tracking-tight">{t.label}</div>
                    <div className="mt-1 text-xs text-stone-600">{t.detail}</div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2 py-1 text-[11px] font-semibold ring-1 ${probeTone}`}>{probeLabel}</span>
                      {probe?.checkedAtIso ? <span className="text-[11px] text-stone-500">Last checked {new Date(probe.checkedAtIso).toLocaleTimeString()}</span> : null}
                    </div>
                    {probe?.detail ? <div className="mt-1 text-xs text-stone-600">{probe.detail}</div> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    {t.recommended ? <span className="rounded-full bg-cyan-50 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-cyan-800 ring-1 ring-cyan-300/60">Recommended</span> : null}
                    <Badge tone={t.done ? "good" : "neutral"} label={t.done ? "Done" : "Pending"} />
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => onCloneTaskOpen?.(t.key)} disabled={cloneAssistBusyKey !== null}>
                    {cloneAssistBusyKey === t.key ? "Opening…" : "Open screen"}
                  </Button>
                  <Button variant="secondary" onClick={() => onCloneTaskToggle?.(t.key, !t.done)} disabled={cloneAssistBusyKey !== null}>
                    {t.done ? "Mark pending" : "Mark done"}
                  </Button>
                </div>
              </div>
            );})}
          </div>
          {cloneAssistIssuesOnly &&
          report.cloneSetup.tasks.every((task) => {
            const status = cloneProbeByKey?.[task.key]?.status;
            return !(status === "not_detected" || status === "error");
          }) ? (
            <div className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-emerald-300/60">
              No unresolved auto-check results right now.
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="rounded-3xl bg-[linear-gradient(170deg,rgba(255,255,255,0.96),rgba(240,249,255,0.76))] p-6 ring-1 ring-slate-300/70 shadow-[0_24px_50px_-40px_rgba(15,23,42,0.7)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xl font-extrabold tracking-tight text-stone-900">App migration assistant</div>
            <div className="mt-1 text-sm text-stone-600">Compare source and target app installs to find missing apps.</div>
          </div>
          <Button variant="secondary" disabled={!canAnalyzeAppMigration || appMigrationBusy} onClick={onAnalyzeAppMigration}>
            {appMigrationBusy ? "Analyzing…" : "Analyze apps"}
          </Button>
        </div>
        {appMigrationMsg ? <div className="mt-3 text-sm text-stone-700">{appMigrationMsg}</div> : null}
        {report.appMigration ? (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-stone-600">
              <span className="rounded-full bg-stone-100 px-2 py-1 ring-1 ring-slate-300/70">Source apps: {report.appMigration.sourcePackageCount}</span>
              <span className="rounded-full bg-stone-100 px-2 py-1 ring-1 ring-slate-300/70">Target apps: {report.appMigration.targetPackageCount}</span>
              <span className="rounded-full bg-cyan-50 px-2 py-1 text-cyan-800 ring-1 ring-cyan-300/70">Missing: {report.appMigration.missingPackages.length}</span>
            </div>
            {report.appMigration.missingPackages.length > 0 ? (
              <div className="max-h-56 overflow-auto rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-300/70">
                <div className="text-xs font-semibold uppercase tracking-[0.1em] text-stone-500">Missing package IDs</div>
                <div className="mt-2 space-y-1 font-mono text-xs text-stone-700">
                  {report.appMigration.missingPackages.map((p) => (
                    <div key={p}>{p}</div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-emerald-300/70">No missing third-party apps detected.</div>
            )}
          </div>
        ) : null}
      </div>
      {report.cleanup?.enabled ? (
        <div className="rounded-3xl bg-[linear-gradient(170deg,rgba(255,255,255,0.96),rgba(240,249,255,0.76))] p-6 ring-1 ring-slate-300/70 shadow-[0_24px_50px_-40px_rgba(15,23,42,0.7)]">
          <div className="text-xl font-extrabold tracking-tight text-stone-900">Cleanup summary</div>
          <div className="mt-1 text-sm text-stone-600">Post-transfer cleanup actions and outcomes.</div>
          <div className="mt-4 grid gap-2">
            {report.cleanup.actions.map((a) => (
              <div key={a.key} className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-300/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold tracking-tight text-stone-900">{a.label}</div>
                  <Badge tone={!a.attempted ? "neutral" : a.success ? "good" : "bad"} label={!a.attempted ? "Skipped" : a.success ? "Done" : "Issue"} />
                </div>
                {a.detail ? <div className="mt-1 text-xs text-stone-600">{a.detail}</div> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {report.compliance?.enabled ? (
        <div className="rounded-3xl bg-[linear-gradient(170deg,rgba(255,255,255,0.96),rgba(240,249,255,0.76))] p-6 ring-1 ring-slate-300/70 shadow-[0_24px_50px_-40px_rgba(15,23,42,0.7)]">
          <div className="text-xl font-extrabold tracking-tight text-stone-900">Compliance summary</div>
          <div className="mt-1 text-sm text-stone-600">Profile: {report.compliance.profile}</div>
          <div className="mt-4 grid gap-2 text-sm text-stone-700">
            <div className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-300/70">Redacted log entries: {report.compliance.redactedLogEntries}</div>
            <div className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-300/70">Redacted module details: {report.compliance.redactedModuleDetails}</div>
            <div className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-300/70">
              Export hash: {report.compliance.reportHashSha256 ?? "Generated when report is saved."}
            </div>
          </div>
        </div>
      ) : null}
      {report.handoff ? (
        <div className="rounded-3xl bg-[linear-gradient(170deg,rgba(255,255,255,0.96),rgba(240,249,255,0.76))] p-6 ring-1 ring-slate-300/70 shadow-[0_24px_50px_-40px_rgba(15,23,42,0.7)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xl font-extrabold tracking-tight text-stone-900">Technician handoff</div>
              <div className="mt-1 text-sm text-stone-600">Generated checklist for customer sign-off.</div>
            </div>
            <Badge tone={report.handoff.readinessPct >= 80 ? "good" : report.handoff.readinessPct >= 50 ? "warn" : "neutral"} label={`${report.handoff.readinessPct}% ready`} />
          </div>
          <div className="mt-4 grid gap-2 text-sm text-stone-700">
            {report.handoff.checklist.map((item) => (
              <div key={item.key} className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-300/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-stone-900">{item.label}</div>
                  <Badge tone={item.done ? "good" : "neutral"} label={item.done ? "Done" : "Pending"} />
                </div>
                <div className="mt-1 text-xs text-stone-600">{item.detail}</div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function DevicePanel({ title, subtitle, slot, emptyHint }: { title: string; subtitle: string; slot: DeviceSlot; emptyHint: string }) {
  const status = slot.status;
  const tone = status === "connected" ? "good" : status === "unauthorized" ? "warn" : status === "offline" ? "bad" : "neutral";
  const statusLabel = status === "connected" ? "Connected" : status === "unauthorized" ? "Needs attention" : status === "offline" ? "Not ready" : "Not connected";
  const device = slot.info;
  return (
    <section className="rounded-[30px] bg-[linear-gradient(165deg,rgba(255,255,255,0.95),rgba(240,249,255,0.8))] p-6 sm:p-8 ring-1 ring-slate-300/65 shadow-[0_28px_60px_-46px_rgba(15,23,42,0.8)] backdrop-blur-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-xl font-extrabold tracking-tight text-stone-900">{title}</div>
          <div className="mt-1 text-sm text-stone-500">{subtitle}</div>
        </div>
        <Badge tone={tone} label={statusLabel} />
      </div>

      <div className="mt-6 sm:mt-7 flex items-start gap-4">
        <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-slate-100 ring-1 ring-slate-300/70">
          <PhoneIcon />
        </div>
        <div className="min-w-0 flex-1">
          {status === "connected" && device ? (
            <>
              <div className="text-2xl font-extrabold tracking-tight text-stone-900">{device.name}</div>
              <div className="mt-1 text-sm text-stone-600">{device.model}</div>
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-stone-600">
                <InlineStat label="Android" value={device.androidVersion} />
                <Dot />
                <InlineStat label="Battery" value={`${slot.batteryPercent ?? "—"}%`} />
                <Dot />
                <InlineStat label="Free" value={`${slot.storageFreeGb ?? "—"} GB`} />
              </div>
            </>
          ) : (
            <div className="rounded-2xl bg-slate-100 p-5 ring-1 ring-slate-300/70">
              <div className="text-sm font-semibold text-stone-900">{emptyHint}</div>
              <div className="mt-2 text-sm text-stone-700">
                {status === "unauthorized"
                  ? "Unlock the phone and approve the prompt."
                  : status === "offline"
                    ? "Reconnect the phone and try a different cable or USB port."
                    : "Plug in the phone to continue."}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export function TipRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-x-6 gap-y-2 text-base font-semibold text-stone-600">{children}</div>;
}

export function DevicePicker({
  title,
  devices,
  selectedId,
  onSelect,
  emptyHint,
  extras
}: {
  title: string;
  devices: Array<{
    info: DeviceInfo;
    status: "connected" | "unauthorized" | "offline" | "empty";
    detail?: string;
    helperCompatibility?: "ok" | "unsupported" | "unknown";
  }>;
  selectedId: string;
  onSelect: (id: string) => void;
  emptyHint: string;
  extras?: ReactNode;
}) {
  const cards = (
    <div className="grid gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {devices.map((d) => {
        const tone = d.status === "connected" ? "good" : d.status === "unauthorized" ? "warn" : d.status === "offline" ? "bad" : "neutral";
        const statusLabel =
          d.status === "connected" ? "Connected" : d.status === "unauthorized" ? "Needs attention" : d.status === "offline" ? "Not ready" : "Not connected";
        const disabled = d.status !== "connected";
        const selected = d.info.id === selectedId;
        const helperCompatibility = d.helperCompatibility ?? "unknown";
        const helperTone = helperCompatibility === "unsupported" ? "bad" : helperCompatibility === "ok" ? "good" : "neutral";
        const helperLabel = helperCompatibility === "unsupported" ? "Helper unsupported" : helperCompatibility === "ok" ? "Helper supported" : "Helper unknown";
        return (
          <button
            key={d.info.id}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(d.info.id)}
            className={[
              "w-full overflow-hidden rounded-[28px] bg-[linear-gradient(165deg,rgba(255,255,255,0.96),rgba(240,249,255,0.72))] text-left ring-1 transition backdrop-blur-sm",
              selected ? "ring-cyan-400/75 shadow-[0_22px_44px_-30px_rgba(6,182,212,0.85)]" : "ring-emerald-900/15",
              disabled ? "opacity-60" : "hover:ring-teal-500/35"
            ].join(" ")}
          >
            <div className="bg-gradient-to-br from-white via-slate-50 to-cyan-50/40 px-5 py-5 sm:px-6 sm:py-6 ring-1 ring-inset ring-slate-300/65">
              <div className="flex items-start justify-between gap-3">
                <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-stone-500">Phone</div>
                <Badge tone={tone} label={statusLabel} />
              </div>
              <div className="mt-2">
                <Badge tone={helperTone} label={helperLabel} />
              </div>
              <div className="mt-4 grid place-items-center">
                <SmartphoneIllustration className="h-20 w-20" />
              </div>
            </div>

            <div className="px-5 pb-5 pt-4 sm:px-6 sm:pb-6 sm:pt-5">
              <div className="min-w-0">
                <div className="truncate text-lg font-extrabold tracking-tight text-stone-900">{d.info.name}</div>
                <div className="mt-1 truncate text-sm text-stone-600">
                  {d.info.model} • Android {d.info.androidVersion}
                </div>
                {d.detail ? <div className="mt-2 text-xs text-stone-500">{d.detail}</div> : null}
              </div>
            </div>
          </button>
        );
      })}
      {extras}
    </div>
  );

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="text-2xl font-extrabold tracking-tight text-stone-900">{title}</div>
      {devices.length === 0 ? (
        <div className="space-y-3">
          <div className="rounded-3xl bg-stone-100/80 p-6 text-base font-semibold text-stone-700 ring-1 ring-emerald-900/10">{emptyHint}</div>
          {extras ? <div className="grid gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-3">{extras}</div> : null}
        </div>
      ) : (
        cards
      )}
    </div>
  );
}
