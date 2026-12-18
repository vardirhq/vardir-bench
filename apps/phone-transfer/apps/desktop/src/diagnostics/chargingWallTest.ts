import { adbShell } from "../native/adb";
import type { HealthModuleStatus } from "./healthSuite";

export type ChargingWallTestPhase = "idle" | "await_wall" | "await_reconnect" | "completed";

export type ChargingWallTestResult = {
  phase: ChargingWallTestPhase;
  startedAtIso: string;
  completedAtIso?: string;
  pcCurrentMa: number | null;
  wallCurrentMa: number | null;
  deltaMa: number | null;
  improvementPct: number | null;
  verdict: HealthModuleStatus;
  instruction: string;
};

function parseCurrentNowMa(text: string): number | null {
  const m = text.match(/-?\d+/);
  if (!m) return null;
  const rawUa = Number(m[0]);
  if (!Number.isFinite(rawUa)) return null;
  return Math.round(Math.abs(rawUa) / 1000);
}

function scoreChargingPath(pcCurrentMa: number | null, wallCurrentMa: number | null): { verdict: HealthModuleStatus; instruction: string; deltaMa: number | null; improvementPct: number | null } {
  if (typeof pcCurrentMa !== "number" || typeof wallCurrentMa !== "number") {
    return {
      verdict: "unknown",
      instruction: "Could not measure one of the charging-current samples.",
      deltaMa: null,
      improvementPct: null
    };
  }
  const deltaMa = wallCurrentMa - pcCurrentMa;
  const improvementPct = pcCurrentMa > 0 ? Math.round((deltaMa / pcCurrentMa) * 100) : null;
  if (wallCurrentMa >= 900 && deltaMa >= 250) {
    return {
      verdict: "pass",
      instruction: "Wall charger path looks strong compared with PC USB charging.",
      deltaMa,
      improvementPct
    };
  }
  if (wallCurrentMa >= 500 && deltaMa >= 100) {
    return {
      verdict: "warn",
      instruction: "Wall charger is better than PC USB, but not by a large margin.",
      deltaMa,
      improvementPct
    };
  }
  return {
    verdict: "fail",
    instruction: "Wall charging improvement was weak. Try another cable/adapter.",
    deltaMa,
    improvementPct
  };
}

async function sampleCurrentNowMa(deviceId: string): Promise<number | null> {
  const text = await adbShell(deviceId, ["sh", "-c", "cat /sys/class/power_supply/battery/current_now 2>/dev/null"], 20).catch(() => "");
  return parseCurrentNowMa(text);
}

export async function startChargingWallTest(deviceId: string): Promise<ChargingWallTestResult> {
  const pcCurrentMa = await sampleCurrentNowMa(deviceId);
  return {
    phase: "await_wall",
    startedAtIso: new Date().toISOString(),
    pcCurrentMa,
    wallCurrentMa: null,
    deltaMa: null,
    improvementPct: null,
    verdict: "unknown",
    instruction:
      "Baseline captured from PC USB. Unplug from this computer, connect to a wall charger for ~60s, then reconnect to this computer and press Capture wall sample."
  };
}

export function markChargingWallAwaitReconnect(prev: ChargingWallTestResult): ChargingWallTestResult {
  return {
    ...prev,
    phase: "await_reconnect",
    instruction: "Waiting for reconnect. After wall charging for ~60s, reconnect USB to this computer and press Capture wall sample."
  };
}

export async function captureChargingWallSample(deviceId: string, prev: ChargingWallTestResult): Promise<ChargingWallTestResult> {
  const wallCurrentMa = await sampleCurrentNowMa(deviceId);
  const scored = scoreChargingPath(prev.pcCurrentMa, wallCurrentMa);
  return {
    ...prev,
    phase: "completed",
    completedAtIso: new Date().toISOString(),
    wallCurrentMa,
    deltaMa: scored.deltaMa,
    improvementPct: scored.improvementPct,
    verdict: scored.verdict,
    instruction: scored.instruction
  };
}
