import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { onlySuperAdmin } from "@/lib/hrOnly";
import { shiftCycle } from "@/lib/attendance/cycle";
import { inr } from "@/lib/payroll/compute";
import { branchPayroll, cycleKey, parseCycle, savedSlips } from "@/lib/payroll/data";
import { ActionForm } from "@/components/ActionForm";
import { SlipView } from "@/components/SlipView";
import { Field, PageHeader } from "@/components/ui";
import { addAdjustment, removeAdjustment } from "../actions";

export const metadata = { title: "Pay breakdown" };

export default async function PayBreakdownPage({ params, searchParams }: PageProps<"/payroll/[employeeId]">) {
  const user = await requireRole("owner", "hr_admin", "accounts");
  const { employeeId } = await params;
  const readOnly = user.role === "hr_admin" && (await onlySuperAdmin(user, employeeId));
  const sp = await searchParams;
  const cycle = parseCycle(sp.cycle);
  const supabase = await createClient();
  const { data: emp } = await supabase.from("employees").select("id, branch_id, full_name").eq("id", employeeId).maybeSingle();
  if (!emp) notFound();
  const { run, rows } = await branchPayroll(emp.branch_id, cycle, emp.id);
  const row = rows[0];
  const locked = run?.status === "locked" || run?.status === "paid";
  const saved = locked && run ? (await savedSlips(run.id)).get(emp.id) : undefined;
  const nav = (n: number) => `?cycle=${cycleKey(shiftCycle(cycle, n))}`;

  return (
    <div className="space-y-5">
      <PageHeader title={emp.full_name} subtitle={`${cycle.name} Salary`}
        back={{ href: `/payroll?branch=${emp.branch_id}&cycle=${cycleKey(cycle)}`, label: "Payroll" }}
        action={<div className="flex gap-2">
          <Link href={nav(-1)} className="btn-secondary px-3">‹</Link>
          <Link href={nav(1)} className="btn-secondary px-3">›</Link>
        </div>} />
      {!row ? <p className="card text-sm text-slate-500">Not employed at this branch during this cycle.</p> : (
        <>
          {saved && (
            <p className="rounded-2xl bg-brand-50 p-4 text-sm text-brand-800">
              Payroll is locked. <Link href={`/payroll/slip/${saved.id}`} className="font-semibold underline">Open the saved slip</Link> ({inr(saved.net)}). Below is a fresh calculation from today&apos;s data.
            </p>
          )}
          {row.slip.result.held.length > 0 && (
            <p className="rounded-2xl bg-fuchsia-50 p-4 text-sm text-fuchsia-800">
              On hold: {row.slip.result.held.join(", ")}. <Link href={`/employees/${emp.id}?cycle=${cycleKey(cycle)}`} className="font-semibold underline">Open their calendar</Link>.
            </p>
          )}
          {row.slip.result.warnings.map((w) => <p key={w} className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-800">{w}</p>)}
          <SlipView slip={row.slip} draft />

          <section className="card mx-auto max-w-3xl">
            <h2 className="font-bold">Additions and deductions</h2>
            <p className="text-xs text-slate-500">Salary advance or loan recovery, fines, uniform recovery, incentives, arrears… Each shows on the slip with its note.</p>
            <ul className="mt-3 space-y-2 text-sm">
              {row.slip.adjustments.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
                  <span><b className={a.kind === "addition" ? "text-emerald-700" : "text-rose-700"}>{a.kind === "addition" ? "+" : "−"}{inr(a.amount)}</b> {a.label}
                    {a.note && <span className="block text-xs text-slate-500">{a.note}</span>}</span>
                  {!locked && !readOnly && (
                    <form action={removeAdjustment}>
                      <input type="hidden" name="id" value={a.id} />
                      <button className="text-xs font-semibold text-rose-600">Remove</button>
                    </form>
                  )}
                </li>
              ))}
              {row.slip.adjustments.length === 0 && <li className="text-slate-500">None this cycle.</li>}
            </ul>
            {locked ? <p className="mt-3 text-sm text-slate-500">Locked: add anything new to the next cycle.</p>
              : readOnly ? <p className="mt-3 text-sm text-slate-500">Only the Super Admin can change an HR Admin&apos;s pay.</p> : (
              <ActionForm action={addAdjustment} submit="Add" className="mt-3 grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="employee_id" value={emp.id} />
                <input type="hidden" name="cycle" value={cycleKey(cycle)} />
                <Field label="Type">
                  <select name="kind" className="input" defaultValue="deduction">
                    <option value="deduction">Deduction</option>
                    <option value="addition">Addition</option>
                  </select>
                </Field>
                <Field label="What">
                  <input name="label" className="input" list="adj-labels" placeholder="Salary advance" required />
                  <datalist id="adj-labels">
                    {["Salary advance", "Loan EMI", "Fine", "Uniform recovery", "Sales incentive", "PT commission", "Arrears", "Bonus"].map((l) => <option key={l} value={l} />)}
                  </datalist>
                </Field>
                <Field label="Amount (₹)"><input name="amount" type="number" min={1} step="0.01" className="input" required /></Field>
                <Field label="Note"><input name="note" className="input" placeholder="2nd of 4 instalments" /></Field>
              </ActionForm>
            )}
          </section>
        </>
      )}
    </div>
  );
}
