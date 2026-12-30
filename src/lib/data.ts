import "server-only";
import { createClient } from "./supabase/server";
import { computeDays, summarise, type ComputedDay, type CycleSummary, type DayOverride, type ScheduledClass } from "./attendance/compute";
import { addDays, daysBetweenInclusive, fromIST, todayIST, type ISODate } from "./attendance/dates";
import type { LeaveType } from "./leave/rules";
import { dutyOverride, latestDecisions, type DutyRow } from "./duty/rules";
import type { ShiftTemplate } from "./attendance/engine";

export type Branch = { id: string; code: string; name: string; brand: string; state: string; kind: string; is_active: boolean };
export type Lookup = { id: string; name: string };
export type Designation = Lookup & { department_id: string | null };
export type Shift = ShiftTemplate & { id: string; name: string; branch_id: string | null; is_active: boolean };

export async function listBranches(): Promise<Branch[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("branches").select("id, code, name, brand, state, kind, is_active").order("name");
  return data ?? [];
}

export async function listLookups() {
  const supabase = await createClient();
  const [branches, departments, designations, shifts] = await Promise.all([
    listBranches(),
    supabase.from("departments").select("id, name").order("name"),
    supabase.from("designations").select("id, name, department_id").order("name"),
    supabase.from("shift_templates").select("*").eq("is_active", true).order("name"),
  ]);
  return {
    branches,
    departments: (departments.data ?? []) as Lookup[],
    designations: (designations.data ?? []) as Designation[],
    shifts: (shifts.data ?? []) as Shift[],
  };
}

export function shiftSummary(s: Pick<Shift, "kind" | "seg1_start" | "seg1_end" | "seg2_start" | "seg2_end">): string {
  const t = (x: string | null | undefined) => (x ?? "").slice(0, 5);
  return s.kind === "split"
    ? `${t(s.seg1_start)}–${t(s.seg1_end)} & ${t(s.seg2_start)}–${t(s.seg2_end)}`
    : `${t(s.seg1_start)}–${t(s.seg1_end)}`;
}

/** UTC range covering IST calendar dates from..to inclusive. */
export function istRange(from: ISODate, to: ISODate) {
  return { gte: fromIST(from, 0, 0).toISOString(), lt: fromIST(addDays(to, 1), 0, 0).toISOString() };
}

export type EmployeeForAttendance = {
  id: string;
  probation_end_date?: string | null;
  branch_id: string;
  date_of_joining: string;
  exit_date: string | null;
  weekly_off: number;
  shift_template_id: string | null;
};

type ScheduleRow = { id: string; employee_id: string; name: string; start_time: string; end_time: string; days: number[] };

/** Active classes of per-class instructors, with rates where the viewer may see pay (else 0). */
export async function instructorClasses(employeeIds: string[]): Promise<Map<string, ScheduledClass[]>> {
  const out = new Map<string, ScheduledClass[]>();
  if (employeeIds.length === 0) return out;
  const supabase = await createClient();
  const [{ data: sched }, { data: rates }] = await Promise.all([
    supabase.from("instructor_class_schedule").select("id, employee_id, name, start_time, end_time, days").in("employee_id", employeeIds),
    supabase.from("instructor_classes").select("id, rate").in("employee_id", employeeIds).eq("is_active", true),
  ]);
  const rate = new Map((rates ?? []).map((r) => [r.id as string, Number(r.rate)]));
  for (const c of (sched ?? []) as ScheduleRow[]) {
    const list = out.get(c.employee_id) ?? [];
    list.push({ id: c.id, name: c.name, start: c.start_time.slice(0, 5), end: c.end_time.slice(0, 5), days: c.days, rate: rate.get(c.id) ?? 0 });
    out.set(c.employee_id, list);
  }
  return out;
}

/** Reads every row of a query, 1000 at a time (Supabase caps each response at 1000 rows). */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

/**
 * Shift-change and official-duty requests for employees over a date range, oldest first.
 * Until its migration has been run the table doesn't exist; that reads as "no requests", so
 * attendance and payroll keep working.
 */
export async function dutyRequests(employeeIds: string[], from: ISODate, to: ISODate): Promise<DutyRow[]> {
  if (employeeIds.length === 0) return [];
  const supabase = await createClient();
  try {
    return await fetchAll<DutyRow>((a, b) =>
      supabase.from("duty_requests").select("*").in("employee_id", employeeIds)
        .gte("work_date", from).lte("work_date", to).order("created_at").order("id").range(a, b));
  } catch (e) {
    if (/duty_requests/.test((e as Error).message) && /schema cache|does not exist/.test((e as Error).message)) return [];
    throw e;
  }
}

