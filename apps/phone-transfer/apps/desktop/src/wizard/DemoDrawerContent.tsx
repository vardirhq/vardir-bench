import { mockDevices } from "../mock/mockDevices";
import type { PermissionKey } from "../model/types";
import type { StepId } from "./steps";
import type { Action, WizardState } from "./state";
import { Button } from "../ui/primitives";

export function DemoDrawerContent({
  step,
  state,
  dispatch,
  onReroll,
  adbDebug
}: {
  step: StepId;
  state: WizardState;
  dispatch: (a: Action) => void;
  onReroll: () => void;
  adbDebug?: {
    error: string | null;
    lastScanAt: number | null;
    adbPath: string | null;
    devices: Array<{ serial: string; state: string }>;
  };
}) {
  const autoDetectLabel = state.autoDetectDevices ? "ON" : "OFF";

  const adbBlock = adbDebug ? (
    <details className="group rounded-2xl bg-slate-50 p-5 ring-1 ring-slate-200/70">
      <summary className="cursor-pointer list-none text-sm font-semibold text-slate-900">
        ADB debug
        <span className="ml-2 text-xs font-semibold text-slate-500">status + devices</span>
      </summary>
      <div className="mt-3 space-y-2 text-sm text-slate-700">
        {adbDebug.error ? <div className="rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200/70">{adbDebug.error}</div> : null}
        <div className="rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200/70">
          <div className="text-xs font-semibold text-slate-500">Last scan</div>
          <div className="mt-0.5 text-sm text-slate-700">{adbDebug.lastScanAt ? new Date(adbDebug.lastScanAt).toLocaleTimeString() : "—"}</div>
          <div className="mt-2 text-xs font-semibold text-slate-500">ADB path</div>
          <div className="mt-0.5 text-sm text-slate-700">{adbDebug.adbPath ?? "—"}</div>
        </div>
        <div className="rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200/70">
          <div className="text-xs font-semibold text-slate-500">Devices</div>
          {adbDebug.devices.length === 0 ? (
            <div className="mt-1 text-sm text-slate-700">None</div>
          ) : (
            <div className="mt-2 grid gap-2">
              {adbDebug.devices.map((d) => (
                <div key={d.serial} className="rounded-lg bg-slate-50 px-3 py-2 ring-1 ring-slate-200/70">
                  <div className="text-xs font-semibold text-slate-500">Serial</div>
                  <div className="mt-0.5 text-sm font-semibold text-slate-900">{d.serial}</div>
                  <div className="mt-1 text-xs font-semibold text-slate-500">State</div>
                  <div className="mt-0.5 text-sm text-slate-700">{d.state}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </details>
  ) : null;

  if (step === "setup_source" || step === "setup_target" || step === "select") {
    return (
      <div className="space-y-4">
        <div className="rounded-2xl bg-slate-50 p-5 ring-1 ring-slate-200/70">
          <div className="text-sm font-semibold text-slate-900">Device auto-detection</div>
          <div className="mt-1 text-sm text-slate-600">
            Auto-detection is <span className="font-semibold text-slate-900">{autoDetectLabel}</span>. Turn it off to use demo devices without ADB overriding them.
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => dispatch({ type: "toggleAutoDetectDevices" })}>
              Toggle auto-detect
            </Button>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-50 p-5 ring-1 ring-slate-200/70">
          <div className="text-sm font-semibold text-slate-900">Permission shortcuts</div>
          <div className="mt-1 text-sm text-slate-600">Use these to quickly simulate permission outcomes.</div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => dispatch({ type: "grantAll", which: "source" })}>
              Grant all (source)
            </Button>
            <Button variant="secondary" onClick={() => dispatch({ type: "grantAll", which: "target" })}>
              Grant all (target)
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                (["contacts", "photos_media", "sms"] as const).forEach((k) => {
                  dispatch({ type: "setPermission", which: "source", key: k, value: "denied" });
                  dispatch({ type: "setPermission", which: "target", key: k, value: "denied" });
                });
              }}
            >
              Deny all (both)
            </Button>
          </div>
        </div>

        <PermissionSimControls state={state} dispatch={dispatch} />

        {adbBlock}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-slate-50 p-5 ring-1 ring-slate-200/70">
        <div className="text-sm font-semibold text-slate-900">Device auto-detection</div>
        <div className="mt-1 text-sm text-slate-600">
          Auto-detection is <span className="font-semibold text-slate-900">{autoDetectLabel}</span>. Turn it off to use demo devices without ADB overriding them.
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => dispatch({ type: "toggleAutoDetectDevices" })}>
            Toggle auto-detect
          </Button>
        </div>
      </div>

      <div className="grid gap-6">
        <DeviceSimControls
          title="Simulate source"
          status={state.sourceStatus}
          deviceId={state.sourceDeviceId}
          onStatusChange={(v) => dispatch({ type: "setDeviceStatus", which: "source", status: v })}
          onDeviceIdChange={(v) => dispatch({ type: "setDeviceId", which: "source", deviceId: v })}
        />
        <DeviceSimControls
          title="Simulate target"
          status={state.targetStatus}
          deviceId={state.targetDeviceId}
          onStatusChange={(v) => dispatch({ type: "setDeviceStatus", which: "target", status: v })}
          onDeviceIdChange={(v) => dispatch({ type: "setDeviceId", which: "target", deviceId: v })}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          onClick={() => {
            dispatch({ type: "setDeviceStatus", which: "source", status: "connected" });
            dispatch({ type: "setDeviceStatus", which: "target", status: "connected" });
            dispatch({ type: "setDeviceId", which: "source", deviceId: mockDevices[0]?.id ?? "" });
            dispatch({ type: "setDeviceId", which: "target", deviceId: mockDevices[1]?.id ?? "" });
          }}
        >
          Use demo pair
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            dispatch({ type: "setDeviceStatus", which: "source", status: "empty" });
            dispatch({ type: "setDeviceStatus", which: "target", status: "empty" });
          }}
        >
          Clear
        </Button>
        <Button variant="secondary" onClick={onReroll}>
          Re-roll stats
        </Button>
      </div>

      {adbBlock}
    </div>
  );
}

