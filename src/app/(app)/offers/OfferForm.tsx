"use client";

import { useState } from "react";
import { ActionForm } from "@/components/ActionForm";
import { Field } from "@/components/ui";
import { DUTY_TEMPLATES } from "@/lib/offers/letter";
import { saveOffer } from "./actions";

type Opt = { id: string; name: string };
export type OfferValues = Partial<Record<string, string | number | null>>;

export function OfferForm({ values, branches, departments, designations }: {
  values: OfferValues;
  branches: (Opt & { email?: string | null })[];
  departments: Opt[];
  designations: string[];
}) {
  const v = (k: string, d = "") => String(values[k] ?? d);
  const [duties, setDuties] = useState(v("duties", DUTY_TEMPLATES["Sales Executive"]));
  const titles = [...new Set([...Object.keys(DUTY_TEMPLATES), ...designations])].sort();
  return (
    <ActionForm action={saveOffer} submit={values.id ? "Save offer" : "Create offer letter"} className="space-y-6">
      {values.id && <input type="hidden" name="id" value={String(values.id)} />}
      <section className="card grid gap-4 sm:grid-cols-2">
        <h2 className="font-bold sm:col-span-2">Candidate</h2>
        <div className="grid grid-cols-[6rem_1fr] gap-2">
          <Field label="Title">
            <select name="salutation" className="input" defaultValue={v("salutation", "Mr.")}>
              <option>Mr.</option><option>Ms.</option><option>Mrs.</option>
            </select>
          </Field>
          <Field label="Full name"><input name="candidate_name" className="input" defaultValue={v("candidate_name")} required /></Field>
        </div>
        <Field label="Address (as on the letter)"><textarea name="candidate_address" rows={2} className="input" defaultValue={v("candidate_address")} placeholder={"Roorkee, Uttarakhand"} /></Field>
        <Field label="Mobile"><input name="candidate_mobile" className="input" inputMode="tel" defaultValue={v("candidate_mobile")} /></Field>
        <Field label="Email"><input name="candidate_email" type="email" className="input" defaultValue={v("candidate_email")} /></Field>
      </section>

      <section className="card grid gap-4 sm:grid-cols-2">
        <h2 className="font-bold sm:col-span-2">Job</h2>
        <Field label="Branch (decides the letterhead)">
          <select name="branch_id" className="input" defaultValue={v("branch_id")} required>
            <option value="">Pick a branch</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </Field>
        <Field label="Department">
          <select name="department_id" className="input" defaultValue={v("department_id")}>
            <option value="">—</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <Field label="Position">
          <input name="designation" className="input" list="offer-titles" defaultValue={v("designation")} required
            onChange={(e) => { const t = DUTY_TEMPLATES[e.target.value]; if (t) setDuties(t); }} />
          <datalist id="offer-titles">{titles.map((t) => <option key={t} value={t} />)}</datalist>
        </Field>
        <Field label="Monthly salary (₹)"><input name="monthly_salary" type="number" min={1} className="input" defaultValue={v("monthly_salary")} required /></Field>
        <Field label="Date of joining"><input name="joining_date" type="date" className="input" defaultValue={v("joining_date")} required /></Field>
        <Field label="Shift timing"><input name="shift_text" className="input" defaultValue={v("shift_text")} placeholder="11:00 AM to 08:00 PM" required /></Field>
        <div className="sm:col-span-2">
          <Field label="Duties and responsibilities" hint="One per line. Text before a colon is printed in bold. Picking a known position fills a starting list.">
            <textarea name="duties" rows={7} className="input text-sm" value={duties} onChange={(e) => setDuties(e.target.value)} required />
          </Field>
        </div>
      </section>

      <details className="card">
        <summary className="cursor-pointer font-bold">Terms <span className="text-sm font-normal text-slate-500">(defaults from your Roorkee letter)</span></summary>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Field label="Unpaid training (days)"><input name="training_days" type="number" min={0} className="input" defaultValue={v("training_days", "7")} /></Field>
          <Field label="Probation (months)"><input name="probation_months" type="number" min={0} className="input" defaultValue={v("probation_months", "3")} /></Field>
          <Field label="Notice (months)"><input name="notice_months" type="number" min={0} className="input" defaultValue={v("notice_months", "1")} /></Field>
          <Field label="Uniform recovery (₹ each)"><input name="uniform_cost" type="number" min={0} className="input" defaultValue={v("uniform_cost", "1000")} /></Field>
          <Field label="Accept within (hours)"><input name="accept_hours" type="number" min={1} className="input" defaultValue={v("accept_hours", "48")} /></Field>
          <Field label="Letter date"><input name="letter_date" type="date" className="input" defaultValue={v("letter_date")} required /></Field>
          <Field label="Reply to (HR email)"><input name="hr_email" type="email" className="input" defaultValue={v("hr_email")} placeholder="hr@…" /></Field>
          <Field label="Signed by"><input name="signatory" className="input" defaultValue={v("signatory", "Authorized Signatory")} /></Field>
        </div>
      </details>
    </ActionForm>
  );
}
