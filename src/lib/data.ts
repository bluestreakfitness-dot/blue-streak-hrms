import "server-only";
import { createClient } from "./supabase/server";
import { computeDays, summarise } from "./attendance/compute";
import { addDays, fromIST, todayIST, type ISODate } from "./attendance/dates";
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

type EmployeeForAttendance = {
  id: string;
  branch_id: string;
  date_of_joining: string;
  exit_date: string | null;
  weekly_off: number;
  shift_template_id: string | null;
};

export async function employeeAttendance(emp: EmployeeForAttendance, from: ISODate, to: ISODate) {
  const supabase = await createClient();
  const range = istRange(from, to);
  const [punches, holidays, shift] = await Promise.all([
    supabase.from("employee_punches").select("punched_at").eq("employee_id", emp.id)
      .gte("punched_at", range.gte).lt("punched_at", range.lt).order("punched_at").limit(5000),
    supabase.from("holidays").select("holiday_date").eq("branch_id", emp.branch_id)
      .gte("holiday_date", from).lte("holiday_date", to),
    emp.shift_template_id
      ? supabase.from("shift_templates").select("*").eq("id", emp.shift_template_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const days = computeDays({
    from,
    to,
    today: todayIST(),
    punches: (punches.data ?? []).map((p) => p.punched_at as string),
    shift: (shift.data as ShiftTemplate | null) ?? null,
    weeklyOff: emp.weekly_off,
    holidays: new Set((holidays.data ?? []).map((h) => h.holiday_date as string)),
    joinDate: emp.date_of_joining,
    exitDate: emp.exit_date,
  });
  return { days, summary: summarise(days), shift: (shift.data as Shift | null) ?? null };
}
