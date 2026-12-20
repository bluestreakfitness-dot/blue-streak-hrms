// Payroll for one employee and one salary cycle. Pure functions, unit tested.
//
// Rules (decided by Vishal, Dec 2026):
// - Per-day salary = monthly take-home / working days (days in the 23rd-22nd cycle minus weekly offs).
//   Working days stay the full cycle's count for joiners and leavers; days outside employment are unpaid.
// - Pay = per-day x paid days (P, PL, LE, PH, SL, CL = 1; HD = 0.5; A, UL, MP, WO = 0).
// - A salary revised mid-cycle: each day is paid at the rate in force that day.
// - Confirmed work on a weekly off or holiday: an extra day's pay (half for HD).
// - Strikes: 2 free late and 2 free early per cycle; from the 3rd, minutes are deducted at
//   per-day salary / shift minutes (see strikeLedger in the attendance engine).
// - Bonus (if set on the salary) is paid monthly, reduced for unpaid days like the rest of salary.
// - Per-class instructors: classes taken x each class's rate; strike minutes at the class's rate per minute.
// - Additions and deductions (advance, fine, incentive, arrears...) are line items with a note.
// - Unresolved missing punches hold the employee's payroll until fixed.

import { workingDays, type SalaryCycle } from "../attendance/cycle";
import { timeToMinutes, type ISODate } from "../attendance/dates";
import { paidValue, strikeLedger } from "../attendance/engine";
import type { ComputedDay, ScheduledClass } from "../attendance/compute";

export type SalaryVersion = { effective_from: ISODate; monthly_total: number | null; bonus?: number | null };
export type Adjustment = { id?: string; kind: "addition" | "deduction"; label: string; amount: number; note?: string | null };
export type PayLine = { label: string; amount: number; detail?: string };

export type PayrollResult = {
  workingDays: number;
  paidDays: number;
  extraDays: number;
  perDay: number; // at the end of the cycle (or last day employed)
  counts: { present: number; halfDays: number; absent: number; sl: number; cl: number; ul: number; holidays: number; missing: number };
  strikes: { late: number; early: number; deductedMinutes: number };
  classes?: { scheduled: number; taken: number };
  earnings: PayLine[];
  deductions: PayLine[];
  gross: number;
  totalDeductions: number;
  net: number; // rounded to the rupee
  /** Reasons this person's pay can't be finalised yet. */
  held: string[];
  /** Things to check that don't stop payroll. */
  warnings: string[];
};

export const r2 = (n: number) => Math.round(n * 100) / 100;
export const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** The approved salary in force on a date (latest effective_from on or before it). */
export function salaryOn(date: ISODate, versions: SalaryVersion[]): SalaryVersion | null {
  let best: SalaryVersion | null = null;
  for (const v of versions) {
    if (v.effective_from <= date && (!best || v.effective_from > best.effective_from)) best = v;
  }
  return best;
}

