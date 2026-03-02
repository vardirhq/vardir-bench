import type { ReactNode } from "react";

export function Button({
  variant = "primary",
  disabled,
  onClick,
  children
}: {
  variant?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  const base =
    "inline-flex h-11 items-center justify-center rounded-2xl px-5 text-base font-extrabold tracking-tight transition duration-150 focus:outline-none focus:ring-2 focus:ring-cyan-500/35 disabled:pointer-events-none disabled:opacity-50";
  const styles =
    variant === "primary"
      ? "bg-gradient-to-r from-cyan-700 to-teal-700 text-white shadow-[0_18px_34px_-24px_rgba(14,116,144,0.9)] hover:from-cyan-600 hover:to-teal-600 active:from-cyan-700 active:to-teal-700"
      : variant === "danger"
        ? "bg-gradient-to-r from-rose-600 to-rose-700 text-white shadow-[0_18px_34px_-24px_rgba(225,29,72,0.9)] hover:from-rose-500 hover:to-rose-600 active:from-rose-600 active:to-rose-700"
        : "bg-white/90 text-slate-700 ring-1 ring-inset ring-slate-300/80 backdrop-blur-sm hover:bg-white hover:ring-cyan-300/70 active:bg-white";
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={[base, styles].join(" ")}>
      {children}
    </button>
  );
}

export function Badge({ tone, label }: { tone: "good" | "warn" | "bad" | "neutral"; label: string }) {
  const cls =
    tone === "good"
      ? "border-emerald-300/70 bg-emerald-50 text-emerald-800"
      : tone === "warn"
        ? "border-amber-300/70 bg-amber-50 text-amber-900"
        : tone === "bad"
          ? "border-rose-300/70 bg-rose-50 text-rose-800"
          : "border-slate-300/70 bg-slate-100 text-slate-700";
  return <span className={["inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.08em]", cls].join(" ")}>{label}</span>;
}

export function Tip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="h-1.5 w-1.5 rounded-full bg-teal-600" aria-hidden="true" />
      {children}
    </span>
  );
}

export function InlineStat({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="text-[11px] font-semibold text-stone-500">{label}</span>
      <span className="font-semibold text-stone-800 tabular-nums">{value}</span>
    </span>
  );
}

export function Dot() {
  return <span className="h-1 w-1 rounded-full bg-stone-300" aria-hidden="true" />;
}

export function Progress({ value }: { value: number }) {
  const pct = `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
      <div className="h-full rounded-full bg-gradient-to-r from-cyan-600 via-teal-600 to-emerald-600 transition-all" style={{ width: pct }} />
    </div>
  );
}

export function ToggleRow({
  checked,
  onChange,
  label,
  description
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  description?: string;
}) {
  return (
    <label className="flex items-start justify-between gap-4 rounded-2xl bg-white/88 px-5 py-4 ring-1 ring-slate-300/70 backdrop-blur-sm">
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-stone-900">{label}</span>
        {description ? <span className="mt-1 block text-sm text-stone-600">{description}</span> : null}
      </span>
      <button
        type="button"
        onClick={onChange}
        className={[
          "mt-0.5 h-6 w-11 rounded-full p-0.5 transition focus:outline-none focus:ring-2 focus:ring-cyan-500/35",
          checked ? "bg-cyan-700" : "bg-stone-300"
        ].join(" ")}
        aria-pressed={checked}
      >
        <span className={["block h-5 w-5 rounded-full bg-white shadow transition", checked ? "translate-x-5" : "translate-x-0"].join(" ")} />
      </button>
    </label>
  );
}

export function Dialog({
  open,
  title,
  onClose,
  children
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50">
      <button type="button" className="absolute inset-0 bg-stone-900/45 backdrop-blur-[2px]" onClick={onClose} aria-label="Close dialog" />
      <div className="absolute inset-x-0 top-16 mx-auto w-full max-w-[720px] px-6">
        <div role="dialog" aria-modal="true" className="rounded-2xl bg-white/95 shadow-2xl ring-1 ring-slate-300/70 backdrop-blur-sm">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/90 px-6 py-4">
            <div className="text-base font-semibold text-stone-900">{title}</div>
            <button
              type="button"
              className="rounded-xl px-3 py-2 text-sm font-semibold text-stone-700 transition hover:bg-stone-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/35"
              onClick={onClose}
            >
              Close
            </button>
          </div>
          <div className="px-6 py-5">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function Drawer({
  open,
  title,
  onClose,
  children
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className={["fixed inset-0 z-50", open ? "" : "pointer-events-none"].join(" ")}>
      <button
        type="button"
        className={[
          "absolute inset-0 bg-stone-900/45 backdrop-blur-[2px] transition-opacity",
          open ? "opacity-100" : "opacity-0"
        ].join(" ")}
        onClick={onClose}
        aria-label="Close drawer"
      />
      <div
        className={[
          "absolute right-0 top-0 h-full w-full max-w-[440px] bg-white/95 shadow-2xl ring-1 ring-slate-300/70 backdrop-blur-sm transition-transform",
          open ? "translate-x-0" : "translate-x-full"
        ].join(" ")}
        role="dialog"
        aria-modal="true"
      >
        <div className="flex h-14 items-center justify-between gap-3 border-b border-slate-200/80 px-6">
          <div className="text-base font-semibold text-stone-900">{title}</div>
          <button
            type="button"
            className="rounded-xl px-3 py-2 text-sm font-semibold text-stone-700 transition hover:bg-stone-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/35"
            onClick={onClose}
          >
            Close
          </button>
        </div>
        <div className="h-[calc(100%-56px)] overflow-auto px-6 py-6">{children}</div>
      </div>
    </div>
  );
}
