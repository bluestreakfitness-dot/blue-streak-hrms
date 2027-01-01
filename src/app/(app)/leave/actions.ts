"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { cycleForDate } from "@/lib/attendance/cycle";
import { todayIST, type ISODate } from "@/lib/attendance/dates";
import { checkLeave, leaveDates, overridable } from "@/lib/leave/rules";
import { bookedLeave } from "@/lib/requests";
import { isDutyKind } from "@/lib/duty/rules";
import { ONLY_SUPER_ADMIN, onlySuperAdmin } from "@/lib/hrOnly";
import { isAdminRole } from "@/lib/roles";
import type { ActionState } from "@/components/form";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the dates");

function refresh(employeeId?: string) {
  revalidatePath("/", "layout"); // the red number on Requests
  revalidatePath("/leave");
  revalidatePath("/requests");
  revalidatePath("/attendance");
  revalidatePath("/");
  if (employeeId) revalidatePath(`/employees/${employeeId}`);
}

function friendly(msg: string) {
  if (msg.includes("duty_requests_one_live")) return "There's already a request for that day. Cancel it first, or wait for the decision.";
  if (msg.includes("duty_requests") && msg.includes("schema cache")) return "This needs a database update that hasn't been run yet. Please tell HR.";
  if (msg.includes("row-level security")) return "You don't have access to that person.";
  return msg;
}

const leaveSchema = z.object({
  employee_id: z.string().uuid(),
  leave_type: z.enum(["SL", "CL"]),
  from_date: isoDate,
  to_date: isoDate,
  reason: z.string().trim().max(500).optional(),
  hr_note: z.string().trim().max(500).optional(),
});

/** Employees ask for their own leave. HR (or the Owner) can record leave for anyone, approved at once. */
export async function applyLeave(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  const p = leaveSchema.safeParse(Object.fromEntries(form.entries()));
  if (!p.success) return { error: p.error.issues[0].message };
  const { employee_id, leave_type, from_date, to_date, reason, hr_note } = p.data;
  if (to_date < from_date) return { error: "The last day can't be before the first." };
  const self = employee_id === user.employeeId;
  const admin = isAdminRole(user.role) && !self;
  if (!self && !admin) return { error: "You can only ask for your own leave." };
  if (!self && (await onlySuperAdmin(user, employee_id))) return { error: ONLY_SUPER_ADMIN };

  const supabase = await createClient();
  const { data: emp } = await supabase.from("employees").select("id, branch_id, weekly_off, probation_end_date").eq("id", employee_id).maybeSingle();
  if (!emp) return { error: "Employee not found." };
  const { data: hol } = await supabase.from("holidays").select("holiday_date").eq("branch_id", emp.branch_id)
    .gte("holiday_date", from_date).lte("holiday_date", to_date);
  const holidays = new Set((hol ?? []).map((h) => h.holiday_date as ISODate));
  const dates = leaveDates(from_date, to_date, emp.weekly_off, holidays);
  const { approved, waiting } = await bookedLeave(emp);
  const today = todayIST();
  const check = checkLeave({
    type: leave_type, dates, booked: [...approved, ...waiting], probationEnd: emp.probation_end_date, today,
    earliest: cycleForDate(today).start, weeklyOff: emp.weekly_off, holidays,
  });
  if (check.problems.length) {
    const hard = check.problems.filter((x) => !overridable(x));
    if (!admin || hard.length) return { error: (hard[0] ?? check.problems[0]).message };
    if (!hr_note) return { error: `${check.problems.map((x) => x.message).join(" ")} To allow it anyway, add a note saying why.` };
  }

  const { error } = await supabase.from("leave_requests").insert({
    employee_id, leave_type, from_date, to_date,
    reason: reason || null,
    hr_note: admin && check.problems.length ? hr_note : null,
    status: admin ? "approved" : "pending",
  });
  if (error) return { error: friendly(error.message) };
  refresh(employee_id);
  const unpaid = check.unpaid.length ? ` ${check.unpaid.length} of the days fall in probation, so they are unpaid.` : "";
  return {
    message: admin
      ? `Leave recorded: ${dates.length} ${leave_type} day${dates.length === 1 ? "" : "s"}.${unpaid}`
      : `Sent to ${user.actualRole === "hr_admin" ? "the Super Admin" : "your manager"}: ${dates.length} ${leave_type} day${dates.length === 1 ? "" : "s"}.${unpaid}`,
  };
}

const correctionSchema = z.object({
  employee_id: z.string().uuid(),
  work_date: isoDate,
  kind: z.enum(["punch", "status", "shift_change", "official_duty"]),
  punch_time: z.string().optional(),
  set_status: z.string().optional(),
  from_time: z.string().optional(),
  to_time: z.string().optional(),
  reason: z.string().trim().min(3, "Say what happened").max(500),
});

/**
 * Employees ask to fix a day; HR's own fixes are approved at once. "Shift changed by the manager"
 * and "official duty" go to HR, who refers them to the branch manager to decide.
 */
