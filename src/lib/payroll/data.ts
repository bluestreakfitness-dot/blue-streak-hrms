import "server-only";
import { createClient } from "../supabase/server";
import { attendanceForEmployees, fetchAll } from "../data";
import { addDays, todayIST, type ISODate } from "../attendance/dates";
import { cycleByName, cycleForDate, type SalaryCycle } from "../attendance/cycle";
import { segmentsOf, type ShiftTemplate } from "../attendance/engine";
import type { ComputedDay } from "../attendance/compute";
import { computePayroll, type Adjustment, type PayrollResult, type SalaryVersion } from "./compute";

export type PayrollRun = {
  id: string;
  branch_id: string;
  cycle_year: number;
  cycle_month: number;
  status: "draft" | "submitted" | "locked" | "paid";
  note: string | null;
  submitted_at: string | null;
  locked_at: string | null;
  paid_at: string | null;
};

export type SlipBranch = { name: string; brand: string; legal_entity: string | null; address: string | null; state: string };
export type SlipEmployee = {
  id: string;
  employee_code: string;
  full_name: string;
  designation: string | null;
  department: string | null;
  date_of_joining: string;
  exit_date: string | null;
  bank: string | null; // masked
  pan: string | null;
};
/** Everything a salary slip shows. Saved as-is when the Owner locks payroll. */
export type Slip = {
  version: 1;
  cycle: { year: number; month: number; name: string; start: ISODate; end: ISODate; payDate: ISODate };
  branch: SlipBranch;
  employee: SlipEmployee;
  result: PayrollResult;
  adjustments: (Adjustment & { id: string })[];
};

export type PayrollRow = { slip: Slip; days: ComputedDay[] };

export const cycleKey = (c: { year: number; month: number }) => `${c.year}-${String(c.month).padStart(2, "0")}`;

export function parseCycle(v: unknown, today = todayIST()): SalaryCycle {
  if (typeof v === "string" && /^\d{4}-\d{2}$/.test(v)) {
    const m = Number(v.slice(5));
    if (m >= 1 && m <= 12) return cycleByName(Number(v.slice(0, 4)), m);
  }
  // Payroll is run for the cycle that has just closed (on the 23rd that's the one ending yesterday).
  return cycleForDate(addDays(today, -1));
}

type EmpRow = {
  id: string; employee_code: string; full_name: string; branch_id: string; date_of_joining: string; exit_date: string | null;
  weekly_off: number; shift_template_id: string | null; probation_end_date: string | null; employment_type: string;
  departments: { name: string } | null; designations: { name: string } | null;
};

