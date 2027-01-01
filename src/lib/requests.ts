import "server-only";
import { createClient } from "./supabase/server";
import { leaveDates, type BookedDay, type LeaveType } from "./leave/rules";
import type { ISODate } from "./attendance/dates";

export type LeaveRequestRow = {
  id: string;
  employee_id: string;
  leave_type: LeaveType;
  from_date: string;
  to_date: string;
  reason: string | null;
  status: "pending" | "recommended" | "approved" | "rejected" | "cancelled";
  hr_note: string | null;
  recommend_note: string | null;
  recommended_by: string | null;
  recommended_at: string | null;
  decision_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  skipped_manager: boolean;
  created_at: string;
};

export type CorrectionRow = {
  id: string;
  employee_id: string;
  work_date: string;
  kind: "punch" | "status";
  punch_time: string | null;
  set_status: "P" | "HD" | "A" | null;
  reason: string;
  status: LeaveRequestRow["status"];
  recommend_note: string | null;
  recommended_by: string | null;
  recommended_at: string | null;
  decision_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  skipped_manager: boolean;
  created_at: string;
};

export const REQUEST_STATUS_LABEL: Record<LeaveRequestRow["status"], string> = {
  pending: "Waiting for manager",
  recommended: "Waiting for HR",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

/** An HR Admin's own requests wait for the Super Admin at every step. */
export const requestStatusLabel = (status: LeaveRequestRow["status"], hrAdmin: boolean) =>
  hrAdmin && (status === "pending" || status === "recommended") ? "Waiting for Super Admin" : REQUEST_STATUS_LABEL[status];

export const REQUEST_TONE = {
  pending: "amber",
  recommended: "blue",
  approved: "green",
  rejected: "red",
  cancelled: "slate",
} as const;

export type LeaveEmployee = { id: string; branch_id: string; weekly_off: number; probation_end_date: string | null };

/** The leave days an employee already has booked (approved, or still waiting), as single days. */
export async function bookedLeave(emp: LeaveEmployee, excludeId?: string): Promise<{ approved: BookedDay[]; waiting: BookedDay[] }> {
  const supabase = await createClient();
  const [{ data: reqs }, { data: hol }] = await Promise.all([
    supabase.from("leave_requests").select("id, leave_type, from_date, to_date, status")
      .eq("employee_id", emp.id).in("status", ["pending", "recommended", "approved"]),
    supabase.from("holidays").select("holiday_date").eq("branch_id", emp.branch_id),
  ]);
  const holidays = new Set((hol ?? []).map((h) => h.holiday_date as ISODate));
  const approved: BookedDay[] = [];
  const waiting: BookedDay[] = [];
  for (const r of reqs ?? []) {
    if (r.id === excludeId) continue;
    const days = leaveDates(r.from_date, r.to_date, emp.weekly_off, holidays).map((date) => ({ date, type: r.leave_type as LeaveType }));
    (r.status === "approved" ? approved : waiting).push(...days);
  }
  return { approved, waiting };
}
