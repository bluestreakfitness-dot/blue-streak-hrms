"use client";

import { useActionState, useState } from "react";
import { Field } from "@/components/ui";
import { FormMessage, SubmitButton } from "@/components/form";
import { saveShift } from "../actions";

export type ShiftValues = {
  id?: string;
  name?: string;
  branch_id?: string | null;
  kind?: "straight" | "split";
  seg1_start?: string;
  seg1_end?: string;
  seg2_start?: string | null;
  seg2_end?: string | null;
  late_grace_min?: number;
  early_grace_min?: number;
  full_day_min?: number;
  half_day_min?: number;
  session_based?: boolean;
};

export function ShiftForm({ values = {}, branches }: { values?: ShiftValues; branches: { id: string; name: string }[] }) {
  const [state, action] = useActionState(saveShift, null);
  const [kind, setKind] = useState(values.kind ?? "straight");
  const t = (x?: string | null) => (x ?? "").slice(0, 5);
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      {values.id && <input type="hidden" name="id" value={values.id} />}
      <Field label="Name"><input name="name" className="input" defaultValue={values.name} placeholder="e.g. Trainer split" required /></Field>
      <Field label="Branch">
        <select name="branch_id" className="input" defaultValue={values.branch_id ?? ""}>
          <option value="">All branches</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </Field>
      <Field label="Type">
        <select name="kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as "straight" | "split")}>
          <option value="straight">Straight (one block)</option>
          <option value="split">Split (morning and evening)</option>
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={kind === "split" ? "1st half starts" : "Starts"}><input type="time" name="seg1_start" className="input" defaultValue={t(values.seg1_start)} required /></Field>
        <Field label={kind === "split" ? "1st half ends" : "Ends"}><input type="time" name="seg1_end" className="input" defaultValue={t(values.seg1_end)} required /></Field>
      </div>
      {kind === "split" && (
        <div className="grid grid-cols-2 gap-2 sm:col-start-2">
          <Field label="2nd half starts"><input type="time" name="seg2_start" className="input" defaultValue={t(values.seg2_start)} required /></Field>
          <Field label="2nd half ends"><input type="time" name="seg2_end" className="input" defaultValue={t(values.seg2_end)} required /></Field>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 sm:col-span-2 sm:grid-cols-4">
        <Field label="Late grace (min)"><input type="number" name="late_grace_min" className="input" defaultValue={values.late_grace_min ?? 15} /></Field>
        <Field label="Early grace (min)"><input type="number" name="early_grace_min" className="input" defaultValue={values.early_grace_min ?? 10} /></Field>
        <Field label="Full day (hours)"><input type="number" step="0.25" name="full_day_hours" className="input" defaultValue={(values.full_day_min ?? 360) / 60} /></Field>
        <Field label="Half day from (hours)"><input type="number" step="0.25" name="half_day_hours" className="input" defaultValue={(values.half_day_min ?? 180) / 60} /></Field>
      </div>
      <label className="flex items-start gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="session_based" defaultChecked={Boolean(values.session_based)} className="mt-1" />
        <span><b>Class sessions</b> (salaried group class instructors). Hours are ignored: every session attended is a full day, one of two is a half day, none is absent.</span>
      </label>
      <div className="flex flex-col gap-2 sm:col-span-2">
        <FormMessage state={state} />
        <SubmitButton className="btn-primary sm:self-start">{values.id ? "Save shift" : "Add shift"}</SubmitButton>
      </div>
    </form>
  );
}
