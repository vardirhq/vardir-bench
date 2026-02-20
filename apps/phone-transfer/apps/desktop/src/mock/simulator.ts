import type {
  DeviceInfo,
  DeviceSlot,
  ModuleResult,
  PermissionKey,
  PermissionState,
  TransferLog,
  TransferModule,
  TransferOutcome,
  TransferPhase,
  TransferReport
} from "../model/types";
import { makeRng, clamp } from "./random";

export type SimulatorTick = {
  overall: number;
  phase: TransferPhase;
  phaseProgress: number;
  etaSeconds: number;
  logsDelta: TransferLog[];
};

export type SimulatorFinish =
  | { kind: "finished"; outcome: TransferOutcome; report: TransferReport }
  | { kind: "failed"; outcome: TransferOutcome; report: TransferReport; errorMessage: string };

export type TransferSimulator = {
  tick: () => SimulatorTick | SimulatorFinish;
  cancel: () => SimulatorFinish;
};

export function makeDeviceSlot(
  status: DeviceSlot["status"],
  info: DeviceInfo | null,
  rng: () => number
): DeviceSlot {
  if (status !== "connected" || !info) {
    return { status, info: null, batteryPercent: null, storageFreeGb: null };
  }

  const batteryPercent = Math.round(clamp(15 + rng() * 85, 0, 100));
  const storageFreeGb = Math.round(clamp(4 + rng() * (info.storageTotalGb - 8), 0, info.storageTotalGb));
  return { status, info, batteryPercent, storageFreeGb };
}

export function defaultModules(rng: () => number): TransferModule[] {
  const pick = (min: number, max: number) => Math.round(min + rng() * (max - min));
  const size = (min: number, max: number) => Math.round((min + rng() * (max - min)) * 10) / 10;
  return [
    { key: "photos", label: "Photos", enabled: true, estimatedItems: pick(1200, 8000), estimatedSizeGb: size(2, 24) },
    { key: "videos", label: "Videos", enabled: true, estimatedItems: pick(40, 400), estimatedSizeGb: size(4, 48) },
    { key: "music", label: "Music", enabled: false, estimatedItems: pick(0, 2000), estimatedSizeGb: size(0, 6) },
    { key: "contacts", label: "Contacts", enabled: true, estimatedItems: pick(200, 2200), estimatedSizeGb: 0.1 },
    { key: "sms", label: "SMS", enabled: true, estimatedItems: pick(200, 90000), estimatedSizeGb: 0.2 }
  ];
}

export function defaultPermissions(): Record<PermissionKey, PermissionState> {
  return { contacts: "unknown", photos_media: "unknown", sms: "unknown" };
}

export function phasesFor(verifyHashes: boolean): TransferPhase[] {
  const base: TransferPhase[] = [
    { key: "prepare", label: "Preparing", weight: 0.08 },
    { key: "copy", label: "Transferring", weight: 0.78 },
    { key: "finalize", label: "Finalizing", weight: 0.06 }
  ];
  if (verifyHashes) base.splice(2, 0, { key: "verify", label: "Verifying", weight: 0.08 });
  return base;
}

function nowLog(level: TransferLog["level"], message: string): TransferLog {
  return { ts: Date.now(), level, message };
}

