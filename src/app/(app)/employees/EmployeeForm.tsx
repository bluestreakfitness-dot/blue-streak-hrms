"use client";

import { useActionState, useState } from "react";
import { Field } from "@/components/ui";
import { FormMessage, SubmitButton } from "@/components/form";
import { saveEmployee } from "./actions";

type Opt = { id: string; name: string };
type DesignationOpt = Opt & { department_id: string | null };
type ShiftOpt = Opt & { summary: string; branch_id: string | null };

export type EmployeeFormValues = Partial<Record<string, string | number | null>>;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function EmployeeForm({ values, branches, departments, designations, shifts, isNew }: {
  values: EmployeeFormValues;
  branches: Opt[];
  departments: Opt[];
  designations: DesignationOpt[];
  shifts: ShiftOpt[];
  isNew: boolean;
}) {
  const [state, action] = useActionState(saveEmployee, null);
  const v = (k: string) => (values[k] ?? "") as string;
  const [department, setDepartment] = useState(v("department_id"));
  const [designation, setDesignation] = useState(v("designation_id"));
  // A department's own designations, plus any that belong to no department.
  const designationChoices = designations.filter((d) => !d.department_id || (department !== "" && d.department_id === department));

  return (
    <form action={action} className="space-y-6">
      {values.id && <input type="hidden" name="id" value={String(values.id)} />}
      {values.offer_id && <input type="hidden" name="offer_id" value={String(values.offer_id)} />}

      <Section title="Identity">
        <Field label="Employee ID"><input name="employee_code" className="input" defaultValue={v("employee_code")} required /></Field>
        <Field label="Full name"><input name="full_name" className="input" defaultValue={v("full_name")} required /></Field>
        <Field label="Date of birth" hint="Used for birthday wishes on the home screen">
          <input type="date" name="date_of_birth" className="input" defaultValue={v("date_of_birth")} />
        </Field>
        <Field label="Gender">
          <select name="gender" className="input" defaultValue={v("gender")}>
            <option value="">—</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option>
          </select>
        </Field>
        <Field label="Mobile"><input name="mobile" className="input" inputMode="tel" defaultValue={v("mobile")} placeholder="10 digits" /></Field>
        <Field label="Personal email"><input name="personal_email" type="email" className="input" defaultValue={v("personal_email")} /></Field>
        <Field label="Emergency contact name"><input name="emergency_contact_name" className="input" defaultValue={v("emergency_contact_name")} /></Field>
        <Field label="Emergency contact phone"><input name="emergency_contact_phone" className="input" inputMode="tel" defaultValue={v("emergency_contact_phone")} /></Field>
      </Section>

      <Section title="Job">
        <Field label="Branch">
          <select name="branch_id" className="input" defaultValue={v("branch_id")} required>
            <option value="">Pick a branch</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </Field>
        <Field label="Department">
          <select name="department_id" className="input" value={department}
            onChange={(e) => {
              const next = e.target.value;
              setDepartment(next);
              const current = designations.find((d) => d.id === designation);
              if (current?.department_id && current.department_id !== next) setDesignation("");
            }}>
            <option value="">—</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <Field label="Designation" hint={department ? "Add more under Settings" : "Pick a department to see its designations"}>
          <select name="designation_id" className="input" value={designation} onChange={(e) => setDesignation(e.target.value)}>
            <option value="">—</option>
            {designationChoices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <Field label="Employment type">
          <select name="employment_type" className="input" defaultValue={v("employment_type") || "full_time"}>
            <option value="full_time">Full-time</option>
            <option value="part_time">Part-time</option>
            <option value="instructor">Group class instructor</option>
          </select>
        </Field>
        <Field label="Date of joining"><input type="date" name="date_of_joining" className="input" defaultValue={v("date_of_joining")} required /></Field>
        <Field label="Probation (months)"><input type="number" min={0} max={12} name="probation_months" className="input" defaultValue={v("probation_months") || "3"} /></Field>
        <Field label="Notice period (days)"><input type="number" min={0} name="notice_period_days" className="input" defaultValue={v("notice_period_days") || "30"} /></Field>
      </Section>

      <Section title="Shift and attendance">
        <Field label="Shift" hint="Create shifts under Settings › Shifts">
          <select name="shift_template_id" className="input" defaultValue={v("shift_template_id")}>
            <option value="">No shift yet</option>
            {shifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.summary})</option>)}
          </select>
        </Field>
        <Field label="Weekly off">
          <select name="weekly_off" className="input" defaultValue={String(values.weekly_off ?? 0)}>
            {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
          </select>
        </Field>
        {isNew && (
          <Field label="eSSL enrolment number" hint="The ID on this branch's biometric device">
            <input name="enrolment_no" className="input" inputMode="numeric" defaultValue={v("enrolment_no")} />
          </Field>
        )}
      </Section>

      <Section title="Salary">
        <Field label="Salary type" hint="All branches use Simple for now; PF/ESI comes later">
          <select name="salary_type" className="input" defaultValue={v("salary_type") || "simple"}>
            <option value="simple">Simple (total monthly salary)</option>
            <option value="structured">Structured (PF / ESI)</option>
          </select>
        </Field>
        {isNew && (
          <Field label="Total monthly salary (₹)" hint="HR entries wait for the Owner's approval">
            <input name="monthly_total" type="number" min={0} step="1" className="input" defaultValue={v("monthly_total")} />
          </Field>
        )}
      </Section>

      <Section title="Private details" note="Only HR, Accounts, the Owner and the employee can see these.">
        <Field label="Address"><input name="address" className="input" defaultValue={v("address")} /></Field>
        <Field label="PAN"><input name="pan" className="input uppercase" defaultValue={v("pan")} /></Field>
        <Field label="Aadhaar, last 4 digits" hint="The full number is never stored">
          <input name="aadhaar_last4" className="input" inputMode="numeric" maxLength={4} defaultValue={v("aadhaar_last4")} />
        </Field>
        <Field label="Bank account number"><input name="bank_account_no" className="input" defaultValue={v("bank_account_no")} /></Field>
        <Field label="IFSC"><input name="bank_ifsc" className="input uppercase" defaultValue={v("bank_ifsc")} /></Field>
        <Field label="Account holder name"><input name="bank_account_name" className="input" defaultValue={v("bank_account_name")} /></Field>
      </Section>

      <div className="sticky bottom-20 z-10 flex flex-col gap-3 rounded-2xl bg-white/90 p-3 shadow-lg ring-1 ring-slate-200 backdrop-blur lg:bottom-4">
        <FormMessage state={state} />
        <SubmitButton className="btn-primary w-full sm:w-auto sm:self-end">{isNew ? "Add employee" : "Save changes"}</SubmitButton>
      </div>
    </form>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <fieldset className="card">
      <legend className="sr-only">{title}</legend>
      <h2 className="text-base font-bold">{title}</h2>
      {note && <p className="text-xs text-slate-500">{note}</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}
