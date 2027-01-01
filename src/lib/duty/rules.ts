// "Shift changed by the branch manager" and "official duty outside the branch" requests.
// Decided by Vishal (30 Dec 2026): the employee asks, HR refers it to the branch manager, and the
// manager decides and marks the day with remarks. Pure functions, unit tested.

import type { ISODate } from "../attendance/dates";
import type { DayOverride } from "../attendance/compute";
import { evaluateDay, type DayResult } from "../attendance/engine";

export type DutyKind = "shift_change" | "official_duty";
export type DutyMark = "P" | "HD" | "PL" | "LE" | "A";
export type DutyStatus = "pending" | "referred" | "approved" | "rejected" | "cancelled";

export type DutyRow = {
  id: string;
  employee_id: string;
  work_date: ISODate;
  kind: DutyKind;
  from_time: string | null;
  to_time: string | null;
  reason: string;
  status: DutyStatus;
  requested_by: string | null;
  referred_by: string | null;
  referred_at: string | null;
  refer_note: string | null;
  mark: DutyMark | null;
  mark_minutes: number | null;
  remarks: string | null;
  decided_by: string | null;
  decided_role: string | null;
  decided_at: string | null;
  decision_edits: number;
  created_at: string;
};

export const DUTY_KIND_LABEL: Record<DutyKind, string> = {
  shift_change: "Shift changed by branch manager",
  official_duty: "Official duty outside the branch",
};

export const DUTY_STATUS_LABEL: Record<DutyStatus, string> = {
  pending: "Waiting for HR",
  referred: "With branch manager",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

/** An HR Admin's own requests go straight to the Super Admin. */
export const dutyStatusLabel = (status: DutyStatus, hrAdmin: boolean) =>
  hrAdmin && (status === "pending" || status === "referred") ? "Waiting for Super Admin" : DUTY_STATUS_LABEL[status];

export const DUTY_TONE = { pending: "amber", referred: "blue", approved: "green", rejected: "red", cancelled: "slate" } as const;

export const DUTY_MARK_LABEL: Record<DutyMark, string> = {
  P: "Present",
  HD: "Half day",
  PL: "Late",
  LE: "Left early",
  A: "Absent",
};

export const isDutyKind = (k: unknown): k is DutyKind => k === "shift_change" || k === "official_duty";

export function dutyTimes(r: Pick<DutyRow, "from_time" | "to_time">): string {
  if (!r.from_time) return "";
  return r.to_time ? `${r.from_time.slice(0, 5)} to ${r.to_time.slice(0, 5)}` : `from ${r.from_time.slice(0, 5)}`;
}

/** "marked Late (20 min)", or "attendance as per punches" for a rejection that sets no mark. */
export function dutyMarkText(r: Pick<DutyRow, "mark" | "mark_minutes">): string {
  if (!r.mark) return "attendance as per punches";
  return `marked ${DUTY_MARK_LABEL[r.mark]}${r.mark_minutes ? ` (${r.mark_minutes} min)` : ""}`;
}

export function dutyDecider(r: Pick<DutyRow, "decided_role">): string {
  return r.decided_role === "owner" ? "the Owner" : r.decided_role === "hr_admin" ? "HR" : "branch manager";
}

/** The newest request of each day that has a decision, by date. An older decision for the same day no longer counts. */
export function latestDecisions(rows: DutyRow[]): Map<ISODate, DutyRow> {
  const out = new Map<ISODate, DutyRow>();
  for (const r of rows) {
    if ((r.status !== "approved" && r.status !== "rejected") || !r.decided_at) continue;
    const prev = out.get(r.work_date);
    if (!prev || Date.parse(r.created_at) > Date.parse(prev.created_at)) out.set(r.work_date, r);
  }
  return out;
}

/** The day status a decision sets, or null when the day stays as its punches say. */
export function dutyOverride(r: DutyRow): DayOverride | null {
  if (!r.mark) return null;
  return {
    status: r.mark,
    minutes: r.mark_minutes ?? undefined,
    by: "duty",
    reason: `${DUTY_MARK_LABEL[r.mark]}${r.mark_minutes ? ` by ${r.mark_minutes} min` : ""}, set by ${dutyDecider(r)}`,
  };
}

/** How a changed shift's timings compare with the punches, to help the manager pick a mark. */
export function checkAgainstPunches(r: Pick<DutyRow, "kind" | "work_date" | "from_time" | "to_time">, punches: number[]): DayResult | null {
  if (r.kind !== "shift_change" || !r.from_time || !r.to_time) return null;
  return evaluateDay({
    date: r.work_date,
    punches,
    shift: { kind: "straight", seg1_start: r.from_time.slice(0, 5), seg1_end: r.to_time.slice(0, 5) },
  });
}

/** What the decision form starts with. Empty = the manager has to pick. */
export function suggestedMark(r: Pick<DutyRow, "kind">, check: DayResult | null): { mark: DutyMark | ""; minutes: number | null } {
  if (r.kind === "official_duty") return { mark: "P", minutes: null };
  if (check?.status === "P" || check?.status === "HD") return { mark: check.status, minutes: null };
  if (check?.status === "PL") return { mark: "PL", minutes: check.lateStrikes.reduce((s, m) => s + m, 0) };
  if (check?.status === "LE") return { mark: "LE", minutes: check.earlyStrikes.reduce((s, m) => s + m, 0) };
  return { mark: "", minutes: null };
}
