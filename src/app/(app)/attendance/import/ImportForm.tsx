"use client";

import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { importAttendance } from "./actions";

export type CycleOption = { value: string; label: string };

export function ImportForm({ branches, cycles }: { branches: { id: string; name: string }[]; cycles: CycleOption[] }) {
  const [state, action, pending] = useActionState(importAttendance, null);
  const [branch, setBranch] = useState("");
  const [cycle, setCycle] = useState("");
  const r = state?.result;
  return (
    <div className="space-y-4">
      {/* Submitted by hand so the form isn't reset: HR often imports several files for one branch. */}
      <form
        className="card space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          startTransition(() => action(data));
        }}
      >
        <label className="block">
          <span className="label">Branch</span>
          <select name="branch_id" className="input" required value={branch} onChange={(e) => setBranch(e.target.value)}>
            <option value="" disabled>Which branch's device is this from?</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="label">File (.xlsx or .csv)</span>
          <input type="file" name="file" accept=".xlsx,.csv,.txt" required
            className="block w-full rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-600 file:px-3 file:py-2 file:font-semibold file:text-white" />
        </label>
        <label className="block">
          <span className="label">Salary cycle</span>
          <select name="cycle" className="input" value={cycle} onChange={(e) => setCycle(e.target.value)}>
            <option value="">Take the dates from the file</option>
            {cycles.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          <span className="mt-1 block text-xs text-slate-500">Only needed for reports with no dates in them, like the Work Duration Report.</span>
        </label>
        {state?.error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">{state.error}</p>}
        <button type="submit" className="btn-primary" disabled={pending}>{pending ? "Reading and saving…" : "Import punches"}</button>
      </form>

      {r && (
        <div className="card space-y-3">
          <h2 className="text-lg font-bold">✅ Imported {r.fileName}</h2>
          <p className="text-sm text-slate-600">{r.format}{r.period && ` · ${r.period}`}</p>
          <dl className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
            {[["eSSL IDs", r.people], ["Punches read", r.punchesRead], ["New", r.inserted], ["Already had", r.duplicates]].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-slate-50 p-2">
                <dt className="text-xs font-semibold text-slate-500">{k}</dt>
                <dd className="text-xl font-extrabold">{v}</dd>
              </div>
            ))}
          </dl>
          {r.unknownCodes.length > 0 && (
            <div className="rounded-xl bg-fuchsia-50 p-3 text-sm text-fuchsia-900">
              <p className="font-semibold">{r.unknownCodes.length} eSSL IDs with punches aren't linked to anyone yet:</p>
              <p className="mt-1">{r.unknownCodes.slice(0, 20).map((u) => (u.name ? `${u.code} (${u.name})` : u.code)).join(", ")}{r.unknownCodes.length > 20 && "…"}</p>
              <Link href="/attendance/unknown" className="mt-2 inline-block font-semibold underline">Link them now →</Link>
            </div>
          )}
          {r.warnings.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-amber-700">{r.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
          )}
        </div>
      )}
    </div>
  );
}
