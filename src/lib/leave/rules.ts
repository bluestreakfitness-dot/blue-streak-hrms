// Leave rules (decided by Vishal, Dec 2026). Pure functions, unit tested.
// - 12 SL and 12 CL per calendar year (1 Jan to 31 Dec); unused leave lapses.
// - At most 2 SL and 2 CL in a calendar month (1st to last day, not the salary cycle).
// - Leave during probation is unpaid (UL). Joiners get the full 12 + 12 in the year probation ends.
// - Weekly offs and branch holidays inside a request don't count as leave days.
// - CL has to be asked for ahead of time; SL can be asked for on the day or after, within the open cycle.
// HR can let a request past the monthly cap, the notice or the open-cycle limit with a note,
// but never past the yearly balance.

import { addDays, daysBetweenInclusive, monthName, parseISODate, weekday, type ISODate } from "../attendance/dates";

export type LeaveType = "SL" | "CL";
export const LEAVE_TYPES: LeaveType[] = ["SL", "CL"];
export const LEAVE_NAMES: Record<LeaveType, string> = { SL: "Sick leave", CL: "Casual leave" };
export const LEAVE_PER_YEAR = 12;
export const LEAVE_PER_MONTH = 2;
/** CL must start at least this many working days after the day it is asked for. */
export const CL_NOTICE_WORKING_DAYS = 2;

/** A leave day already booked (approved, or still waiting for approval). */
export type BookedDay = { date: ISODate; type: LeaveType };

export type LeaveProblem = { code: "empty" | "balance" | "cap" | "notice" | "past"; message: string };

/** The days a request actually uses: every date in the range except weekly offs and holidays. */
export function leaveDates(from: ISODate, to: ISODate, weeklyOff = 0, holidays: Set<ISODate> = new Set()): ISODate[] {
  if (to < from) return [];
  return daysBetweenInclusive(from, to).filter((d) => weekday(d) !== weeklyOff && !holidays.has(d));
}

/** Working days after `today` up to and including `date` (0 when `date` is today or earlier). */
export function workingDaysAhead(today: ISODate, date: ISODate, weeklyOff = 0, holidays: Set<ISODate> = new Set()): number {
  if (date <= today) return 0;
  return leaveDates(addDays(today, 1), date, weeklyOff, holidays).length;
}

/** Paid leave in the year the date falls in: 12 once probation has ended by 31 Dec of that year. */
export function entitlement(year: number, probationEnd: ISODate | null): number {
  return !probationEnd || probationEnd <= `${year}-12-31` ? LEAVE_PER_YEAR : 0;
}

/** A day before the probation end date is unpaid leave. */
export function isPaidLeaveDay(date: ISODate, probationEnd: ISODate | null): boolean {
  return !probationEnd || date >= probationEnd;
}

const ym = (d: ISODate) => d.slice(0, 7);

export type LeaveCheck = { paid: ISODate[]; unpaid: ISODate[]; problems: LeaveProblem[] };

export function checkLeave(input: {
  type: LeaveType;
  dates: ISODate[];
  booked: BookedDay[];
  probationEnd: ISODate | null;
  today: ISODate;
  /** Earliest date leave can still be asked for (start of the open salary cycle). */
  earliest: ISODate;
  weeklyOff?: number;
  holidays?: Set<ISODate>;
}): LeaveCheck {
  const { type, dates, booked, probationEnd, today, earliest } = input;
  const problems: LeaveProblem[] = [];
  if (dates.length === 0) {
    return { paid: [], unpaid: [], problems: [{ code: "empty", message: "Those dates are all weekly offs or holidays, so no leave is needed." }] };
  }
  const bookedDates = new Set(booked.map((b) => b.date));
  const clash = dates.find((d) => bookedDates.has(d));
  if (clash) problems.push({ code: "empty", message: `You already have leave on ${clash}.` });

  const paid = dates.filter((d) => isPaidLeaveDay(d, probationEnd));
  const unpaid = dates.filter((d) => !isPaidLeaveDay(d, probationEnd));
  const sameType = booked.filter((b) => b.type === type && isPaidLeaveDay(b.date, probationEnd));

  // Yearly balance, per calendar year (a request over 31 Dec uses both years).
  for (const year of [...new Set(paid.map((d) => parseISODate(d).y))]) {
    const want = paid.filter((d) => parseISODate(d).y === year).length;
    const used = sameType.filter((b) => parseISODate(b.date).y === year).length;
    const left = Math.max(0, entitlement(year, probationEnd) - used);
    if (want > left) {
      problems.push({ code: "balance", message: `Only ${left} ${type} left for ${year}, and this needs ${want}.` });
    }
  }
  // Monthly cap.
  for (const month of [...new Set(paid.map(ym))]) {
    const want = paid.filter((d) => ym(d) === month).length;
    const used = sameType.filter((b) => ym(b.date) === month).length;
    if (want + used > LEAVE_PER_MONTH) {
      const { y, m } = parseISODate(`${month}-01`);
      problems.push({
        code: "cap",
        message: `At most ${LEAVE_PER_MONTH} ${type} a month: ${monthName(m)} ${y} already has ${used}, and this adds ${want}.`,
      });
    }
  }
  const first = dates[0];
  if (first < earliest) {
    problems.push({ code: "past", message: `Leave can only be asked for from ${earliest} (the open salary cycle) onwards.` });
  }
  if (type === "CL" && workingDaysAhead(today, first, input.weeklyOff, input.holidays) < CL_NOTICE_WORKING_DAYS) {
    problems.push({ code: "notice", message: `CL needs at least ${CL_NOTICE_WORKING_DAYS} working days' notice. For sudden illness, use SL.` });
  }
  return { paid, unpaid, problems };
}

/** Problems HR may allow with a note. The yearly balance and clashes can't be overridden. */
export const overridable = (p: LeaveProblem) => p.code === "cap" || p.code === "notice" || p.code === "past";

export type LeaveBalance = {
  type: LeaveType;
  entitled: number;
  usedYear: number;
  usedMonth: number;
  waiting: number;
  left: number;
};

/** Balance for the year and month of `asOf`. `approved` and `waiting` are leave days already booked. */
export function leaveBalances(asOf: ISODate, probationEnd: ISODate | null, approved: BookedDay[], waiting: BookedDay[]): LeaveBalance[] {
  const { y } = parseISODate(asOf);
  const inYear = (b: BookedDay) => parseISODate(b.date).y === y && isPaidLeaveDay(b.date, probationEnd);
  return LEAVE_TYPES.map((type) => {
    const used = approved.filter((b) => b.type === type && inYear(b));
    const wait = waiting.filter((b) => b.type === type && inYear(b));
    const entitled = entitlement(y, probationEnd);
    return {
      type,
      entitled,
      usedYear: used.length,
      usedMonth: used.filter((b) => ym(b.date) === ym(asOf)).length,
      waiting: wait.length,
      left: Math.max(0, entitled - used.length - wait.length),
    };
  });
}
