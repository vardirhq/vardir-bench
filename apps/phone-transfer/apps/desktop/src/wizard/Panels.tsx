import { useEffect, useState, type ReactNode } from "react";
import type { CloneSetupProbeResult, CloneTaskKey, DeviceInfo, DeviceSlot, PermissionKey, TransferLog, TransferReport } from "../model/types";
import type { IosBackendStatus, IosFirmwareArtifact, IosFirmwarePreflight, IosFirmwareStage, IosScanResult } from "../native/ios";
import { PiHeartbeatBold, PiPhoneCallBold } from "react-icons/pi";
import { PiBatteryChargingVerticalFill, PiGaugeBold } from "react-icons/pi";
import { AnimatePresence, motion } from "framer-motion";
import { PhoneIcon, SmartphoneIllustration } from "../ui/icons";
import { Badge, Button, Dot, InlineStat, Progress } from "../ui/primitives";
import { buildIosWipeConfirmationToken, validateIosWipeConfirmation } from "../ios/restoreSafety";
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
    <nav className="rounded-2xl border border-slate-200 bg-white p-3">
      <div className="px-2 pb-2 text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-500">Journey</div>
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
                  current
                    ? "bg-blue-50 border border-blue-200"
                    : "hover:bg-slate-50",
                  clickable ? "" : "cursor-not-allowed opacity-60 hover:bg-transparent"
                ].join(" ")}
                aria-current={current ? "step" : undefined}
              >
                <span
                  className={[
                    "grid h-8 w-8 shrink-0 place-items-center rounded-full border text-sm font-extrabold",
                    current
                        ? "border-cyan-300/70 bg-white text-slate-900"
                        : done
                        ? "border-emerald-300/70 bg-emerald-50/90 text-emerald-700"
                        : "border-slate-300/60 bg-white/90 text-slate-600"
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
    <div className="mx-auto w-full max-w-4xl space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white px-6 py-6">
        <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-500">Phone Transfer Assistant</div>
        <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">Choose a workflow</h2>
        <p className="mt-2 max-w-[58ch] text-sm leading-6 text-slate-600">Start a transfer, run intake checks, or open iOS utilities. Advanced actions stay inside each workflow.</p>
      </section>

      <section className="grid items-start gap-4 md:grid-cols-2">
        <div className={["rounded-2xl bg-white p-5 border transition", selectedMode === "transfer" ? "border-blue-400 bg-blue-50/40" : "border-slate-200 hover:border-slate-300"].join(" ")}>
          <button type="button" onClick={onChooseTransferMenu} className="w-full text-left" aria-expanded={selectedMode === "transfer"}>
            <div className="flex items-start justify-between gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-lg bg-slate-100 text-slate-700 border border-slate-200">
                <PiPhoneCallBold size={20} />
              </span>
              <span className={["inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em]", selectedMode === "transfer" ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200" : "bg-slate-100 text-slate-500 ring-1 ring-slate-200"].join(" ")}>
                {selectedMode === "transfer" ? "Selected" : "Available"}
              </span>
            </div>
            <div className="mt-4 text-lg font-bold text-slate-900">Transfer</div>
            <div className="mt-1 text-sm text-slate-600">Move content from one device to another or save a backup to the desk.</div>
          </button>
          <AnimatePresence initial={false}>
            {selectedMode === "transfer" ? (
              <motion.div
                key="transfer-options-inline"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                className="mt-4 border-t border-slate-200 pt-4"
              >
                <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">Transfer options</div>
                <div className="mt-2 grid gap-2">
                  <button
                    type="button"
                    onClick={onStartTransfer}
                    className="rounded-lg bg-slate-50 px-4 py-3 text-left border border-slate-200 transition hover:bg-slate-100"
                  >
                    <div className="text-sm font-semibold text-slate-900">Android Phone Transfer</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenIosFlow("clone")}
                    className="rounded-lg bg-slate-50 px-4 py-3 text-left border border-slate-200 transition hover:bg-slate-100"
                  >
                    <div className="text-sm font-semibold text-slate-900">iOS to iOS Clone</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenIosFlow("backup_restore")}
                    className="rounded-lg bg-slate-50 px-4 py-3 text-left border border-slate-200 transition hover:bg-slate-100"
                  >
                    <div className="text-sm font-semibold text-slate-900">iOS Backup & Restore</div>
                  </button>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>

        <div className={["rounded-2xl bg-white p-5 border transition", selectedMode === "diagnostics" ? "border-blue-400 bg-blue-50/40" : "border-slate-200 hover:border-slate-300"].join(" ")}>
          <button type="button" onClick={onChooseDiagnostics} className="w-full text-left" aria-expanded={selectedMode === "diagnostics"}>
            <div className="flex items-start justify-between gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-lg bg-slate-100 text-slate-700 border border-slate-200">
                <PiHeartbeatBold size={20} />
              </span>
              <span className={["inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em]", selectedMode === "diagnostics" ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200" : "bg-slate-100 text-slate-500 ring-1 ring-slate-200"].join(" ")}>
                {selectedMode === "diagnostics" ? "Selected" : "Available"}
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
                className="mt-4 border-t border-slate-200 pt-4"
              >
                <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">Diagnostic track</div>
                <div className="mt-2 grid gap-2">
                  <button
                    type="button"
                    onClick={() => onChooseDiagnosticsTrack("battery")}
                    className="rounded-lg bg-slate-50 px-4 py-3 text-left border border-slate-200 transition hover:bg-slate-100"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">Battery Drain Test</span>
                      <PiBatteryChargingVerticalFill size={16} className="text-slate-500" />
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onChooseDiagnosticsTrack("health")}
                    className="rounded-lg bg-slate-50 px-4 py-3 text-left border border-slate-200 transition hover:bg-slate-100"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">Charging Check</span>
                      <PiGaugeBold size={16} className="text-slate-500" />
                    </div>
                  </button>
                </div>
                <div className="mt-3 border-t border-slate-200 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">iOS utilities</div>
                    <div className="text-[10px] font-semibold text-slate-500">{iosSummaryLabel}</div>
                  </div>
                  <div className="mt-2 grid gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenIosFlow("readiness")}
                      className="rounded-lg bg-slate-50 px-4 py-3 text-left border border-slate-200 transition hover:bg-slate-100"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">iOS Readiness</span>
                        <span className={["inline-block h-2 w-2 rounded-full", iosToolsReady ? "bg-emerald-500" : "bg-amber-500"].join(" ")} />
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenIosFlow("firmware")}
                      className="rounded-lg bg-slate-50 px-4 py-3 text-left border border-slate-200 transition hover:bg-slate-100"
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
  iosRestoreConfirmState,
  iosBackupEncryptedDefault,
  onRefreshIos,
  onCancelRestoreConfirm,
  onConfirmRestoreIosDevice,
  onPairIosDevice,
  onBackupIosDevice,
  onRestoreFromBackupIosDevice,
  onUpdateIosDevice,
  onRestoreIosDevice,
  onCloneIosDevices,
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
  iosRestoreConfirmState: {
    udid: string;
    deviceLabel: string;
    preflight: IosFirmwarePreflight;
    artifact: IosFirmwareArtifact | null;
  } | null;
  iosBackupEncryptedDefault: boolean;
  onRefreshIos: () => void;
  onCancelRestoreConfirm: () => void;
  onConfirmRestoreIosDevice: () => void;
  onPairIosDevice: (udid: string) => void;
  onBackupIosDevice: (udid: string, passphrase: string | undefined, encrypted: boolean) => void;
  onRestoreFromBackupIosDevice: (udid: string, passphrase: string | undefined) => void;
  onUpdateIosDevice: (udid: string) => void;
  onRestoreIosDevice: (udid: string) => void;
  onCloneIosDevices: (sourceUdid: string, targetUdid: string, passphrase: string | undefined) => void;
  onBack: () => void;
}) {
  type IosTask = "clone" | "overview" | "wipe_restore" | "update" | "backup" | "restore_backup" | "readiness";
  const iosDevices = iosScanData?.devices ?? [];
  const iosReadyCount = iosDevices.filter((d) => d.state === "ready").length;
  const readyDevices = iosDevices.filter((d) => d.state === "ready");
  const normalReadyDevices = readyDevices.filter((d) => d.mode === "normal");
  const updateEligibleDevices = iosDevices.filter((d) => d.mode === "normal" || d.mode === "recovery");
  const wipeEligibleDevices = iosDevices.filter((d) => d.mode === "normal" || d.mode === "recovery" || d.mode === "dfu");
  const mapInitialFlowToTask = (flow?: "pick" | "clone" | "backup_restore" | "firmware" | "readiness"): IosTask => {
    switch (flow) {
      case "clone": return "clone";
      case "firmware": return "wipe_restore";
      case "backup_restore": return "backup";
      case "readiness": return "readiness";
      case "pick":
      default: return "overview";
    }
  };
  const [activeTask, setActiveTask] = useState<IosTask>(() => mapInitialFlowToTask(initialFlow));
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  useEffect(() => {
    setActiveTask(mapInitialFlowToTask(initialFlow));
  }, [initialFlow]);
  useEffect(() => {
    const visibleIds = new Set(iosDevices.map((device) => device.udid));
    if (selectedDeviceId && visibleIds.has(selectedDeviceId)) {
      return;
    }
    const firstChoice =
      wipeEligibleDevices[0]?.udid ??
      updateEligibleDevices[0]?.udid ??
      normalReadyDevices[0]?.udid ??
      iosDevices[0]?.udid ??
      "";
    setSelectedDeviceId(firstChoice);
  }, [iosDevices, normalReadyDevices, selectedDeviceId, updateEligibleDevices, wipeEligibleDevices]);

  useEffect(() => {
    if (!iosOperationProgress) return;
    const op = iosOperationProgress.operation;
    const isWipe = op === "Restore (Wipe)" || op === "Quick Preflight" || op === "Firmware Preparation";
    if (isWipe) setActiveTask("wipe_restore");
    else if (op === "Update iOS") setActiveTask("update");
    else if (op === "Backup to Disk") setActiveTask("backup");
    else if (op === "Restore from Backup") setActiveTask("restore_backup");
    else if (op === "Clone iOS→iOS") setActiveTask("clone");
  }, [iosOperationProgress]);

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
  const iosBusy = iosOperationProgress?.status === "running";
  const selectedDevice = iosDevices.find((device) => device.udid === selectedDeviceId) ?? null;
  const activeTaskMeta: Record<IosTask, { label: string; eyebrow: string; description: string }> = {
    clone: {
      label: "Clone iPhone",
      eyebrow: "iOS → iOS guided clone",
      description: "Backup the source, optionally update the target, then restore. Runs as a single guided operation."
    },
    overview: {
      label: "Overview",
      eyebrow: "iOS workspace",
      description: "Run one focused technician task at a time. Device selection and action controls stay on the same screen."
    },
    wipe_restore: {
      label: "Wipe Restore",
      eyebrow: "Destructive recovery",
      description: "Preflight, verify the exact device, then run a signed wipe restore for normal, recovery, or DFU mode."
    },
    update: {
      label: "Update iOS",
      eyebrow: "Non-destructive maintenance",
      description: "Run an in-place firmware update on a normal or recovery-mode device."
    },
    backup: {
      label: "Backup to Disk",
      eyebrow: "Data safety",
      description: "Create an encrypted or unencrypted local backup from a ready iPhone."
    },
    restore_backup: {
      label: "Restore from Backup",
      eyebrow: "Data recovery",
      description: "Apply a chosen backup folder to a ready iPhone."
    },
    readiness: {
      label: "Device Readiness",
      eyebrow: "Readiness and trust",
      description: "Inspect trust, pairing, lock, and mode state for every connected iPhone."
    }
  };
  const visibleActionDevices =
    activeTask === "wipe_restore"
      ? wipeEligibleDevices
      : activeTask === "update"
        ? updateEligibleDevices
        : activeTask === "backup" || activeTask === "restore_backup"
          ? normalReadyDevices
          : iosDevices;
  const selectedActionDevice =
    visibleActionDevices.find((device) => device.udid === selectedDeviceId) ??
    selectedDevice ??
    visibleActionDevices[0] ??
    null;
  const showProgressCard = !!iosOperationProgress;
  const [restoreAcknowledged, setRestoreAcknowledged] = useState(false);
  const [restoreConfirmationText, setRestoreConfirmationText] = useState("");
  const [backupPassphrase, setBackupPassphrase] = useState("");
  const [restorePassphrase, setRestorePassphrase] = useState("");
  const [cloneSourceId, setCloneSourceId] = useState("");
  const [cloneTargetId, setCloneTargetId] = useState("");
  const [clonePassphrase, setClonePassphrase] = useState("");
  const confirmationToken = iosRestoreConfirmState ? buildIosWipeConfirmationToken(iosRestoreConfirmState.udid) : "ERASE";
  const restoreConfirmReady =
    !!iosRestoreConfirmState &&
    restoreAcknowledged &&
    validateIosWipeConfirmation(iosRestoreConfirmState.udid, restoreConfirmationText);
  const workspaceCard = "rounded-2xl border border-slate-200 bg-white";
  const railButton = (task: IosTask, dangerous = false) =>
    [
      "w-full rounded-2xl border px-4 py-3 text-left transition",
      activeTask === task
        ? dangerous
          ? "border-rose-300 bg-rose-50 text-rose-800"
          : "border-blue-200 bg-blue-50 text-blue-700"
        : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
    ].join(" ");
  const summaryTone =
    iosOperationProgress?.status === "completed" ? "good" : iosOperationProgress?.status === "failed" ? "bad" : "warn";
  const renderDevicePicker = (devices: typeof iosDevices, emptyHint: string) => (
    devices.length > 0 ? (
      <div className="flex flex-wrap gap-2">
        {devices.map((device) => (
          <button
            key={device.udid}
            type="button"
            onClick={() => setSelectedDeviceId(device.udid)}
            className={[
              "rounded-full border px-3 py-2 text-sm font-semibold transition",
              selectedActionDevice?.udid === device.udid
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
            ].join(" ")}
          >
            {device.name ?? device.product_type ?? device.udid}
          </button>
        ))}
      </div>
    ) : (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-sm text-slate-600">{emptyHint}</div>
    )
  );
  const renderSelectedDeviceSummary = (device: (typeof iosDevices)[number] | null, detailFallback: string) => (
    device ? (
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl bg-slate-50 px-4 py-3">
          <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">Device</div>
          <div className="mt-1 text-sm font-semibold text-slate-900">{device.name ?? "iPhone/iPad"}</div>
          <div className="mt-1 text-xs text-slate-600">{device.product_type ?? device.model_identifier ?? device.udid}</div>
        </div>
        <div className="rounded-2xl bg-slate-50 px-4 py-3">
          <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">Mode</div>
          <div className="mt-1 text-sm font-semibold text-slate-900">{device.mode ?? "unknown"}</div>
          <div className="mt-1 text-xs text-slate-600">{device.ecid ? `ECID ${device.ecid}` : `Ref ${device.udid}`}</div>
        </div>
        <div className="rounded-2xl bg-slate-50 px-4 py-3">
          <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">State</div>
          <div className="mt-1 text-sm font-semibold text-slate-900">{device.state.replaceAll("_", " ")}</div>
          <div className="mt-1 text-xs text-slate-600">iOS {device.ios_version ?? "unknown"}</div>
        </div>
        <div className="rounded-2xl bg-slate-50 px-4 py-3">
          <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">Operator note</div>
          <div className="mt-1 text-xs text-slate-700">{device.detail ?? detailFallback}</div>
        </div>
      </div>
    ) : (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-sm text-slate-600">{detailFallback}</div>
    )
  );
  const renderReadinessList = () => (
    iosDevices.length === 0 ? (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-sm text-slate-600">No iPhone/iPad detected.</div>
    ) : (
      <div className="space-y-3">
        {iosDevices.map((device) => (
          <div key={device.udid} className="rounded-2xl border border-slate-200 bg-white px-4 py-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900">{device.name ?? "iPhone/iPad"}</div>
                <div className="mt-1 text-xs text-slate-500">
                  {device.product_type ?? device.model_identifier ?? "Unknown model"} • iOS {device.ios_version ?? "?"}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {device.ecid ? `ECID ${device.ecid}` : `Ref ${device.udid}`} • {device.mode ?? "unknown"} mode
                </div>
              </div>
              <Badge tone={device.state === "ready" ? "good" : "warn"} label={device.state === "ready" ? "Ready" : device.state.replaceAll("_", " ")} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
              <span className={device.readiness.connected ? "text-emerald-700" : "text-rose-700"}>{device.readiness.connected ? "✓" : "•"} Connected</span>
              <span className={device.readiness.unlocked ? "text-emerald-700" : "text-rose-700"}>{device.readiness.unlocked ? "✓" : "•"} Unlocked</span>
              <span className={device.readiness.trusted ? "text-emerald-700" : "text-rose-700"}>{device.readiness.trusted ? "✓" : "•"} Trusted</span>
              <span className={device.readiness.paired ? "text-emerald-700" : "text-rose-700"}>{device.readiness.paired ? "✓" : "•"} Paired</span>
              {device.readiness.passcode_required ? <span className="text-amber-700">Passcode required</span> : null}
              {device.readiness.trust_prompt_pending ? <span className="text-amber-700">Trust prompt pending</span> : null}
            </div>
            {device.detail ? <div className="mt-3 text-xs text-slate-600">{device.detail}</div> : null}
            {!device.readiness.paired || !device.readiness.trusted ? (
              <div className="mt-3">
                <Button variant="secondary" disabled={iosBusy || device.mode !== "normal"} onClick={() => onPairIosDevice(device.udid)}>
                  {device.mode === "normal" ? "Attempt Pair" : "Pairing requires normal mode"}
                </Button>
              </div>
            ) : null}
          </div>
        ))}
      </div>
    )
  );
  useEffect(() => {
    if (!iosRestoreConfirmState) {
      setRestoreAcknowledged(false);
      setRestoreConfirmationText("");
    }
  }, [iosRestoreConfirmState]);
  let mainPane: ReactNode;
  if (activeTask === "overview") {
    mainPane = (
      <div className="space-y-6">
        <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
          <div className={`${workspaceCard} p-6`}>
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500">Operator summary</div>
            <div className="mt-3 text-2xl font-bold tracking-tight text-slate-950">Use one focused task at a time.</div>
            <div className="mt-2 max-w-[60ch] text-sm leading-6 text-slate-600">
              This workspace keeps iPhone maintenance actions explicit: select the device, review readiness, run the task, and inspect the result without hidden step navigation.
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <button type="button" className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left transition hover:border-slate-300 hover:bg-white" onClick={() => setActiveTask("backup")}>
                <div className="text-sm font-semibold text-slate-900">1. Backup source iPhone</div>
                <div className="mt-1 text-xs leading-5 text-slate-600">Create the local backup that will be used for clone or recovery work.</div>
              </button>
              <button type="button" className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left transition hover:border-slate-300 hover:bg-white" onClick={() => setActiveTask("update")}>
                <div className="text-sm font-semibold text-slate-900">2. Update target iPhone</div>
                <div className="mt-1 text-xs leading-5 text-slate-600">Bring a target device to a compatible firmware level before restoring data.</div>
              </button>
              <button type="button" className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left transition hover:border-slate-300 hover:bg-white" onClick={() => setActiveTask("restore_backup")}>
                <div className="text-sm font-semibold text-slate-900">3. Restore backup</div>
                <div className="mt-1 text-xs leading-5 text-slate-600">Apply the chosen backup folder to a ready target device.</div>
              </button>
            </div>
          </div>
          <div className={`${workspaceCard} p-6`}>
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500">Connected devices</div>
            <div className="mt-4 grid gap-3">
              <div className="rounded-2xl bg-slate-50 px-4 py-3">
                <InlineStat label="Visible" value={String(iosDevices.length)} />
              </div>
              <div className="rounded-2xl bg-slate-50 px-4 py-3">
                <InlineStat label="Ready" value={String(iosReadyCount)} />
              </div>
              <div className="rounded-2xl bg-slate-50 px-4 py-3">
                <InlineStat label="Recovery/DFU" value={String(iosDevices.filter((device) => device.mode === "recovery" || device.mode === "dfu").length)} />
              </div>
            </div>
          </div>
        </div>
        {renderReadinessList()}
      </div>
    );
  } else if (activeTask === "wipe_restore") {
    mainPane = (
      <div className="space-y-6">
        <div className={workspaceCard + " p-6"}>
          <div className="text-sm font-semibold text-slate-900">Select device for wipe restore</div>
          <div className="mt-3">{renderDevicePicker(wipeEligibleDevices, "Connect a normal, recovery, or DFU-mode iPhone to begin.")}</div>
          <div className="mt-5">{renderSelectedDeviceSummary(selectedActionDevice, "Select a connected iPhone to see restore details.")}</div>
        </div>
        <div className={workspaceCard + " p-6"}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-slate-900">Wipe restore</div>
              <div className="mt-1 text-sm text-slate-600">
                Runs restore preflight first, then opens the destructive confirmation with IPSW and readiness checks.
              </div>
            </div>
            <Button variant="danger" disabled={!selectedActionDevice || iosBusy} onClick={() => selectedActionDevice && onRestoreIosDevice(selectedActionDevice.udid)}>
              Run Wipe Restore
            </Button>
          </div>
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            This is a technician-only destructive action. Recovery and DFU mode are supported. The device-specific confirmation and IPSW verification appear before flashing starts.
          </div>
        </div>
        {iosOperationProgress?.operation === "Firmware Preparation" && iosOperationProgress.status === "running" ? (
          <div className={workspaceCard + " p-6"}>
            <div className="text-sm font-semibold text-slate-900">Preparing firmware</div>
            <div className="mt-2 text-sm leading-6 text-slate-600">
              Signed IPSW resolution and download happen here. This can take time on the first run, especially when the firmware is not already cached on this workstation.
            </div>
            <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
              {iosActionMsg ?? "Preparing firmware…"}
            </div>
          </div>
        ) : null}
        {iosRestoreConfirmState ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-rose-700">Awaiting confirmation</div>
                <div className="mt-2 text-xl font-bold tracking-tight text-rose-950">Preflight passed. Review the exact restore target before flashing.</div>
              </div>
              <Badge tone="warn" label="Destructive" />
            </div>
            <div className="mt-4 grid gap-3 text-sm text-slate-700 sm:grid-cols-2">
              <div className="rounded-2xl border border-rose-200 bg-white px-4 py-3">
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">Device</div>
                <div className="mt-1 font-semibold text-slate-900">{iosRestoreConfirmState.deviceLabel}</div>
                <div className="mt-1 text-xs text-slate-600">{iosRestoreConfirmState.udid}</div>
              </div>
              <div className="rounded-2xl border border-rose-200 bg-white px-4 py-3">
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">Firmware</div>
                <div className="mt-1 font-semibold text-slate-900">
                  {iosRestoreConfirmState.artifact ? `${iosRestoreConfirmState.artifact.version} (${iosRestoreConfirmState.artifact.buildid})` : "Resolved during preflight"}
                </div>
                <div className="mt-1 text-xs text-slate-600">
                  {iosRestoreConfirmState.artifact?.local_path ?? "IPSW cached/downloaded and verified during preflight"}
                </div>
              </div>
            </div>
            {iosRestoreConfirmState.preflight.checks.length ? (
              <div className="mt-4 rounded-2xl border border-slate-200 bg-white px-4 py-4">
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">Preflight checks</div>
                <div className="mt-3 space-y-2">
                  {iosRestoreConfirmState.preflight.checks.map((check) => (
                    <div key={check.key} className="flex items-start gap-3 rounded-2xl bg-slate-50 px-3 py-3">
                      <span className={check.ok ? "text-emerald-700" : "text-rose-700"}>{check.ok ? "✓" : "•"}</span>
                      <div>
                        <div className="text-sm font-semibold text-slate-900">{check.label}</div>
                        <div className="mt-1 text-xs text-slate-600">{check.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            <label className="mt-4 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 rounded border-amber-300"
                checked={restoreAcknowledged}
                onChange={(event) => setRestoreAcknowledged(event.target.checked)}
              />
              <span>I confirm this is the correct device, customer data has been accounted for, and I want to start an irreversible wipe restore.</span>
            </label>
            <label className="mt-4 block">
              <div className="text-sm font-semibold text-slate-900">
                Type <span className="font-mono">{confirmationToken}</span> to continue
              </div>
              <input
                type="text"
                value={restoreConfirmationText}
                onChange={(event) => setRestoreConfirmationText(event.target.value)}
                className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none ring-0 focus:border-cyan-400"
                placeholder="Type the confirmation token"
              />
            </label>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={onCancelRestoreConfirm}>
                Cancel
              </Button>
              <Button variant="danger" disabled={!restoreConfirmReady} onClick={onConfirmRestoreIosDevice}>
                Start Wipe Restore
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    );
  } else if (activeTask === "update") {
    const updateBlocked = selectedActionDevice?.mode === "dfu";
    mainPane = (
      <div className="space-y-6">
        <div className={workspaceCard + " p-6"}>
          <div className="text-sm font-semibold text-slate-900">Select device for update</div>
          <div className="mt-3">{renderDevicePicker(updateEligibleDevices, "Connect a normal or recovery-mode iPhone to run an update.")}</div>
          <div className="mt-5">{renderSelectedDeviceSummary(selectedActionDevice, "Select a connected iPhone to review update readiness.")}</div>
        </div>
        <div className={workspaceCard + " p-6"}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-slate-900">In-place firmware update</div>
              <div className="mt-1 text-sm text-slate-600">Use this when the device is recoverable and you want to avoid a full wipe.</div>
            </div>
            <Button variant="primary" disabled={!selectedActionDevice || !!updateBlocked || iosBusy} onClick={() => selectedActionDevice && onUpdateIosDevice(selectedActionDevice.udid)}>
              Start Update
            </Button>
          </div>
          {updateBlocked ? (
            <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
              DFU mode supports wipe restore only. Move the device to recovery or normal mode to use update.
            </div>
          ) : null}
        </div>
      </div>
    );
  } else if (activeTask === "backup") {
    mainPane = (
      <div className="space-y-6">
        <div className={workspaceCard + " p-6"}>
          <div className="text-sm font-semibold text-slate-900">Select device to back up</div>
          <div className="mt-3">{renderDevicePicker(normalReadyDevices, "A ready normal-mode iPhone is required for backup.")}</div>
          <div className="mt-5">{renderSelectedDeviceSummary(selectedActionDevice, "Select a ready iPhone to create a disk backup.")}</div>
        </div>
        <div className={workspaceCard + " p-6"}>
          <div className="text-sm font-semibold text-slate-900">Backup to disk</div>
          {iosBackupEncryptedDefault ? (
            <div className="mt-4">
              <label className="block text-sm font-semibold text-slate-900">Backup passphrase</label>
              <input
                type="password"
                value={backupPassphrase}
                onChange={(e) => setBackupPassphrase(e.target.value)}
                placeholder="Minimum 8 characters"
                className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-cyan-400"
              />
              <div className="mt-1 text-xs text-slate-500">Required for encrypted backup. Store it safely — you'll need it to restore.</div>
            </div>
          ) : (
            <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              Encrypted backup is off. This backup may be incomplete for restore/migration purposes. Enable "Encrypt iOS Backup by Default" in Settings → iOS.
            </div>
          )}
          <div className="mt-5 flex justify-end">
            <Button
              variant="primary"
              disabled={!selectedActionDevice || selectedActionDevice.mode !== "normal" || iosBusy || (iosBackupEncryptedDefault && backupPassphrase.trim().length < 8)}
              onClick={() => selectedActionDevice && onBackupIosDevice(selectedActionDevice.udid, iosBackupEncryptedDefault ? backupPassphrase.trim() : undefined, iosBackupEncryptedDefault)}
            >
              Create Backup
            </Button>
          </div>
        </div>
      </div>
    );
  } else if (activeTask === "restore_backup") {
    mainPane = (
      <div className="space-y-6">
        <div className={workspaceCard + " p-6"}>
          <div className="text-sm font-semibold text-slate-900">Select target device</div>
          <div className="mt-3">{renderDevicePicker(normalReadyDevices, "A ready normal-mode iPhone is required to restore a backup.")}</div>
          <div className="mt-5">{renderSelectedDeviceSummary(selectedActionDevice, "Select the target iPhone for backup restore.")}</div>
        </div>
        <div className={workspaceCard + " p-6"}>
          <div className="text-sm font-semibold text-slate-900">Restore from backup folder</div>
          <div className="mt-4">
            <label className="block text-sm font-semibold text-slate-900">Backup passphrase</label>
            <input
              type="password"
              value={restorePassphrase}
              onChange={(e) => setRestorePassphrase(e.target.value)}
              placeholder="Leave blank if backup is not encrypted"
              className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-cyan-400"
            />
          </div>
          <div className="mt-5 flex justify-end">
            <Button
              variant="primary"
              disabled={!selectedActionDevice || selectedActionDevice.mode !== "normal" || iosBusy}
              onClick={() => selectedActionDevice && onRestoreFromBackupIosDevice(selectedActionDevice.udid, restorePassphrase.trim() || undefined)}
            >
              Restore Backup
            </Button>
          </div>
        </div>
      </div>
    );
  } else if (activeTask === "clone") {
    const effectiveSourceId = cloneSourceId || normalReadyDevices[0]?.udid || "";
    const effectiveTargetId = cloneTargetId;
    const cloneSourceDevice = iosDevices.find((d) => d.udid === effectiveSourceId) ?? null;
    const cloneTargetDevice = iosDevices.find((d) => d.udid === effectiveTargetId) ?? null;
    const cloneReady = !!effectiveSourceId && !!effectiveTargetId && effectiveSourceId !== effectiveTargetId && !iosBusy;
    mainPane = (
      <div className="space-y-6">
        <div className={workspaceCard + " p-6"}>
          <div className="text-sm font-semibold text-slate-900">Source device (backup from)</div>
          <div className="mt-3">
            {normalReadyDevices.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {normalReadyDevices.map((device) => (
                  <button
                    key={device.udid}
                    type="button"
                    onClick={() => setCloneSourceId(device.udid)}
                    className={[
                      "rounded-full border px-3 py-2 text-sm font-semibold transition",
                      effectiveSourceId === device.udid
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                    ].join(" ")}
                  >
                    {device.name ?? device.product_type ?? device.udid}
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-sm text-slate-600">Connect a ready normal-mode iPhone as the source.</div>
            )}
          </div>
          {cloneSourceDevice ? (
            <div className="mt-5">{renderSelectedDeviceSummary(cloneSourceDevice, "Source device")}</div>
          ) : null}
        </div>
        <div className={workspaceCard + " p-6"}>
          <div className="text-sm font-semibold text-slate-900">Target device (restore to)</div>
          <div className="mt-1 text-xs text-slate-500">Can be in normal, recovery, or DFU mode. Will be updated if firmware is older than source.</div>
          <div className="mt-3">
            {iosDevices.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {iosDevices.map((device) => (
                  <button
                    key={device.udid}
                    type="button"
                    onClick={() => setCloneTargetId(device.udid)}
                    className={[
                      "rounded-full border px-3 py-2 text-sm font-semibold transition",
                      effectiveTargetId === device.udid
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                    ].join(" ")}
                  >
                    {device.name ?? device.product_type ?? device.udid}
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-sm text-slate-600">Connect the target iPhone to receive the clone.</div>
            )}
          </div>
          {cloneTargetDevice ? (
            <div className="mt-5">{renderSelectedDeviceSummary(cloneTargetDevice, "Target device")}</div>
          ) : null}
          {effectiveSourceId && effectiveTargetId && effectiveSourceId === effectiveTargetId ? (
            <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">Source and target are the same device. Choose a different target.</div>
          ) : null}
        </div>
        <div className={workspaceCard + " p-6"}>
          <div className="text-sm font-semibold text-slate-900">Backup passphrase</div>
          <div className="mt-4">
            <input
              type="password"
              value={clonePassphrase}
              onChange={(e) => setClonePassphrase(e.target.value)}
              placeholder="Recommended — used for both backup and restore"
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-cyan-400"
            />
            <div className="mt-1 text-xs text-slate-500">Leave blank for an unencrypted backup. Same passphrase used for backup and restore.</div>
          </div>
          <div className="mt-5 flex justify-end">
            <Button
              variant="primary"
              disabled={!cloneReady}
              onClick={() => { if (effectiveSourceId && effectiveTargetId) onCloneIosDevices(effectiveSourceId, effectiveTargetId, clonePassphrase.trim() || undefined); }}
            >
              Start Clone
            </Button>
          </div>
        </div>
      </div>
    );
  } else {
    mainPane = (
      <div className="space-y-6">
        <div className={workspaceCard + " p-6"}>
          <div className="text-sm font-semibold text-slate-900">Connected iPhone readiness</div>
          <div className="mt-2 text-sm text-slate-600">Trust, pairing, lock state, and device mode are shown inline so the operator can act without leaving the screen.</div>
        </div>
        {renderReadinessList()}
      </div>
    );
  }
  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <section className={workspaceCard + " overflow-hidden"}>
        <div className="border-b border-slate-200 px-6 py-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-500">{activeTaskMeta[activeTask].eyebrow}</div>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">{activeTaskMeta[activeTask].label}</h2>
              <p className="mt-2 max-w-[72ch] text-sm leading-6 text-slate-600">{activeTaskMeta[activeTask].description}</p>
            </div>
            <div className="flex items-center gap-2">
              {iosMockEnabled ? <Badge tone="warn" label="Mock mode" /> : null}
              <Button variant="secondary" onClick={onRefreshIos}>
                Refresh
              </Button>
              <Button variant="secondary" onClick={onBack}>
                Back to Home
              </Button>
            </div>
          </div>
        </div>
        <div className="grid gap-0 xl:grid-cols-[260px_minmax(0,1fr)]">
          <aside className="border-b border-slate-200 bg-slate-50/80 p-4 xl:border-b-0 xl:border-r">
            <div className="space-y-2">
              <button type="button" className={railButton("overview")} onClick={() => setActiveTask("overview")}>
                <div className="text-sm font-semibold">Overview</div>
                <div className={`mt-1 text-xs ${activeTask === "overview" ? "text-slate-300" : "text-slate-500"}`}>Clone guidance and connected-device summary.</div>
              </button>
              <button type="button" className={railButton("clone")} onClick={() => setActiveTask("clone")}>
                <div className="text-sm font-semibold">Clone iPhone</div>
                <div className={`mt-1 text-xs ${activeTask === "clone" ? "text-slate-300" : "text-slate-500"}`}>Backup source, update if needed, restore to target.</div>
              </button>
              <button type="button" className={railButton("wipe_restore", true)} onClick={() => setActiveTask("wipe_restore")}>
                <div className="text-sm font-semibold">Wipe Restore</div>
                <div className={`mt-1 text-xs ${activeTask === "wipe_restore" ? "text-rose-100" : "text-slate-500"}`}>Signed restore for normal, recovery, and DFU mode.</div>
              </button>
              <button type="button" className={railButton("update")} onClick={() => setActiveTask("update")}>
                <div className="text-sm font-semibold">Update iOS</div>
                <div className={`mt-1 text-xs ${activeTask === "update" ? "text-slate-300" : "text-slate-500"}`}>In-place firmware update without a wipe.</div>
              </button>
              <button type="button" className={railButton("backup")} onClick={() => setActiveTask("backup")}>
                <div className="text-sm font-semibold">Backup to Disk</div>
                <div className={`mt-1 text-xs ${activeTask === "backup" ? "text-slate-300" : "text-slate-500"}`}>Create the local backup used for clone or recovery work.</div>
              </button>
              <button type="button" className={railButton("restore_backup")} onClick={() => setActiveTask("restore_backup")}>
                <div className="text-sm font-semibold">Restore from Backup</div>
                <div className={`mt-1 text-xs ${activeTask === "restore_backup" ? "text-slate-300" : "text-slate-500"}`}>Apply a chosen backup folder to a ready device.</div>
              </button>
              <button type="button" className={railButton("readiness")} onClick={() => setActiveTask("readiness")}>
                <div className="text-sm font-semibold">Device Readiness</div>
                <div className={`mt-1 text-xs ${activeTask === "readiness" ? "text-slate-300" : "text-slate-500"}`}>Trust, pairing, lock, and mode details for every device.</div>
              </button>
            </div>
            <div className="mt-6 rounded-2xl border border-slate-200 bg-white px-4 py-4">
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">Backend status</div>
              <div className="mt-3 flex items-center gap-2 text-sm text-slate-700">
                <span className={["inline-block h-2.5 w-2.5 rounded-full", iosBackend?.ready ? "bg-emerald-500" : "bg-amber-500"].join(" ")} />
                <span>{iosBackend?.ready ? "iOS tools ready" : "Setup required"}</span>
              </div>
              <div className="mt-3 text-xs text-slate-500">
                {iosLastScanAt ? `Last scan ${new Date(iosLastScanAt).toLocaleTimeString()}` : "Waiting for first scan…"}
              </div>
              <div className="mt-4 grid gap-2">
                <div className="rounded-lg bg-slate-50 px-3 py-2">
                  <InlineStat label="Visible devices" value={String(iosDevices.length)} />
                </div>
                <div className="rounded-lg bg-slate-50 px-3 py-2">
                  <InlineStat label="Ready" value={String(iosReadyCount)} />
                </div>
              </div>
            </div>
          </aside>
          <div className="space-y-4 p-4 sm:p-6">
            {showProgressCard ? (
              <div className={workspaceCard + " p-5"}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">Live task state</div>
                    <div className="mt-1 text-lg font-semibold text-slate-950">{iosOperationProgress?.operation}</div>
                  </div>
                  <Badge tone={summaryTone} label={iosOperationProgress?.status ?? "idle"} />
                </div>
                <div className="mt-4">
                  <Progress value={opProgress} />
                </div>
                {opStages.length > 0 ? <div className="mt-2 text-sm text-slate-600">{stageLabel(opStages[Math.max(currentIdx, 0)]?.stage ?? opStages[0]!.stage)}</div> : null}
              </div>
            ) : null}
            {iosActionMsg ? (
              <div className={workspaceCard + ` px-4 py-3 text-sm ${iosOperationProgress?.status === "failed" ? "text-rose-800" : "text-slate-700"}`}>
                {iosActionMsg}
              </div>
            ) : null}
            {iosScanData?.error ? (
              <div className={workspaceCard + " border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"}>
                {iosScanData.error}
              </div>
            ) : null}
            {mainPane}
            {iosShowRawOutput && iosScanData?.raw_list_output ? (
              <details className={workspaceCard + " px-4 py-3"}>
                <summary className="cursor-pointer text-sm font-semibold text-slate-700">Advanced scan output</summary>
                <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap text-[11px] leading-5 text-slate-600">{iosScanData.raw_list_output}</pre>
              </details>
            ) : null}
          </div>
        </div>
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
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="text-lg font-bold tracking-tight text-slate-900">{title}</div>
      <div className="mt-4 space-y-2">
        {checks.map((c) => (
          <div key={c.label} className="flex items-start justify-between gap-3 rounded-lg bg-slate-50 px-4 py-3 border border-slate-200">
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
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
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
        <div key={r.key} className="rounded-2xl border border-slate-200 bg-white p-5">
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
    <div className="min-w-[160px] rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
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
        <div key={r.key} className="rounded-2xl border border-slate-200 bg-white p-5">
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
    <div className="max-h-72 overflow-auto rounded-2xl border border-slate-200 bg-slate-50 p-4 font-mono text-sm leading-6">
      {logs.length === 0 ? (
        <div className="text-slate-500">No logs yet.</div>
      ) : (
        logs.slice(-200).map((l, i) => (
          <div key={i} className="flex gap-3">
            <span className="w-24 shrink-0 text-slate-500">{new Date(l.ts).toLocaleTimeString()}</span>
            <span className={l.level === "error" ? "text-rose-700" : l.level === "warn" ? "text-amber-700" : "text-slate-600"}>[{l.level}]</span>
            <span className="text-slate-700">{l.message}</span>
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
    <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xl font-extrabold tracking-tight text-slate-900">{outcomeLabel}</div>
            <div className="mt-1 text-xs text-slate-600">{new Date(report.createdAtIso).toLocaleString()}</div>
          </div>
          <Badge tone={outcomeTone} label={outcomeLabel} />
        </div>
      </div>
      <div className="grid gap-2 xl:grid-cols-2">
        {report.modules.map((m) => (
          <div key={m.key} className="flex items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-4">
            <div>
              <div className="text-base font-bold tracking-tight text-slate-900">{m.label}</div>
              <div className="mt-1 text-sm text-slate-600">{m.details}</div>
              {m.counts ? (
                <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold text-slate-600">
                  {typeof m.counts.found === "number" ? <span className="rounded-full bg-slate-100 px-2 py-1">Found: {m.counts.found.toLocaleString()}</span> : null}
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
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xl font-extrabold tracking-tight text-slate-900">Clone setup checklist</div>
              <div className="mt-1 text-sm text-slate-600">Finish these steps on the new phone for a complete handoff.</div>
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
          {cloneAssistMsg ? <div className="mt-3 text-sm text-slate-700">{cloneAssistMsg}</div> : null}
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
                          : "bg-slate-100 text-slate-700 border border-slate-200";
                return (
              <div
                key={t.key}
                className={[
                  "w-full rounded-2xl px-4 py-3 text-left ring-1 transition",
                  t.done ? "bg-emerald-50 text-emerald-900 ring-emerald-300/70" : "bg-white text-slate-700 border border-slate-200"
                ].join(" ")}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold tracking-tight">{t.label}</div>
                    <div className="mt-1 text-xs text-slate-600">{t.detail}</div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2 py-1 text-[11px] font-semibold ring-1 ${probeTone}`}>{probeLabel}</span>
                      {probe?.checkedAtIso ? <span className="text-[11px] text-slate-500">Last checked {new Date(probe.checkedAtIso).toLocaleTimeString()}</span> : null}
                    </div>
                    {probe?.detail ? <div className="mt-1 text-xs text-slate-600">{probe.detail}</div> : null}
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
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xl font-extrabold tracking-tight text-slate-900">App migration assistant</div>
            <div className="mt-1 text-sm text-slate-600">Compare source and target app installs to find missing apps.</div>
          </div>
          <Button variant="secondary" disabled={!canAnalyzeAppMigration || appMigrationBusy} onClick={onAnalyzeAppMigration}>
            {appMigrationBusy ? "Analyzing…" : "Analyze apps"}
          </Button>
        </div>
        {appMigrationMsg ? <div className="mt-3 text-sm text-slate-700">{appMigrationMsg}</div> : null}
        {report.appMigration ? (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
              <span className="rounded-full bg-slate-100 px-2 py-1 ring-1 ring-slate-300/70">Source apps: {report.appMigration.sourcePackageCount}</span>
              <span className="rounded-full bg-slate-100 px-2 py-1 ring-1 ring-slate-300/70">Target apps: {report.appMigration.targetPackageCount}</span>
              <span className="rounded-full bg-cyan-50 px-2 py-1 text-cyan-800 ring-1 ring-cyan-300/70">Missing: {report.appMigration.missingPackages.length}</span>
            </div>
            {report.appMigration.missingPackages.length > 0 ? (
              <div className="max-h-56 overflow-auto rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-300/70">
                <div className="text-xs font-semibold uppercase tracking-[0.1em] text-slate-500">Missing package IDs</div>
                <div className="mt-2 space-y-1 font-mono text-xs text-slate-700">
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
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="text-xl font-extrabold tracking-tight text-slate-900">Cleanup summary</div>
          <div className="mt-1 text-sm text-slate-600">Post-transfer cleanup actions and outcomes.</div>
          <div className="mt-4 grid gap-2">
            {report.cleanup.actions.map((a) => (
              <div key={a.key} className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-300/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold tracking-tight text-slate-900">{a.label}</div>
                  <Badge tone={!a.attempted ? "neutral" : a.success ? "good" : "bad"} label={!a.attempted ? "Skipped" : a.success ? "Done" : "Issue"} />
                </div>
                {a.detail ? <div className="mt-1 text-xs text-slate-600">{a.detail}</div> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {report.compliance?.enabled ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="text-xl font-extrabold tracking-tight text-slate-900">Compliance summary</div>
          <div className="mt-1 text-sm text-slate-600">Profile: {report.compliance.profile}</div>
          <div className="mt-4 grid gap-2 text-sm text-slate-700">
            <div className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-300/70">Redacted log entries: {report.compliance.redactedLogEntries}</div>
            <div className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-300/70">Redacted module details: {report.compliance.redactedModuleDetails}</div>
            <div className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-300/70">
              Export hash: {report.compliance.reportHashSha256 ?? "Generated when report is saved."}
            </div>
          </div>
        </div>
      ) : null}
      {report.handoff ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xl font-extrabold tracking-tight text-slate-900">Technician handoff</div>
              <div className="mt-1 text-sm text-slate-600">Generated checklist for customer sign-off.</div>
            </div>
            <Badge tone={report.handoff.readinessPct >= 80 ? "good" : report.handoff.readinessPct >= 50 ? "warn" : "neutral"} label={`${report.handoff.readinessPct}% ready`} />
          </div>
          <div className="mt-4 grid gap-2 text-sm text-slate-700">
            {report.handoff.checklist.map((item) => (
              <div key={item.key} className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-300/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900">{item.label}</div>
                  <Badge tone={item.done ? "good" : "neutral"} label={item.done ? "Done" : "Pending"} />
                </div>
                <div className="mt-1 text-xs text-slate-600">{item.detail}</div>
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
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-xl font-extrabold tracking-tight text-slate-900">{title}</div>
          <div className="mt-1 text-sm text-slate-500">{subtitle}</div>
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
              <div className="text-2xl font-extrabold tracking-tight text-slate-900">{device.name}</div>
              <div className="mt-1 text-sm text-slate-600">{device.model}</div>
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-600">
                <InlineStat label="Android" value={device.androidVersion} />
                <Dot />
                <InlineStat label="Battery" value={`${slot.batteryPercent ?? "—"}%`} />
                <Dot />
                <InlineStat label="Free" value={`${slot.storageFreeGb ?? "—"} GB`} />
              </div>
            </>
          ) : (
            <div className="rounded-2xl bg-slate-100 p-5 ring-1 ring-slate-300/70">
              <div className="text-sm font-semibold text-slate-900">{emptyHint}</div>
              <div className="mt-2 text-sm text-slate-700">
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
  return <div className="flex flex-wrap gap-x-6 gap-y-2 text-base font-semibold text-slate-600">{children}</div>;
}

export function DevicePicker({
  title,
  devices,
  selectedId,
  onSelect,
  emptyHint,
  extras
}: {
  title?: string;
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
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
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
              "w-full overflow-hidden rounded-2xl bg-white text-left border transition",
              selected ? "border-blue-500 bg-blue-50/30" : "border-slate-200",
              disabled ? "opacity-60" : "hover:bg-slate-50 hover:border-slate-300"
            ].join(" ")}
          >
            <div className="bg-slate-50 px-4 py-4 border-b border-slate-200">
              <div className="flex items-start justify-between gap-3">
                <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">Phone</div>
                <Badge tone={tone} label={statusLabel} />
              </div>
              <div className="mt-2">
                <Badge tone={helperTone} label={helperLabel} />
              </div>
              <div className="mt-3 grid place-items-center">
                <SmartphoneIllustration className="h-14 w-14" />
              </div>
            </div>

            <div className="px-4 pb-4 pt-3">
              <div className="min-w-0">
                <div className="truncate text-base font-bold tracking-tight text-slate-900">{d.info.name}</div>
                <div className="mt-1 truncate text-sm text-slate-600">
                  {d.info.model} • Android {d.info.androidVersion}
                </div>
                {d.detail ? <div className="mt-2 text-xs text-slate-500">{d.detail}</div> : null}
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
      {title ? <div className="text-2xl font-extrabold tracking-tight text-slate-900">{title}</div> : null}
      {devices.length === 0 ? (
        <div className="space-y-3">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 px-5 py-4 text-base font-semibold text-slate-700">{emptyHint}</div>
          {extras ? <div className="grid gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-3">{extras}</div> : null}
        </div>
      ) : (
        cards
      )}
    </div>
  );
}
