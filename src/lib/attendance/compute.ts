import { daysBetweenInclusive, toIST, weekday, type ISODate } from "./dates";
import { evaluateDay, paidValue, strikeLedger, type DayResult, type DayStatus, type ShiftTemplate } from "./engine";

/** pending = today, and the day isn't over yet, so an absence or a missing Out punch isn't final. */
export type ComputedDay = DayResult & { punchTimes: number[]; isToday: boolean; pending: boolean };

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
};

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
    const res = evaluateDay({
      date,
      punches,
      shift: input.shift,
      isWeeklyOff: weekday(date) === (input.weeklyOff ?? 0),
      isHoliday: input.holidays?.has(date) ?? false,
    });
    const isToday = date === input.today;
    const pending = isToday && (res.status === "A" || res.status === "MP");
    if (pending) {
      // The day isn't over: an In punch without an Out yet is normal.
      res.reason = punches.length ? "Today, still in progress" : "Today, no punch yet";
    }
    out.push({ ...res, punchTimes: [...punches].sort((a, b) => a - b), isToday, pending });
  }
  return out;
}

export type CycleSummary = {
  counts: Record<DayStatus, number>;
  paidDays: number;
  lateStrikes: number;
  earlyStrikes: number;
  deductibleMinutes: number;
  workedOnOff: number;
};

export function summarise(days: ComputedDay[]): CycleSummary {
  const counts = { P: 0, PL: 0, LE: 0, HD: 0, A: 0, MP: 0, WO: 0, PH: 0, NS: 0 } as Record<DayStatus, number>;
  let paidDays = 0;
  let workedOnOff = 0;
  const finalDays = days.filter((d) => !d.pending);
  for (const d of finalDays) {
    counts[d.status] += 1;
    paidDays += paidValue(d.status);
    if (d.workedOnOff) workedOnOff += 1;
  }
  const ledger = strikeLedger(finalDays);
  return {
    counts,
    paidDays,
    lateStrikes: ledger.filter((l) => l.kind === "late").length,
    earlyStrikes: ledger.filter((l) => l.kind === "early").length,
    deductibleMinutes: ledger.reduce((s, l) => s + l.deductedMin, 0),
    workedOnOff,
  };
}