export function computePayroll(input: {
  cycle: SalaryCycle;
  days: ComputedDay[];
  weeklyOff?: number;
  salaries: SalaryVersion[];
  /** Minutes of the person's shift, for the strike rate. */
  shiftMinutes?: number | null;
  /** Per-class instructors: their classes (rates included). */
  classes?: ScheduledClass[] | null;
  adjustments?: Adjustment[];
}): PayrollResult {
  const { cycle, days } = input;
  const wd = workingDays(cycle, input.weeklyOff ?? 0);
  const perClass = Boolean(input.classes?.length);
  const final = days.filter((d) => !d.pending);
  const held: string[] = [];
  const warnings: string[] = [];

  const rate = (date: ISODate) => {
    const v = salaryOn(date, input.salaries);
    return v?.monthly_total ? Number(v.monthly_total) / wd : 0;
  };
  const bonusRate = (date: ISODate) => {
    const v = salaryOn(date, input.salaries);
    return v?.bonus ? Number(v.bonus) / wd : 0;
  };

  const count = (...s: string[]) => final.filter((d) => s.includes(d.status)).length;
  const counts = {
    present: count("P", "PL", "LE"),
    halfDays: count("HD"),
    absent: count("A"),
    sl: count("SL"),
    cl: count("CL"),
    ul: count("UL"),
    holidays: count("PH"),
    missing: count("MP"),
  };
  const paidDays = final.reduce((s, d) => s + paidValue(d.status), 0);
  const extraDays = final.reduce((s, d) => s + d.extraDay, 0);

  const earnings: PayLine[] = [];
  const deductions: PayLine[] = [];
  const ledger = strikeLedger(final);
  const deductedMinutes = ledger.reduce((s, l) => s + l.deductedMin, 0);
  let classes: PayrollResult["classes"];

  if (perClass) {
    const scheduled = final.reduce((s, d) => s + (d.classes?.length ?? 0), 0);
    const taken = final.reduce((s, d) => s + (d.classes?.filter((c) => c.attended).length ?? 0), 0);
    classes = { scheduled, taken };
    const pay = final.reduce((s, d) => s + (d.classPay ?? 0), 0);
    earnings.push({ label: "Class pay", amount: r2(pay), detail: `${taken} of ${scheduled} classes taken` });
    // Strike minutes at the rate per minute of that day's classes.
    let cut = 0;
    for (const l of ledger.filter((x) => x.deductedMin > 0)) {
      const day = final.find((d) => d.date === l.date);
      const slots = day?.classes?.map((c) => c.slot) ?? [];
      const mins = slots.reduce((s, c) => s + (timeToMinutes(c.end) - timeToMinutes(c.start)), 0);
      const money = slots.reduce((s, c) => s + Number(c.rate), 0);
      if (mins > 0) cut += (l.deductedMin * money) / mins;
    }
    if (cut > 0) deductions.push({ label: "Late / early strikes", amount: r2(cut), detail: `${deductedMinutes} min after the 2 free strikes` });
  } else {
    if (!input.salaries.some((v) => v.monthly_total)) held.push("No approved salary");
    const base = final.reduce((s, d) => s + paidValue(d.status) * rate(d.date), 0);
    const distinctRates = new Set(final.filter((d) => paidValue(d.status) > 0).map((d) => r2(rate(d.date))));
    earnings.push({
      label: "Salary",
      amount: r2(base),
      detail: distinctRates.size > 1
        ? `${paidDays} paid days (salary revised in the cycle)`
        : `${paidDays} paid days × ${inr(r2(rate(final[final.length - 1]?.date ?? cycle.end)))}`,
    });
    const extra = final.reduce((s, d) => s + d.extraDay * rate(d.date), 0);
    if (extra > 0) earnings.push({ label: "Sunday / holiday working", amount: r2(extra), detail: `${extraDays} extra day${extraDays === 1 ? "" : "s"}` });
    const bonus = final.reduce((s, d) => s + paidValue(d.status) * bonusRate(d.date), 0);
    if (bonus > 0) earnings.push({ label: "Bonus", amount: r2(bonus), detail: `for ${paidDays} paid days` });
    const shiftMin = input.shiftMinutes ?? 0;
    if (deductedMinutes > 0) {
      if (!shiftMin) warnings.push("Strike minutes can't be priced without a shift");
      else {
        const cut = ledger.reduce((s, l) => s + (l.deductedMin * rate(l.date)) / shiftMin, 0);
        deductions.push({ label: "Late / early strikes", amount: r2(cut), detail: `${deductedMinutes} min after the 2 free strikes` });
      }
    }
    const ns = count("NS");
    if (ns) held.push(`No shift on ${ns} day${ns === 1 ? "" : "s"}`);
  }

  for (const a of input.adjustments ?? []) {
    (a.kind === "addition" ? earnings : deductions).push({ label: a.label, amount: r2(Number(a.amount)), detail: a.note ?? undefined });
  }
  if (counts.missing) held.push(`${counts.missing} missing punch${counts.missing === 1 ? "" : "es"} to fix`);
  const unconfirmed = final.filter((d) => d.workedOnOff).length;
  if (unconfirmed) warnings.push(`${unconfirmed} Sunday/holiday day${unconfirmed === 1 ? "" : "s"} worked but not confirmed (no extra pay yet)`);

  const gross = r2(earnings.reduce((s, l) => s + l.amount, 0));
  const totalDeductions = r2(deductions.reduce((s, l) => s + l.amount, 0));
  const lastDay = final.length ? final[final.length - 1].date : cycle.end;
  return {
    workingDays: wd,
    paidDays,
    extraDays,
    perDay: r2(rate(lastDay)),
    counts,
    strikes: { late: ledger.filter((l) => l.kind === "late").length, early: ledger.filter((l) => l.kind === "early").length, deductedMinutes },
    classes,
    earnings,
    deductions,
    gross,
    totalDeductions,
    net: Math.max(0, Math.round(gross - totalDeductions)),
    held,
    warnings,
  };
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
  "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function below100(n: number) {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}
function below1000(n: number) {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", rest ? below100(rest) : ""].filter(Boolean).join(" ");
}

/** Rupees in words, Indian style: 1,23,456 = "One Lakh Twenty Three Thousand Four Hundred Fifty Six Rupees Only". */
export function rupeesInWords(amount: number): string {
  let n = Math.round(amount);
  if (n === 0) return "Zero Rupees Only";
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7); n %= 1e7;
  const lakh = Math.floor(n / 1e5); n %= 1e5;
  const thousand = Math.floor(n / 1e3); n %= 1e3;
  if (crore) parts.push(`${below1000(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (n) parts.push(below1000(n));
  return `${parts.join(" ")} Rupees Only`;
}