export function createTransferSimulator(args: {
  seed: number;
  source: DeviceSlot;
  target: DeviceSlot;
  verifyHashes: boolean;
  modules: TransferModule[];
  logs: TransferLog[];
}): TransferSimulator {
  const rng = makeRng(args.seed);
  const enabled = args.modules.filter((m) => m.enabled);
  const phases = phasesFor(args.verifyHashes);

  const totalSeconds = 18 + Math.round(rng() * 22) + (args.verifyHashes ? 10 : 0);
  const phaseEnds: number[] = [];
  let acc = 0;
  for (const p of phases) {
    acc += p.weight;
    phaseEnds.push(acc);
  }

  let t = 0;
  let done = false;
  let canceled = false;
  const logs: TransferLog[] = [...args.logs, nowLog("info", "Starting transfer simulator…")];

  const willFail = rng() < 0.18;
  const failAt = willFail ? Math.round(totalSeconds * (0.25 + rng() * 0.55)) : null;

  const buildReport = (outcome: TransferOutcome, errorMessage?: string): TransferReport => {
    const modules: ModuleResult[] = enabled.map((m) => {
      if (outcome === "success") return { key: m.key, label: m.label, status: "transferred", details: "Transferred successfully." };
      if (outcome === "canceled") return { key: m.key, label: m.label, status: "skipped", details: "Canceled by user." };
      if (outcome === "failed") return { key: m.key, label: m.label, status: "failed", details: errorMessage ?? "Transfer failed." };
      const ok = rng() < 0.75;
      return ok
        ? { key: m.key, label: m.label, status: "transferred", details: "Transferred successfully." }
        : { key: m.key, label: m.label, status: "failed", details: "Failed mid-transfer (simulated)." };
    });

    return {
      createdAtIso: new Date().toISOString(),
      source: args.source,
      target: args.target,
      verifyHashes: args.verifyHashes,
      outcome,
      modules,
      logs
    };
  };

  const tick = (): SimulatorTick | SimulatorFinish => {
    if (done) {
      const report = buildReport(canceled ? "canceled" : "success");
      return { kind: "finished", outcome: report.outcome, report };
    }

    if (failAt !== null && t >= failAt) {
      done = true;
      const errorMessage = rng() < 0.5 ? "USB connection dropped (simulated)." : "Target device ran out of space (simulated).";
      logs.push(nowLog("error", errorMessage));
      const outcome: TransferOutcome = rng() < 0.6 ? "partial" : "failed";
      const report = buildReport(outcome, errorMessage);
      return { kind: "failed", outcome, report, errorMessage };
    }

    const dt = 0.2 + rng() * 0.35;
    t += dt;
    const overall = clamp(t / totalSeconds, 0, 1);

    const end = phaseEnds.findIndex((x) => overall <= x);
    const phaseIndex = Math.max(0, end === -1 ? phases.length - 1 : end);
    const phase = phases[phaseIndex]!;
    const phaseStart = phaseIndex === 0 ? 0 : phaseEnds[phaseIndex - 1]!;
    const phaseEnd = phaseEnds[phaseIndex]!;
    const phaseProgress = clamp((overall - phaseStart) / (phaseEnd - phaseStart), 0, 1);

    const logsDelta: TransferLog[] = [];
    if (rng() < 0.22) logsDelta.push(nowLog("info", randomLogLine(rng, phase.key)));
    if (phase.key === "verify" && rng() < 0.18) logsDelta.push(nowLog("warn", "Hash verification slower than expected (simulated)."));

    for (const l of logsDelta) logs.push(l);

    const etaSeconds = Math.max(0, Math.round((1 - overall) * totalSeconds));
    if (overall >= 1) {
      done = true;
      logs.push(nowLog("info", "Transfer complete."));
      const report = buildReport("success");
      return { kind: "finished", outcome: report.outcome, report };
    }

    return { overall, phase, phaseProgress, etaSeconds, logsDelta };
  };

  const cancel = (): SimulatorFinish => {
    if (done) {
      const report = buildReport(canceled ? "canceled" : "success");
      return { kind: "finished", outcome: report.outcome, report };
    }
    canceled = true;
    done = true;
    logs.push(nowLog("warn", "Canceled by user."));
    const report = buildReport("canceled");
    return { kind: "finished", outcome: report.outcome, report };
  };

  return { tick, cancel };
}

function randomLogLine(rng: () => number, phase: TransferPhase["key"]): string {
  const pool =
    phase === "prepare"
      ? ["Checking devices…", "Negotiating protocol…", "Estimating transfer size…", "Creating transfer plan…"]
      : phase === "copy"
        ? ["Copying media chunk…", "Transferring contacts…", "Syncing SMS batch…", "Writing files to target…"]
        : phase === "verify"
          ? ["Verifying file hashes…", "Comparing checksums…", "Verifying metadata…"]
          : ["Cleaning up…", "Writing report…", "Releasing resources…"];
  return pool[Math.floor(rng() * pool.length)] ?? "Working…";
}

