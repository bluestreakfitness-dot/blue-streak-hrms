import {
  addDays,
  daysBetweenInclusive,
  monthName,
  parseISODate,
  toISODate,
  weekday,
  type ISODate,
} from "./dates";

// Salary cycle: 23rd of the previous month to the 22nd, named after the month it ends in,
// paid on the 1st of the following month. "December 2026 Salary" = 23 Nov to 22 Dec 2026.

export const CYCLE_END_DAY = 22;

export type SalaryCycle = {
  /** Year and month the cycle is named after (the month it ends in). */
  year: number;
  month: number;
  name: string; // "December 2026"
  start: ISODate;
  end: ISODate;
  payDate: ISODate;
};

export function cycleByName(year: number, month: number): SalaryCycle {
  const end = toISODate(year, month, CYCLE_END_DAY);
  const start = toISODate(year, month - 1, CYCLE_END_DAY + 1);
  const payDate = toISODate(year, month + 1, 1);
  return { year, month, name: `${monthName(month)} ${year}`, start, end, payDate };
}

export function cycleForDate(date: ISODate): SalaryCycle {
  const { y, m, d } = parseISODate(date);
  if (d <= CYCLE_END_DAY) return cycleByName(y, m);
  return m === 12 ? cycleByName(y + 1, 1) : cycleByName(y, m + 1);
}

export function shiftCycle(c: SalaryCycle, n: number): SalaryCycle {
  const idx = c.year * 12 + (c.month - 1) + n;
  return cycleByName(Math.floor(idx / 12), (idx % 12) + 1);
}

export function cycleDays(c: SalaryCycle): ISODate[] {
  return daysBetweenInclusive(c.start, c.end);
}

/** Working days = days in the cycle minus weekly offs (Sundays by default). */
export function workingDays(c: SalaryCycle, weeklyOff = 0): number {
  return cycleDays(c).filter((d) => weekday(d) !== weeklyOff).length;
}

export function cycleLabel(c: SalaryCycle): string {
  const fmt = (s: ISODate) => {
    const { y, m, d } = parseISODate(s);
    return `${d} ${monthName(m).slice(0, 3)} ${y}`;
  };
  return `${c.name} Salary · ${fmt(c.start)} to ${fmt(c.end)}`;
}

export { addDays };
