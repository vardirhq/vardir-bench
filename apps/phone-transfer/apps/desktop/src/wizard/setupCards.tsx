import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { PiCheckCircleFill, PiHourglassHighFill, PiPlugChargingFill, PiSparkleFill } from "react-icons/pi";
import type { DeviceConnectionStatus, DeviceInfo } from "../model/types";
import { HELPER_MIN_SDK, estimateApiLevel } from "../helper/compat";
import { Button } from "../ui/primitives";

export type HelperLinkState = {
  lastPingOkAt: number | null;
  lastPingErrorAt: number | null;
  consecutivePingFailures: number;
  lastPingError: string | null;
};

export function adbFriendlyStateLabel(state: string) {
  if (state === "device") return "Connected";
  if (state === "unauthorized") return "Unauthorized (approve prompt)";
  if (state === "offline") return "Offline";
  if (state === "no_permissions") return "No permissions (udev rules needed)";
  return state;
}

export function adbStateToConnStatus(state: string): "connected" | "unauthorized" | "offline" | "empty" {
  if (state === "device") return "connected";
  if (state === "unauthorized") return "unauthorized";
  if (state === "offline" || state === "no_permissions") return "offline";
  return "empty";
}

export const STEP_TRANSITION = { duration: 0.24, ease: [0.22, 1, 0.36, 1] as const };

export function SetupConnectionCard({
  title,
  device,
  connectionStatus,
  helperBusy,
  helperReady,
  linkState,
  helperMsg,
  helperHealth,
  onRetry,
  advanced
}: {
  title: string;
  device: DeviceInfo | null;
  connectionStatus: DeviceConnectionStatus;
  helperBusy: boolean;
  helperReady: boolean;
  linkState: HelperLinkState;
  helperMsg: string | null;
  helperHealth: { ok: boolean; status: number | null; version?: string; bodyText?: string } | null;
  onRetry: () => void;
  advanced: ReactNode;
}) {
  const deviceLabel = device ? `${device.name} • ${device.model}` : "No device selected";
  const deviceApi = device ? estimateApiLevel(device.androidVersion) : null;
  const unsupportedBySdk = typeof deviceApi === "number" && deviceApi < HELPER_MIN_SDK;
  const connected = connectionStatus === "connected";
  const dropped = connected && !helperReady && !helperBusy && !unsupportedBySdk && linkState.consecutivePingFailures >= 3;
  const overallLabel = unsupportedBySdk ? "Unsupported Device" : !connected ? "Action Needed" : helperReady ? "Ready To Continue" : helperBusy ? "Setting Up" : dropped ? "Connection Lost" : "Checking";
  const mainInstruction = unsupportedBySdk
    ? `This phone is API ${deviceApi} (${device?.androidVersion ?? "unknown"}). Helper requires Android 7.0+ (API ${HELPER_MIN_SDK}+).`
    : !connected
    ? connectionStatus === "unauthorized"
      ? "Unlock the phone and accept the USB debugging prompt."
      : connectionStatus === "offline"
        ? "Reconnect the USB cable or try a different port."
        : "Connect the phone with USB and enable USB debugging."
    : helperReady
      ? "Phone is connected and helper is reachable. Continue when ready."
      : helperBusy
        ? "Setting up helper app. This can take a few seconds."
        : dropped
          ? "Helper link dropped. Press Retry to recover the connection."
          : "Checking helper connection…";

  const statusIcon = unsupportedBySdk ? PiPlugChargingFill : !connected ? PiPlugChargingFill : helperReady ? PiCheckCircleFill : helperBusy ? PiHourglassHighFill : dropped ? PiPlugChargingFill : PiSparkleFill;
  const toneClass = unsupportedBySdk
    ? "bg-rose-100/80 text-rose-900 ring-rose-300/70"
    : !connected
    ? "bg-amber-100/80 text-amber-900 ring-amber-300/70"
    : helperReady
      ? "bg-emerald-100/80 text-emerald-900 ring-emerald-300/70"
      : dropped
        ? "bg-rose-100/80 text-rose-900 ring-rose-300/70"
        : "bg-cyan-100/80 text-cyan-900 ring-cyan-300/70";
  const headlineClass = unsupportedBySdk
    ? "text-rose-900"
    : !connected
    ? "text-amber-900"
    : helperReady
      ? "text-emerald-900"
      : dropped
        ? "text-rose-900"
        : "text-cyan-900";
  const actionLabel = unsupportedBySdk ? "Unsupported version" : !connected ? "Connect phone first" : dropped ? "Reconnect helper" : "Retry setup";
  const actionDisabled = unsupportedBySdk || !connected || helperBusy;
  const Icon = statusIcon;

  return (
    <div className="relative overflow-hidden rounded-[30px] bg-[linear-gradient(165deg,rgba(255,255,255,0.96),rgba(244,250,255,0.9))] p-6 ring-1 ring-slate-300/70 shadow-[0_30px_70px_-52px_rgba(15,23,42,0.7)] backdrop-blur-sm sm:p-8">
      <div className="pointer-events-none absolute -right-16 -top-16 h-44 w-44 rounded-full bg-cyan-400/15 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-20 -left-10 h-44 w-44 rounded-full bg-emerald-400/10 blur-3xl" />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-stone-500">Setup</div>
          <div className="mt-2 text-base font-semibold text-stone-900">{title}</div>
          <div className="mt-1 truncate text-sm text-stone-600">{deviceLabel}</div>
        </div>
        <div className={`rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-[0.08em] ring-1 ${toneClass}`}>{overallLabel}</div>
      </div>

      <div className="relative mt-5 overflow-hidden rounded-3xl bg-white/85 p-5 ring-1 ring-slate-300/70">
        <div className="flex items-start gap-4 sm:items-center">
          <motion.div
            className={`grid h-14 w-14 shrink-0 place-items-center rounded-2xl ring-1 ${toneClass}`}
            animate={{ scale: [1, 1.08, 1], rotate: [0, -3, 0, 3, 0] }}
            transition={{ duration: helperReady ? 2.4 : 1.8, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
          >
            <Icon size={28} />
          </motion.div>
          <div className="min-w-0">
            <div className={`text-2xl font-extrabold tracking-tight sm:text-3xl ${headlineClass}`}>{overallLabel}</div>
            <div className="mt-1 text-sm text-slate-700 sm:text-base">{mainInstruction}</div>
          </div>
        </div>
      </div>

      {helperMsg ? <div className="mt-3 text-sm text-stone-600">{helperMsg}</div> : null}
      {!helperBusy && !unsupportedBySdk && helperHealth && !helperHealth.ok && !helperMsg?.startsWith("Unsupported Android version")
        ? <div className="mt-1 text-xs text-rose-700">Helper is unreachable right now.</div>
        : null}
      {!helperBusy && !unsupportedBySdk && linkState.lastPingError ? <div className="mt-1 truncate text-xs text-rose-700">Last error: {linkState.lastPingError}</div> : null}

      <div className="mt-5 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={actionDisabled} onClick={onRetry}>
          {actionLabel}
        </Button>
      </div>

      {advanced ? (
        <details className="group mt-4">
          <summary className="cursor-pointer list-none rounded-xl px-2 py-2 text-sm font-semibold text-stone-700 transition hover:bg-stone-100">
            Advanced tools
            <span className="ml-2 text-xs font-semibold text-stone-500">ADB + helper</span>
          </summary>
          <div className="mt-3 space-y-3">{advanced}</div>
        </details>
      ) : null}
    </div>
  );
}