/** Live payroll for a branch's cycle, from attendance, salaries and adjustments. Pay viewers only. */
export async function branchPayroll(branchId: string, cycle: SalaryCycle, onlyEmployee?: string): Promise<{ run: PayrollRun | null; rows: PayrollRow[]; branch: SlipBranch | null }> {
  const supabase = await createClient();
  let q = supabase.from("employees")
    .select("id, employee_code, full_name, branch_id, date_of_joining, exit_date, weekly_off, shift_template_id, probation_end_date, employment_type, departments(name), designations(name)")
    .eq("branch_id", branchId).lte("date_of_joining", cycle.end).or(`exit_date.is.null,exit_date.gte.${cycle.start}`).order("full_name");
  if (onlyEmployee) q = q.eq("id", onlyEmployee);
  const [{ data: empData }, { data: run }, { data: branch }] = await Promise.all([
    q,
    supabase.from("payroll_runs").select("*").eq("branch_id", branchId).eq("cycle_year", cycle.year).eq("cycle_month", cycle.month).maybeSingle(),
    supabase.from("branches").select("name, brand, legal_entity, address, state").eq("id", branchId).maybeSingle(),
  ]);
  const emps = (empData ?? []) as unknown as EmpRow[];
  const ids = emps.map((e) => e.id);
  if (ids.length === 0) return { run: (run as PayrollRun | null) ?? null, rows: [], branch: branch as SlipBranch | null };

  const [att, salaries, adjustments, privs, shifts] = await Promise.all([
    attendanceForEmployees(emps, cycle.start, cycle.end),
    fetchAll<{ employee_id: string } & SalaryVersion>((a, b) => supabase.from("salary_versions")
      .select("employee_id, effective_from, monthly_total, bonus").in("employee_id", ids).eq("status", "approved")
      .lte("effective_from", cycle.end).order("id").range(a, b)),
    fetchAll<{ employee_id: string } & Adjustment & { id: string }>((a, b) => supabase.from("payroll_adjustments")
      .select("id, employee_id, kind, label, amount, note").in("employee_id", ids)
      .eq("cycle_year", cycle.year).eq("cycle_month", cycle.month).order("created_at").range(a, b)),
    supabase.from("employee_private").select("employee_id, bank_account_no, bank_ifsc, pan").in("employee_id", ids),
    supabase.from("shift_templates").select("*").in("id", [...new Set(emps.map((e) => e.shift_template_id).filter(Boolean))] as string[]),
  ]);
  const shiftMin = new Map(((shifts.data ?? []) as (ShiftTemplate & { id: string })[])
    .map((s) => [s.id, segmentsOf(s).reduce((t, g) => t + g.end - g.start, 0)]));
  const privBy = new Map((privs.data ?? []).map((p) => [p.employee_id as string, p]));

  const rows: PayrollRow[] = emps.map((e) => {
    const a = att.get(e.id)!;
    const adj = adjustments.filter((x) => x.employee_id === e.id);
    const result = computePayroll({
      cycle,
      days: a.days,
      weeklyOff: e.weekly_off,
      salaries: salaries.filter((s) => s.employee_id === e.id),
      shiftMinutes: e.shift_template_id ? shiftMin.get(e.shift_template_id) ?? null : null,
      classes: a.classes,
      adjustments: adj,
    });
    const open = a.duty.filter((d) => d.status === "pending" || d.status === "referred").length;
    if (open) result.warnings.push(`${open} shift-change or official-duty request${open === 1 ? "" : "s"} not decided yet`);
    if (cycle.end >= todayIST()) result.warnings.unshift("The cycle hasn't closed yet, so this is pay so far");
    const p = privBy.get(e.id);
    return {
      days: a.days,
      slip: {
        version: 1,
        cycle: { year: cycle.year, month: cycle.month, name: cycle.name, start: cycle.start, end: cycle.end, payDate: cycle.payDate },
        branch: branch as SlipBranch,
        employee: {
          id: e.id,
          employee_code: e.employee_code,
          full_name: e.full_name,
          designation: e.designations?.name ?? null,
          department: e.departments?.name ?? null,
          date_of_joining: e.date_of_joining,
          exit_date: e.exit_date,
          bank: p?.bank_account_no ? `••••${String(p.bank_account_no).slice(-4)}${p.bank_ifsc ? ` · ${p.bank_ifsc}` : ""}` : null,
          pan: p?.pan ?? null,
        },
        result,
        adjustments: adj.map(({ id, kind, label, amount, note }) => ({ id, kind, label, amount: Number(amount), note })),
      },
    };
  });
  return { run: (run as PayrollRun | null) ?? null, rows, branch: branch as SlipBranch | null };
}

/** Saved slips of a locked or paid run, by employee. */
export async function savedSlips(runId: string): Promise<Map<string, { id: string; net: number; slip: Slip }>> {
  const supabase = await createClient();
  const lines = await fetchAll<{ id: string; employee_id: string; net: number; slip: Slip }>((a, b) =>
    supabase.from("payroll_lines").select("id, employee_id, net, slip").eq("run_id", runId).order("id").range(a, b));
  return new Map(lines.map((l) => [l.employee_id, { id: l.id, net: Number(l.net), slip: l.slip }]));
}
