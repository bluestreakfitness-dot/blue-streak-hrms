// Reader for eTimeTrack Lite's "Monthly Status Report (Detailed Work Duration (Four Punch))" export.
//
// Layout (one block per employee):
//   "Dec 23 2025  To  Jan 22 2026"             period
//   Company: ... Fit7_Saharanpur
//   Days | | 23 T | | 24 W | 25 Th ...          day-of-month per column
//   Department: ... Admin
//   Employee: ... "6012 : Ankit"
//   Status / InTime1 / OutTime1 / InTime2 / OutTime2 / Duration / Late By / Early By / OT / Shift
//
// eSSL's "Work Duration Report (Four Punch)" has the same blocks but no period line: the Days row
// only gives day-of-month and a weekday letter ("23 F", "24 St"). Then the period comes from the
// salary cycle HR picks on the import screen, checked against the weekday letters.
//
// Only the four punch rows are used. eSSL's own Status and Late By are ignored because every
// employee sits on one eSSL shift ("FS"), so those figures are wrong; our engine recomputes them.

import { cycleForDate, shiftCycle, type SalaryCycle } from "../attendance/cycle";
import { addDays, formatDate, parseISODate, todayIST, toISODate, weekday, type ISODate } from "../attendance/dates";
import { cellText, parseTime, type Grid, type ParsedEmployee, type ParsedPunch, type ParseResult } from "./types";

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const PUNCH_ROWS = new Set(["intime1", "outtime1", "intime2", "outtime2"]);
const PERIOD_RE = /([A-Za-z]{3})[a-z]*\s+(\d{1,2})\s+(\d{4})\s+To\s+([A-Za-z]{3})[a-z]*\s+(\d{1,2})\s+(\d{4})/i;

function label(row: Grid[number]): string {
  return cellText(row[0] ?? null).replace(/\s+/g, "").replace(/:$/, "").toLowerCase();
}

function firstValueAfter(row: Grid[number], from = 1): string {
  for (let i = from; i < row.length; i++) {
    const t = cellText(row[i] ?? null);
    if (t) return t;
  }
  return "";
}

export function looksLikeFourPunch(grid: Grid): boolean {
  return grid.slice(0, 60).some((r) => r.some((c) => /four\s*punch/i.test(cellText(c))))
    || (grid.some((r) => label(r) === "intime1") && grid.some((r) => label(r) === "days"));
}

// eSSL's weekday letters: S = Sunday, St = Saturday, T = Tuesday, Th = Thursday.
const WEEKDAYS: Record<string, number> = { s: 0, su: 0, sun: 0, m: 1, mon: 1, t: 2, tu: 2, tue: 2, w: 3, wed: 3, th: 4, thu: 4, f: 5, fri: 5, st: 6, sa: 6, sat: 6 };

// How many recent cycles to suggest for a date-less report.
const RECENT_CYCLES = 12;

type DayCol = { col: number; dom: number; wd?: number };

function readDaysRow(row: Grid[number]): DayCol[] {
  const out: DayCol[] = [];
  for (let i = 1; i < row.length; i++) {
    const m = cellText(row[i] ?? null).match(/^(\d{1,2})\b\s*([A-Za-z]*)/);
    if (!m) continue;
    const wd = WEEKDAYS[m[2].toLowerCase()];
    out.push({ col: i, dom: Number(m[1]), wd });
  }
  return out;
}

/** Give each column a date, walking forward from `from`. Null if the days don't fit. */
function placeDays(days: DayCol[], from: ISODate, to: ISODate | undefined, checkWeekdays: boolean) {
  const colDate = new Map<number, ISODate>();
  const skipped: number[] = [];
  let cursor = from;
  let mismatches = 0;
  for (const { col, dom, wd } of days) {
    let guard = 0;
    while (parseISODate(cursor).d !== dom && guard < 40) {
      cursor = addDays(cursor, 1);
      guard++;
    }
    if (guard >= 40) return null;
    if (to && cursor > to) {
      skipped.push(dom);
      continue;
    }
    if (checkWeekdays && wd !== undefined && weekday(cursor) !== wd) mismatches++;
    colDate.set(col, cursor);
    cursor = addDays(cursor, 1);
  }
  return { colDate, skipped, mismatches };
}

function cycleRange(c: SalaryCycle) {
  return `${formatDate(c.start)} to ${formatDate(c.end)}`;
}

export type FourPunchOptions = {
  /** Salary cycle HR picked on the import screen, used when the file has no period line. */
  cycle?: SalaryCycle;
  today?: ISODate;
};

