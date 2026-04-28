import type { ReactNode } from "react";

export function Button({
  variant = "primary",
  disabled,
  onClick,
  children
}: {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  const base =
    "inline-flex h-9 items-center justify-center rounded-lg px-4 text-sm font-semibold tracking-tight transition duration-150 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:pointer-events-none disabled:opacity-50";
  const styles =
    variant === "primary"
      ? "bg-blue-600 text-white hover:bg-blue-700"
      : variant === "danger"
        ? "bg-rose-600 text-white hover:bg-rose-700"
        : variant === "ghost"
          ? "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 hover:text-slate-900";
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={[base, styles].join(" ")}>
      {children}
    </button>
  );
}

export function Badge({ tone, label }: { tone: "good" | "warn" | "bad" | "neutral"; label: string }) {
  const cls =
    tone === "good"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : tone === "warn"
        ? "border-amber-200 bg-amber-50 text-amber-900"
        : tone === "bad"
          ? "border-rose-200 bg-rose-50 text-rose-800"
          : "border-slate-200 bg-slate-100 text-slate-600";
  return <span className={["inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em]", cls].join(" ")}>{label}</span>;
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
      <span className="text-[11px] font-semibold text-slate-500">{label}</span>
      <span className="font-semibold text-slate-800 tabular-nums">{value}</span>
    </span>
  );
}

export function Dot() {
  return <span className="h-1 w-1 rounded-full bg-slate-300" aria-hidden="true" />;
}

export function Progress({ value }: { value: number }) {
  const pct = `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
      <div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: pct }} />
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
    <label className="flex items-start justify-between gap-4 rounded-lg border border-slate-200 bg-white px-4 py-3.5">
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-slate-900">{label}</span>
        {description ? <span className="mt-1 block text-sm text-slate-500">{description}</span> : null}
      </span>
      <button
        type="button"
        onClick={onChange}
        className={[
          "mt-0.5 h-5 w-9 shrink-0 rounded-full p-0.5 transition focus:outline-none focus:ring-2 focus:ring-blue-500/20",
          checked ? "bg-blue-600" : "bg-slate-300"
        ].join(" ")}
        aria-pressed={checked}
      >
        <span className={["block h-4 w-4 rounded-full bg-white shadow-sm transition", checked ? "translate-x-4" : "translate-x-0"].join(" ")} />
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
      <button type="button" className="absolute inset-0 bg-slate-900/30 backdrop-blur-[2px]" onClick={onClose} aria-label="Close dialog" />
      <div className="absolute inset-x-0 top-16 mx-auto w-full max-w-[720px] px-6">
        <div role="dialog" aria-modal="true" className="rounded-2xl border border-slate-300 bg-white shadow-[var(--shadow-raised)]">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
            <div className="text-base font-semibold text-slate-900">{title}</div>
            <button
              type="button"
              className="rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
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
          "absolute inset-0 bg-slate-900/30 backdrop-blur-[2px] transition-opacity",
          open ? "opacity-100" : "opacity-0"
        ].join(" ")}
        onClick={onClose}
        aria-label="Close drawer"
      />
      <div
        className={[
          "absolute right-0 top-0 h-full w-full max-w-[440px] border-l border-slate-200 bg-white shadow-[var(--shadow-raised)] transition-transform",
          open ? "translate-x-0" : "translate-x-full"
        ].join(" ")}
        role="dialog"
        aria-modal="true"
      >
        <div className="flex h-14 items-center justify-between gap-3 border-b border-slate-200 px-6">
          <div className="text-base font-semibold text-slate-900">{title}</div>
          <button
            type="button"
            className="rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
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