export async function requestCorrection(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  const p = correctionSchema.safeParse(Object.fromEntries(form.entries()));
  if (!p.success) return { error: p.error.issues[0].message };
  const d = p.data;
  const self = d.employee_id === user.employeeId;
  const admin = isAdminRole(user.role) && !self;
  if (!self && !admin) return { error: "You can only ask to fix your own attendance." };
  if (!self && (await onlySuperAdmin(user, d.employee_id))) return { error: ONLY_SUPER_ADMIN };
  const today = todayIST();
  if (d.work_date > today) return { error: "That day hasn't happened yet." };
  if (!admin && d.work_date < cycleForDate(today).start) return { error: "Only days in the open salary cycle can be fixed. Ask HR about older days." };
  if (isDutyKind(d.kind)) {
    if (!self) return { error: "Use Set the day's status instead." };
    const time = /^\d{2}:\d{2}$/;
    const from_time = time.test(d.from_time ?? "") ? d.from_time! : null;
    const to_time = time.test(d.to_time ?? "") ? d.to_time! : null;
    if (d.kind === "shift_change" && !(from_time && to_time)) return { error: "Enter the timings your manager gave you." };
    if (to_time && !from_time) return { error: "Enter the start time too." };
    if (from_time && to_time && to_time <= from_time) return { error: "The end time has to be after the start time." };
    const supabase = await createClient();
    const { error } = await supabase.from("duty_requests").insert({
      employee_id: d.employee_id, work_date: d.work_date, kind: d.kind, from_time, to_time, reason: d.reason,
    });
    if (error) return { error: friendly(error.message) };
    refresh(d.employee_id);
    return { message: user.actualRole === "hr_admin" ? "Sent to the Super Admin, who decides." : "Sent to HR, who will refer it to your branch manager." };
  }
  let punch_time: string | null = null;
  let set_status: string | null = null;
  if (d.kind === "punch") {
    if (!/^\d{2}:\d{2}$/.test(d.punch_time ?? "")) return { error: "Enter the time of the missing punch." };
    punch_time = d.punch_time!;
  } else {
    if (!["P", "HD", "A"].includes(d.set_status ?? "")) return { error: "Pick what the day should be." };
    set_status = d.set_status!;
  }
  const supabase = await createClient();
  const { error } = await supabase.from("attendance_corrections").insert({
    employee_id: d.employee_id, work_date: d.work_date, kind: d.kind, punch_time, set_status, reason: d.reason,
    status: admin ? "approved" : "pending",
  });
  if (error) return { error: friendly(error.message) };
  refresh(d.employee_id);
  return { message: admin ? "Saved. The day is recalculated." : user.actualRole === "hr_admin" ? "Sent to the Super Admin for approval." : "Sent to your manager for approval." };
}

const TABLES = { leave: "leave_requests", correction: "attendance_corrections" } as const;
const NEXT = { recommend: "recommended", approve: "approved", reject: "rejected", cancel: "cancelled" } as const;

const dutySchema = z.object({
  id: z.string().uuid(),
  decision: z.enum(["approved", "rejected"]),
  mark: z.enum(["", "P", "HD", "PL", "LE", "A"]),
  minutes: z.coerce.number().int().min(1).max(720).optional(),
  remarks: z.string().trim().max(500).optional(),
});

/** The branch manager's decision (or a changed one) on a shift-change or official-duty request. The database checks who may. */
export async function decideDuty(_: ActionState, form: FormData): Promise<ActionState> {
  await getCurrentUser();
  const p = dutySchema.safeParse(Object.fromEntries(form.entries()));
  if (!p.success) return { error: "Something's missing. Check the form and try again." };
  const { id, decision, mark, minutes, remarks } = p.data;
  if (decision === "approved" && !mark) return { error: "Pick what to mark the day." };
  if (decision === "rejected" && !remarks) return { error: "Write remarks saying why it's rejected." };
  const timed = mark === "PL" || mark === "LE";
  if (timed && !minutes) return { error: "Enter how many minutes." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("duty_requests")
    .update({ status: decision, mark: mark || null, mark_minutes: timed ? minutes : null, remarks: remarks || null })
    .eq("id", id).select("employee_id").maybeSingle();
  if (error) return { error: friendly(error.message) };
  if (!data) return { error: "That request is no longer there." };
  refresh(data.employee_id);
  return { message: decision === "approved" ? "Approved. The day is updated." : "Rejected. The day is updated." };
}

/** Recommend (branch manager), approve (HR/Owner), reject, or cancel a request. The database checks who may. */
export async function decideRequest(_: ActionState, form: FormData): Promise<ActionState> {
  await getCurrentUser();
  if (form.get("table") === "duty") return moveDuty(form);
  const table = TABLES[String(form.get("table")) as keyof typeof TABLES];
  const status = NEXT[String(form.get("decision")) as keyof typeof NEXT];
  const id = String(form.get("id") ?? "");
  if (!table || !status || !id) return { error: "Something's missing. Reload and try again." };
  const supabase = await createClient();
  const { data, error } = await supabase.from(table)
    .update({ status, decision_note: String(form.get("note") ?? "").trim() || null })
    .eq("id", id).select("employee_id").maybeSingle();
  if (error) return { error: friendly(error.message) };
  if (!data) return { error: "That request is no longer there." };
  refresh(data.employee_id);
  return { message: { recommended: "Recommended. It now waits for HR.", approved: "Approved.", rejected: "Rejected.", cancelled: "Cancelled." }[status] };
}

/** Refer to the branch manager (HR) or cancel (the person who asked). */
async function moveDuty(form: FormData): Promise<ActionState> {
  const id = String(form.get("id") ?? "");
  const refer = form.get("decision") === "refer";
  if (!id || (!refer && form.get("decision") !== "cancel")) return { error: "Something's missing. Reload and try again." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("duty_requests")
    .update(refer ? { status: "referred", refer_note: String(form.get("note") ?? "").trim().slice(0, 500) || null } : { status: "cancelled" })
    .eq("id", id).select("employee_id").maybeSingle();
  if (error) return { error: friendly(error.message) };
  if (!data) return { error: "That request is no longer there." };
  refresh(data.employee_id);
  return { message: refer ? "Referred to the branch manager." : "Cancelled." };
}
