import { useState } from "react";
import type { DeviceInfo } from "../model/types";
import { Button } from "../ui/primitives";
import { formatHelperSetupError } from "../helper/compat";
import { adbLogcat } from "../native/helper";
import {
  HELPER_REMOTE_PORT,
  adbForwardHelperPort,
  adbForwardList,
  adbLaunchHelper,
  adbStartHelperService,
  helperHealthCheck,
  helperInstall,
  helperReinstall,
  helperUninstall
} from "../native/helper";

function sleep(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms));
}

export function HelperControls({
  title,
  enabled,
  deviceId,
  localPort,
  externalBusy,
  onMessage,
  onHealth
}: {
  title: string;
  enabled: boolean;
  deviceId: string;
  localPort: number;
  externalBusy?: boolean;
  onMessage: (m: string | null) => void;
  onHealth: (h: { ok: boolean; status: number | null; version?: string; bodyText?: string } | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [debugText, setDebugText] = useState<string | null>(null);
  const isBusy = busy || !!externalBusy;

  const run = async (label: string, fn: () => Promise<void>) => {
    onMessage(null);
    setBusy(true);
    try {
      await fn();
      onMessage(`${label}: done.`);
    } catch (e: unknown) {
      onMessage(`${label}: ${formatHelperSetupError(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const runHealth = async () => {
    const h = await helperHealthCheck(localPort);
    onHealth(h);
    if (!h.ok) {
      const detail =
        h.status === null ? h.bodyText ?? "Unknown network error." : `HTTP ${h.status}${h.bodyText ? ` — ${h.bodyText.slice(0, 200)}` : ""}`;
      throw new Error(`Helper API not reachable (${detail}). Make sure the service is running and the port is forwarded.`);
    }
  };

  const autoSetup = async () => {
    onMessage(null);
    setBusy(true);
    try {
      onMessage("Auto setup: installing helper…");
      await helperInstall(deviceId);

      onMessage("Auto setup: launching helper…");
      await adbLaunchHelper(deviceId);

      onMessage("Auto setup: starting service…");
      await adbStartHelperService(deviceId);
      await sleep(350);

      onMessage("Auto setup: forwarding port…");
      await adbForwardHelperPort(deviceId, localPort);
      await sleep(150);

      onMessage("Auto setup: checking health…");
      await runHealth();

      onMessage("Auto setup: done.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-300/70">
      <div className="text-sm font-semibold text-slate-900">{title}</div>
      <div className="mt-1 text-xs font-semibold text-slate-500">{enabled ? `Device: ${deviceId}` : "Not connected (needs USB debugging + authorized ADB)"}</div>
      <div className="mt-1 text-xs font-semibold text-slate-500">Local port: {localPort} → device port: {HELPER_REMOTE_PORT}</div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="primary" disabled={!enabled || isBusy} onClick={() => run("Auto setup", autoSetup)}>
          Auto setup
        </Button>
        <Button variant="secondary" disabled={!enabled || isBusy} onClick={() => run("Install helper", () => helperInstall(deviceId))}>
          Install
        </Button>
        <Button variant="secondary" disabled={!enabled || isBusy} onClick={() => run("Reinstall helper", () => helperReinstall(deviceId))}>
          Reinstall
        </Button>
        <Button variant="secondary" disabled={!enabled || isBusy} onClick={() => run("Uninstall helper", () => helperUninstall(deviceId))}>
          Uninstall
        </Button>
        <Button variant="secondary" disabled={!enabled || isBusy} onClick={() => run("Launch helper", () => adbLaunchHelper(deviceId))}>
          Launch
        </Button>
        <Button variant="secondary" disabled={!enabled || isBusy} onClick={() => run("Start service", () => adbStartHelperService(deviceId))}>
          Start service
        </Button>
        <Button variant="secondary" disabled={!enabled || isBusy} onClick={() => run("Forward port", () => adbForwardHelperPort(deviceId, localPort))}>
          Forward port
        </Button>
        <Button variant="secondary" disabled={isBusy} onClick={() => run("Health check", runHealth)}>
          Check health
        </Button>
        <Button
          variant="secondary"
          disabled={!enabled || isBusy}
          onClick={() =>
            run("Debug", async () => {
              const forwards = await adbForwardList(deviceId).catch((e: unknown) => `forward --list failed: ${e instanceof Error ? e.message : String(e)}`);
              const logs = await adbLogcat(deviceId, "PhoneTransferHelper:I *:S", 200).catch(
                (e: unknown) => `logcat failed: ${e instanceof Error ? e.message : String(e)}`
              );
              setDebugText(`adb forward --list\n${forwards}\n\nlogcat (PhoneTransferHelper)\n${logs}`);
            })
          }
        >
          Debug
        </Button>
      </div>
      {debugText ? (
        <pre className="mt-3 max-h-64 overflow-auto rounded-xl bg-white p-3 text-xs leading-5 text-slate-800 ring-1 ring-slate-300/70">{debugText}</pre>
      ) : null}
    </div>
  );
}

export function EndpointCard({
  title,
  device,
  kind,
  status
}: {
  title: string;
  device: DeviceInfo | null;
  kind: "phone" | "folder";
  status: string;
}) {
  const name = device?.name ?? (kind === "folder" ? "Backup folder" : "No device selected");
  const sub = device?.model ?? (kind === "folder" ? "Disk" : "—");
  return (
    <div className="rounded-2xl bg-white p-5 ring-1 ring-slate-300/70">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-xs font-semibold text-slate-500">{title}</div>
          <div className="mt-2 text-sm font-semibold text-slate-900">{name}</div>
          <div className="mt-1 text-xs text-slate-600">{sub}</div>
        </div>
        <div className="rounded-full bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-300/70">{status}</div>
      </div>
    </div>
  );
}
