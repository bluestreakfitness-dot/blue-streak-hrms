import Link from "next/link";
import type { ReactNode } from "react";
import type { DayStatus } from "@/lib/attendance/engine";

export function PageHeader({ title, subtitle, action, back }: {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <div className="mb-5">
      {back && (
        <Link href={back.href} className="mb-2 inline-flex items-center gap-1 text-sm font-medium text-brand-600">
          ← {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
        </div>
        {action}
      </div>
    </div>
  );
}

export const STATUS_STYLE: Record<DayStatus, string> = {
  P: "bg-emerald-100 text-emerald-800 ring-emerald-200",
  PL: "bg-amber-100 text-amber-800 ring-amber-200",
  LE: "bg-orange-100 text-orange-800 ring-orange-200",
  HD: "bg-sky-100 text-sky-800 ring-sky-200",
  A: "bg-rose-100 text-rose-700 ring-rose-200",
  MP: "bg-fuchsia-100 text-fuchsia-800 ring-fuchsia-200",
  WO: "bg-slate-100 text-slate-500 ring-slate-200",
  PH: "bg-violet-100 text-violet-800 ring-violet-200",
  NS: "bg-slate-100 text-slate-400 ring-slate-200",
  NC: "bg-slate-50 text-slate-400 ring-slate-200",
  SL: "bg-teal-100 text-teal-800 ring-teal-200",
  CL: "bg-cyan-100 text-cyan-800 ring-cyan-200",
  UL: "bg-stone-200 text-stone-700 ring-stone-300",
};

export function StatusChip({ status, className = "" }: { status: DayStatus; className?: string }) {
  return (
    <span className={`inline-flex min-w-9 items-center justify-center rounded-lg px-1.5 py-0.5 text-xs font-bold ring-1 ${STATUS_STYLE[status]} ${className}`}>
      {status}
    </span>
  );
}

export function Pill({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "green" | "amber" | "red" | "blue" }) {
  const tones = {
    slate: "bg-slate-100 text-slate-700",
    green: "bg-emerald-100 text-emerald-800",
    amber: "bg-amber-100 text-amber-800",
    red: "bg-rose-100 text-rose-700",
    blue: "bg-brand-100 text-brand-700",
  };
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${tones[tone]}`}>{children}</span>;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 p-8 text-center">
      <p className="font-semibold text-slate-700">{title}</p>
      {children && <div className="mt-1 text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, accent = "text-slate-900" }: { label: string; value: ReactNode; hint?: ReactNode; accent?: string }) {
  return (
    <div className="card">
      <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{label}</p>
      <p className={`mt-1 text-3xl font-extrabold tracking-tight ${accent}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}