export function parseFourPunch(grid: Grid, opts: FourPunchOptions = {}): ParseResult {
  const warnings: string[] = [];
  let periodFrom: ISODate | undefined;
  let periodTo: ISODate | undefined;
  let company: string | undefined;

  for (const row of grid.slice(0, 30)) {
    for (const c of row) {
      const m = cellText(c).match(PERIOD_RE);
      if (m && !periodFrom) {
        periodFrom = toISODate(Number(m[3]), MONTHS[m[1].toLowerCase()], Number(m[2]));
        periodTo = toISODate(Number(m[6]), MONTHS[m[4].toLowerCase()], Number(m[5]));
      }
    }
    if (label(row) === "company" && !company) {
      company = firstValueAfter(row).split(/\s{2,}/)[0];
    }
  }
  const daysRow = grid.find((r) => label(r) === "days");
  if (!daysRow) throw new Error("Couldn't find the \"Days\" row in this file.");
  const days = readDaysRow(daysRow);
  if (days.length === 0) throw new Error("The \"Days\" row has no day numbers in it.");
  const hasWeekdays = days.some((d) => d.wd !== undefined);

  let placed: ReturnType<typeof placeDays>;
  if (periodFrom && periodTo) {
    if (opts.cycle && (opts.cycle.start !== periodFrom || opts.cycle.end !== periodTo)) {
      warnings.push(`The file says ${formatDate(periodFrom)} to ${formatDate(periodTo)}, so the cycle you picked was not used.`);
    }
    placed = placeDays(days, periodFrom, periodTo, false);
  } else if (opts.cycle) {
    placed = placeDays(days, opts.cycle.start, opts.cycle.end, true);
    if (!placed || placed.colDate.size === 0) {
      throw new Error(`The days in this file don't fit the ${opts.cycle.name} cycle (${cycleRange(opts.cycle)}).`);
    }
    if (placed.mismatches > 0) {
      throw new Error(`The weekdays in this file don't match the ${opts.cycle.name} cycle (${cycleRange(opts.cycle)}). Check which cycle the report is for.`);
    }
    periodFrom = opts.cycle.start;
    periodTo = opts.cycle.end;
  } else {
    // No dates and no cycle picked. Never guess: weekday patterns repeat within a year, and a wrong
    // guess would file punches on the wrong dates. Name the recent cycles that fit to help HR pick.
    const latest = cycleForDate(opts.today ?? todayIST());
    const fits = hasWeekdays
      ? Array.from({ length: RECENT_CYCLES }, (_, n) => shiftCycle(latest, -n)).filter((c) => {
        const p = placeDays(days, c.start, c.end, true);
        return p && p.colDate.size > 0 && p.skipped.length === 0 && p.mismatches === 0;
      })
      : [];
    const hint = fits.length ? ` Its weekdays fit ${fits.map((c) => `${c.name} (${cycleRange(c)})`).join(" or ")}.` : "";
    throw new Error(`This report has no dates in it, only days of the month. Pick its salary cycle and import again.${hint}`);
  }
  if (!placed) throw new Error("Couldn't line up the \"Days\" row with real dates.");
  for (const dom of placed.skipped) warnings.push(`Day ${dom} falls outside the report period and was skipped.`);
  const colDate = placed.colDate;

  const employees: ParsedEmployee[] = [];
  const punches: ParsedPunch[] = [];
  let department: string | undefined;
  let current: ParsedEmployee | null = null;
  let rowsRead = 0;

  for (const row of grid) {
    const l = label(row);
    if (l === "department") {
      department = firstValueAfter(row);
    } else if (l === "employee") {
      const raw = firstValueAfter(row);
      const m = raw.match(/^\s*([^:]+?)\s*:\s*(.*)$/);
      if (!m) {
        warnings.push(`Couldn't read the employee line "${raw}".`);
        current = null;
        continue;
      }
      current = { enrolmentNo: m[1].trim(), name: m[2].trim(), department };
      employees.push(current);
    } else if (PUNCH_ROWS.has(l) && current) {
      rowsRead++;
      for (const [col, date] of colDate) {
        const t = parseTime(row[col] ?? null);
        if (t) punches.push({ enrolmentNo: current.enrolmentNo, date, ...t });
      }
    }
  }
  if (employees.length === 0) throw new Error("No \"Employee:\" blocks were found in this file.");

  return { format: "four_punch", company, periodFrom, periodTo, employees, punches, rowsRead, warnings };
}
