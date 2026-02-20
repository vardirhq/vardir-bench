import type { ReactNode } from "react";
import type { DeviceInfo, DeviceSlot, PermissionKey, TransferLog, TransferReport } from "../model/types";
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
    <nav className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200/70">
      <div className="px-2 pb-2 text-xs font-semibold text-slate-500">Steps</div>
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
                  "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition",
                  current ? "bg-white ring-1 ring-slate-200/70" : "hover:bg-white/70",
                  clickable ? "" : "cursor-not-allowed opacity-60 hover:bg-transparent"
                ].join(" ")}
                aria-current={current ? "step" : undefined}
              >
                <span
                  className={[
                    "grid h-7 w-7 shrink-0 place-items-center rounded-full border text-xs font-semibold",
                    current
                      ? "border-sky-200 bg-white text-sky-700"
                      : done
                        ? "border-emerald-200/70 bg-emerald-50 text-emerald-700"
                        : "border-slate-200/70 bg-white text-slate-600"
                  ].join(" ")}
                  aria-hidden="true"
                >
                  {done ? "✓" : i + 1}
                </span>
                <span className="block min-w-0 text-sm font-semibold text-slate-800">{s.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function WelcomeScreen({ onStart }: { onStart: () => void }) {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-slate-50 p-5 ring-1 ring-slate-200/70">
        <div className="text-sm font-semibold text-slate-900">What you’ll do</div>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">
          <li>Select the source phone.</li>
          <li>Set up the helper on the source phone.</li>
          <li>Select the target phone.</li>
          <li>Set up the helper on the target phone.</li>
          <li>Select what to transfer and start.</li>
          <li>Review results and save a report if needed.</li>
        </ul>
      </div>
      <div className="flex justify-end">
        <Button variant="primary" onClick={onStart}>
          Start
        </Button>
      </div>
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
    <div className="rounded-2xl bg-white p-6 ring-1 ring-slate-200/70">
      <div className="text-base font-semibold text-slate-900">{title}</div>
      <div className="mt-4 space-y-2">
        {checks.map((c) => (
          <div key={c.label} className="flex items-start justify-between gap-3 rounded-2xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200/70">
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
    <div className="rounded-2xl bg-white p-6 ring-1 ring-slate-200/70">
      <div className="flex items-center justify-between gap-3">
        <div className="text-base font-semibold text-slate-900">{title}</div>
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
        <div key={r.key} className="rounded-2xl bg-white p-6 ring-1 ring-slate-200/70">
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
    <div className="min-w-[160px] rounded-2xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200/70">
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
        <div key={r.key} className="rounded-2xl bg-white p-6 ring-1 ring-slate-200/70">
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
    <div className="max-h-64 overflow-auto rounded-2xl bg-slate-50 p-4 font-mono text-xs leading-5 ring-1 ring-slate-200/70">
      {logs.length === 0 ? (
        <div className="text-slate-500">No logs yet.</div>
      ) : (
        logs.slice(-200).map((l, i) => (
          <div key={i} className="flex gap-3">
            <span className="w-20 shrink-0 text-slate-500">{new Date(l.ts).toLocaleTimeString()}</span>
            <span className={l.level === "error" ? "text-rose-700" : l.level === "warn" ? "text-amber-700" : "text-slate-600"}>[{l.level}]</span>
            <span className="text-slate-700">{l.message}</span>
          </div>
        ))
      )}
    </div>
  );
}

export function ResultsPanel({ report }: { report: TransferReport }) {
  const outcomeTone = report.outcome === "success" ? "good" : report.outcome === "partial" ? "warn" : report.outcome === "canceled" ? "neutral" : "bad";
  const outcomeLabel = report.outcome === "success" ? "Success" : report.outcome === "partial" ? "Partial success" : report.outcome === "canceled" ? "Canceled" : "Failed";
  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-slate-50 px-5 py-4 ring-1 ring-slate-200/70">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-slate-900">{outcomeLabel}</div>
            <div className="mt-1 text-xs text-slate-600">{new Date(report.createdAtIso).toLocaleString()}</div>
          </div>
          <Badge tone={outcomeTone} label={outcomeLabel} />
        </div>
      </div>
      <div className="grid gap-2">
        {report.modules.map((m) => (
          <div key={m.key} className="flex items-start justify-between gap-3 rounded-2xl bg-white px-6 py-5 ring-1 ring-slate-200/70">
            <div>
              <div className="text-sm font-semibold text-slate-900">{m.label}</div>
              <div className="mt-1 text-xs text-slate-600">{m.details}</div>
            </div>
            <Badge
              tone={m.status === "transferred" ? "good" : m.status === "skipped" ? "neutral" : "bad"}
              label={m.status === "failed" ? "Blocked" : m.status === "skipped" ? "Skipped" : "Transferred"}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export function DevicePanel({ title, subtitle, slot, emptyHint }: { title: string; subtitle: string; slot: DeviceSlot; emptyHint: string }) {
  const status = slot.status;
  const tone = status === "connected" ? "good" : status === "unauthorized" ? "warn" : status === "offline" ? "bad" : "neutral";
  const statusLabel = status === "connected" ? "Connected" : status === "unauthorized" ? "Needs attention" : status === "offline" ? "Not ready" : "Not connected";
  const device = slot.info;
  return (
    <section className="rounded-2xl bg-white p-8 ring-1 ring-slate-200/70">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-base font-semibold text-slate-900">{title}</div>
          <div className="mt-1 text-sm text-slate-500">{subtitle}</div>
        </div>
        <Badge tone={tone} label={statusLabel} />
      </div>

      <div className="mt-7 flex items-start gap-4">
        <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-slate-50 ring-1 ring-slate-200/70">
          <PhoneIcon />
        </div>
        <div className="min-w-0 flex-1">
          {status === "connected" && device ? (
            <>
              <div className="text-lg font-semibold text-slate-900">{device.name}</div>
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
            <div className="rounded-2xl bg-slate-50 p-5 ring-1 ring-slate-200/70">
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
  return <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-600">{children}</div>;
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
  devices: Array<{ info: DeviceInfo; status: "connected" | "unauthorized" | "offline" | "empty"; detail?: string }>;
  selectedId: string;
  onSelect: (id: string) => void;
  emptyHint: string;
  extras?: ReactNode;
}) {
  const cards = (
    <div className="grid gap-3 sm:grid-cols-2">
      {devices.map((d) => {
        const tone = d.status === "connected" ? "good" : d.status === "unauthorized" ? "warn" : d.status === "offline" ? "bad" : "neutral";
        const statusLabel =
          d.status === "connected" ? "Connected" : d.status === "unauthorized" ? "Needs attention" : d.status === "offline" ? "Not ready" : "Not connected";
        const disabled = d.status !== "connected";
        const selected = d.info.id === selectedId;
        return (
          <button
            key={d.info.id}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(d.info.id)}
            className={[
              "w-full overflow-hidden rounded-2xl bg-white text-left ring-1 transition",
              selected ? "ring-sky-200 shadow-sm" : "ring-slate-200/70",
              disabled ? "opacity-60" : "hover:ring-slate-300/70"
            ].join(" ")}
          >
            <div className="bg-slate-50 px-6 py-6 ring-1 ring-inset ring-slate-200/60">
              <div className="flex items-start justify-between gap-3">
                <div className="text-xs font-semibold text-slate-500">Phone</div>
                <Badge tone={tone} label={statusLabel} />
              </div>
              <div className="mt-4 grid place-items-center">
                <SmartphoneIllustration className="h-20 w-20" />
              </div>
            </div>

            <div className="px-6 pb-6 pt-5">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-slate-900">{d.info.name}</div>
                <div className="mt-1 truncate text-xs text-slate-600">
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
    <div className="space-y-3">
      <div className="text-sm font-semibold text-slate-900">{title}</div>
      {devices.length === 0 ? (
        <div className="space-y-3">
          <div className="rounded-2xl bg-slate-50 p-5 text-sm text-slate-700 ring-1 ring-slate-200/70">{emptyHint}</div>
          {extras ? <div className="grid gap-3 sm:grid-cols-2">{extras}</div> : null}
        </div>
      ) : (
        cards
      )}
    </div>
  );
}