function PermissionSimControls({ state, dispatch }: { state: WizardState; dispatch: (a: Action) => void }) {
  const rows: Array<{ key: PermissionKey; label: string }> = [
    { key: "contacts", label: "Contacts" },
    { key: "photos_media", label: "Photos & media" },
    { key: "sms", label: "SMS" }
  ];

  const set = (which: "source" | "target", key: PermissionKey, value: "unknown" | "granted" | "denied") =>
    dispatch({ type: "setPermission", which, key, value });

  return (
    <div className="rounded-2xl bg-white p-6 ring-1 ring-slate-200/70">
      <div className="text-sm font-semibold text-slate-900">Permission simulator</div>
      <div className="mt-4 space-y-3">
        {rows.map((r) => (
          <div key={r.key} className="rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200/70">
            <div className="text-sm font-semibold text-slate-900">{r.label}</div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <div className="mb-1 text-[11px] font-semibold text-slate-500">Source</div>
                <select
                  className="w-full"
                  value={state.permissions.source[r.key]}
                  onChange={(e) => set("source", r.key, e.target.value as "unknown" | "granted" | "denied")}
                >
                  <option value="unknown">Waiting</option>
                  <option value="granted">Granted</option>
                  <option value="denied">Denied</option>
                </select>
              </div>
              <div>
                <div className="mb-1 text-[11px] font-semibold text-slate-500">Target</div>
                <select
                  className="w-full"
                  value={state.permissions.target[r.key]}
                  onChange={(e) => set("target", r.key, e.target.value as "unknown" | "granted" | "denied")}
                >
                  <option value="unknown">Waiting</option>
                  <option value="granted">Granted</option>
                  <option value="denied">Denied</option>
                </select>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function DeviceSimControls({
  title,
  status,
  deviceId,
  onStatusChange,
  onDeviceIdChange
}: {
  title: string;
  status: WizardState["sourceStatus"];
  deviceId: string;
  onStatusChange: (next: WizardState["sourceStatus"]) => void;
  onDeviceIdChange: (next: string) => void;
}) {
  const hasOption = mockDevices.some((d) => d.id === deviceId);
  return (
    <div className="rounded-2xl bg-slate-50 p-5 ring-1 ring-slate-200/70">
      <div className="text-sm font-semibold text-slate-900">{title}</div>
      <div className="mt-4 grid gap-4">
        <div>
          <div className="mb-1 text-[11px] font-semibold text-slate-500">Status</div>
          <select className="w-full" value={status} onChange={(e) => onStatusChange(e.target.value as WizardState["sourceStatus"])}>
            <option value="empty">Not connected</option>
            <option value="connected">Connected</option>
            <option value="unauthorized">Unauthorized</option>
            <option value="offline">Offline</option>
          </select>
        </div>
        <div>
          <div className="mb-1 text-[11px] font-semibold text-slate-500">Device</div>
          <select className="w-full" value={deviceId} onChange={(e) => onDeviceIdChange(e.target.value)}>
            {!hasOption && deviceId ? (
              <option value={deviceId}>
                Detected device ({deviceId})
              </option>
            ) : null}
            {mockDevices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.model})
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}