/** Approved leave and HR status corrections for employees over a date range, by employee then date. */
export async function dayAdjustments(employeeIds: string[], from: ISODate, to: ISODate) {
  const leaves = new Map<string, Map<ISODate, LeaveType>>();
  const overrides = new Map<string, Map<ISODate, DayOverride>>();
  const duty = new Map<string, DutyRow[]>();
  if (employeeIds.length === 0) return { leaves, overrides, duty };
  const supabase = await createClient();
  const [lv, co, du] = await Promise.all([
    fetchAll<{ employee_id: string; leave_type: LeaveType; from_date: string; to_date: string }>((a, b) =>
      supabase.from("leave_requests").select("employee_id, leave_type, from_date, to_date").in("employee_id", employeeIds)
        .eq("status", "approved").lte("from_date", to).gte("to_date", from).order("id").range(a, b)),
    fetchAll<{ employee_id: string; work_date: string; set_status: DayOverride["status"]; reason: string; decided_at: string | null }>((a, b) =>
      supabase.from("attendance_corrections").select("employee_id, work_date, set_status, reason, decided_at").in("employee_id", employeeIds)
        .eq("status", "approved").eq("kind", "status").gte("work_date", from).lte("work_date", to)
        .order("decided_at").range(a, b)),
    dutyRequests(employeeIds, from, to),
  ]);
  for (const l of lv) {
    const m = leaves.get(l.employee_id) ?? new Map<ISODate, LeaveType>();
    for (const d of daysBetweenInclusive(l.from_date < from ? from : l.from_date, l.to_date > to ? to : l.to_date)) m.set(d, l.leave_type);
    leaves.set(l.employee_id, m);
  }
  const fixedAt = new Map<string, number>();
  for (const c of co) {
    const m = overrides.get(c.employee_id) ?? new Map<ISODate, DayOverride>();
    m.set(c.work_date, { status: c.set_status, reason: c.reason }); // later decisions win
    overrides.set(c.employee_id, m);
    fixedAt.set(`${c.employee_id}|${c.work_date}`, Date.parse(c.decided_at ?? "") || 0);
  }
  for (const r of du) duty.set(r.employee_id, [...(duty.get(r.employee_id) ?? []), r]);
  for (const [emp, rows] of duty) {
    const m = overrides.get(emp) ?? new Map<ISODate, DayOverride>();
    for (const [date, r] of latestDecisions(rows)) {
      const o = dutyOverride(r);
      // Between an HR fix and a manager's decision on the same day, the later one wins.
      if (o && Date.parse(r.decided_at!) > (fixedAt.get(`${emp}|${date}`) ?? 0)) m.set(date, o);
    }
    overrides.set(emp, m);
  }
  return { leaves, overrides, duty };
}

/**
 * Attendance for many employees over a date range (a branch's salary cycle, say), with leave and
 * HR corrections applied. Reads punches in pages, so it works past Supabase's 1000-row limit.
 */
export async function attendanceForEmployees(emps: EmployeeForAttendance[], from: ISODate, to: ISODate, today = todayIST()) {
  const out = new Map<string, { days: ComputedDay[]; summary: CycleSummary; shift: Shift | null; classes: ScheduledClass[] | null; duty: DutyRow[] }>();
  if (emps.length === 0) return out;
  const supabase = await createClient();
  const ids = emps.map((e) => e.id);
  const range = istRange(from, to);
  const shiftIds = [...new Set(emps.map((e) => e.shift_template_id).filter(Boolean))] as string[];
  const branchIds = [...new Set(emps.map((e) => e.branch_id))];
  const [punches, holidays, shifts, classes, adj] = await Promise.all([
    fetchAll<{ employee_id: string; punched_at: string }>((a, b) =>
      supabase.from("employee_punches").select("employee_id, punched_at").in("employee_id", ids)
        .gte("punched_at", range.gte).lt("punched_at", range.lt).order("id").range(a, b)),
    supabase.from("holidays").select("branch_id, holiday_date").in("branch_id", branchIds).gte("holiday_date", from).lte("holiday_date", to),
    shiftIds.length ? supabase.from("shift_templates").select("*").in("id", shiftIds) : Promise.resolve({ data: [] }),
    instructorClasses(ids),
    dayAdjustments(ids, from, to),
  ]);
  const punchesBy = new Map<string, string[]>();
  for (const p of punches) {
    const list = punchesBy.get(p.employee_id) ?? [];
    list.push(p.punched_at);
    punchesBy.set(p.employee_id, list);
  }
  const holBy = new Map<string, Set<ISODate>>();
  for (const h of holidays.data ?? []) {
    const set = holBy.get(h.branch_id) ?? new Set<ISODate>();
    set.add(h.holiday_date);
    holBy.set(h.branch_id, set);
  }
  const shiftBy = new Map(((shifts.data ?? []) as Shift[]).map((s) => [s.id, s]));
  for (const emp of emps) {
    const shift = emp.shift_template_id ? shiftBy.get(emp.shift_template_id) ?? null : null;
    const myClasses = classes.get(emp.id) ?? null;
    const days = computeDays({
      from,
      to,
      today,
      punches: punchesBy.get(emp.id) ?? [],
      shift,
      weeklyOff: emp.weekly_off,
      holidays: holBy.get(emp.branch_id) ?? new Set(),
      joinDate: emp.date_of_joining,
      exitDate: emp.exit_date,
      classes: myClasses,
      leaves: adj.leaves.get(emp.id),
      overrides: adj.overrides.get(emp.id),
      probationEnd: emp.probation_end_date ?? null,
    });
    out.set(emp.id, { days, summary: summarise(days), shift, classes: myClasses, duty: adj.duty.get(emp.id) ?? [] });
  }
  return out;
}

export async function employeeAttendance(emp: EmployeeForAttendance, from: ISODate, to: ISODate) {
  const res = await attendanceForEmployees([emp], from, to);
  return res.get(emp.id)!;
}

/** The branch asked for if the user can see it, else the first visible branch that has staff. */
export async function pickBranch(param: unknown, visible: Branch[]): Promise<string | undefined> {
  if (typeof param === "string" && visible.some((b) => b.id === param)) return param;
  const supabase = await createClient();
  const { data } = await supabase.from("employees").select("branch_id").neq("status", "exited").limit(1000);
  const staffed = new Set((data ?? []).map((e) => e.branch_id as string));
  return (visible.find((b) => staffed.has(b.id)) ?? visible[0])?.id;
}
