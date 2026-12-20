import { daysBetweenInclusive, toIST, weekday, type ISODate } from "./dates";
import { isPaidLeaveDay, type LeaveType } from "../leave/rules";
import { evaluateClassDay, evaluateDay, paidValue, strikeLedger, type ClassResult, type ClassSlot, type DayResult, type DayStatus, type ShiftTemplate } from "./engine";

/**
 * pending = today, and the day isn't over yet, so an absence or a missing Out punch isn't final.
 * extraDay = confirmed extra pay (1 or 0.5) for working on a weekly off or holiday.
 * corrected = HR set this day's status; leave = approved leave on this day.
 */
export type ComputedDay = DayResult & {
  punchTimes: number[];
  isToday: boolean;
  pending: boolean;
  classes?: ClassResult[];
  classPay?: number;
  extraDay: number;
  corrected?: boolean;
  leave?: LeaveType;
};

/** An approved HR status for a day (P, HD or A). */
export type DayOverride = { status: "P" | "HD" | "A"; reason: string };

/** A per-class instructor's class, with the weekdays it runs on (0 = Sunday). */
export type ScheduledClass = ClassSlot & { days: number[] };

export type ComputeInput = {
  from: ISODate;
  to: ISODate;
  today: ISODate;
  punches: (Date | string)[];
  shift: ShiftTemplate | null;
  weeklyOff?: number; // 0 = Sunday
  holidays?: Set<ISODate>;
  joinDate?: ISODate | null;
  exitDate?: ISODate | null;
  /** Per-class instructors: when given (even empty days), classes replace the shift. */
  classes?: ScheduledClass[] | null;
  /** Approved leave by date. Days before probationEnd become unpaid leave (UL). */
  leaves?: Map<ISODate, LeaveType>;
  probationEnd?: ISODate | null;
  /** Approved HR corrections by date. */
  overrides?: Map<ISODate, DayOverride>;
};

const OFF_CREDIT = { P: 1, HD: 0.5, A: 0 } as const;

/**
 * Applies, in order of precedence: HR correction, then approved leave, then the engine's result
 * (which already handles holidays and weekly offs). On a weekly off or holiday an HR correction
 * confirms the work (P = an extra day's pay, HD = half) instead of replacing the off day.
 */
export function adjustDay<T extends DayResult>(res: T, override?: DayOverride, leave?: { type: LeaveType; paid: boolean }): T & { extraDay: number; corrected?: boolean; leave?: LeaveType } {
  const off = res.status === "WO" || res.status === "PH";
  const noStrikes = { lateStrikes: [], earlyStrikes: [] };
  if (override) {
    if (off) {
      const extraDay = OFF_CREDIT[override.status];
      return {
        ...res,
        extraDay,
        workedOnOff: false,
        corrected: true,
        reason: extraDay
          ? `Worked on ${res.status === "PH" ? "a holiday" : "a weekly off"}, confirmed: +${extraDay === 1 ? "1 day's" : "half a day's"} pay. ${override.reason}`
          : `${res.status === "PH" ? "Holiday" : "Weekly off"}, no extra pay. ${override.reason}`,
      };
    }
    return { ...res, ...noStrikes, status: override.status, extraDay: 0, corrected: true, reason: `Set by HR: ${override.reason}` };
  }
  if (leave && !off) {
    return {
      ...res,
      ...noStrikes,
      status: leave.paid ? leave.type : "UL",
      extraDay: 0,
      leave: leave.type,
      reason: leave.paid ? `Approved ${leave.type === "SL" ? "sick" : "casual"} leave` : `Approved ${leave.type} during probation: unpaid`,
    };
  }
  return { ...res, extraDay: 0 };
}

/** Computes the status of every day in a range. Days before joining, after exit, or in the future are left out. */
export function computeDays(input: ComputeInput): ComputedDay[] {
  const byDate = new Map<ISODate, number[]>();
  for (const p of input.punches) {
    const { date, minute } = toIST(p);
    const list = byDate.get(date) ?? [];
    list.push(minute);
    byDate.set(date, list);
  }
  const out: ComputedDay[] = [];
  for (const date of daysBetweenInclusive(input.from, input.to)) {
    if (date > input.today) break;
    if (input.joinDate && date < input.joinDate) continue;
    if (input.exitDate && date > input.exitDate) continue;
    const punches = byDate.get(date) ?? [];
    const res: DayResult & { classes?: ClassResult[]; classPay?: number } = input.classes
      ? evaluateClassDay({ date, punches, classes: input.classes.filter((c) => c.days.includes(weekday(date))) })
      : evaluateDay({
        date,
        punches,
        shift: input.shift,
        isWeeklyOff: weekday(date) === (input.weeklyOff ?? 0),
        isHoliday: input.holidays?.has(date) ?? false,
      });
    const leaveType = input.leaves?.get(date);
    const adj = adjustDay(res, input.overrides?.get(date),
      leaveType ? { type: leaveType, paid: isPaidLeaveDay(date, input.probationEnd ?? null) } : undefined);
    const isToday = date === input.today;
    const pending = isToday && (adj.status === "A" || adj.status === "MP");
    if (pending) {
      // The day isn't over: an In punch without an Out yet is normal.
      adj.reason = punches.length ? "Today, still in progress" : "Today, no punch yet";
    }
    out.push({ ...adj, punchTimes: [...punches].sort((a, b) => a - b), isToday, pending });
  }
  return out;
}

export type CycleSummary = {
  counts: Record<DayStatus, number>;
  paidDays: number;
  lateStrikes: number;
  earlyStrikes: number;
  deductibleMinutes: number;
  /** Days worked on a weekly off or holiday that HR hasn't confirmed yet. */
  workedOnOff: number;
  /** Confirmed extra days' pay for working on weekly offs and holidays. */
  extraDays: number;
  classesScheduled: number;
  classesTaken: number;
  classPay: number;
};

export function summarise(days: ComputedDay[]): CycleSummary {
  const counts = { P: 0, PL: 0, LE: 0, HD: 0, A: 0, MP: 0, WO: 0, PH: 0, NS: 0, NC: 0, SL: 0, CL: 0, UL: 0 } as Record<DayStatus, number>;
  let classesScheduled = 0;
  let classesTaken = 0;
  let classPay = 0;
  let paidDays = 0;
  let workedOnOff = 0;
  let extraDays = 0;
  const finalDays = days.filter((d) => !d.pending);
  for (const d of finalDays) {
    counts[d.status] += 1;
    paidDays += paidValue(d.status);
    if (d.workedOnOff) workedOnOff += 1;
    extraDays += d.extraDay;
    if (d.classes) {
      classesScheduled += d.classes.length;
      classesTaken += d.classes.filter((c) => c.attended).length;
      classPay += d.classPay ?? 0;
    }
  }
  const ledger = strikeLedger(finalDays);
  return {
    counts,
    paidDays,
    lateStrikes: ledger.filter((l) => l.kind === "late").length,
    earlyStrikes: ledger.filter((l) => l.kind === "early").length,
    deductibleMinutes: ledger.reduce((s, l) => s + l.deductedMin, 0),
    workedOnOff,
    extraDays,
    classesScheduled,
    classesTaken,
    classPay,
  };
}
