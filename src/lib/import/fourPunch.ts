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
// Only the four punch rows are used. eSSL's own Status and Late By are ignored because every
// employee sits on one eSSL shift ("FS"), so those figures are wrong; our engine recomputes them.

import { addDays, parseISODate, toISODate, type ISODate } from "../attendance/dates";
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

export function parseFourPunch(grid: Grid): ParseResult {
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
  if (!periodFrom || !periodTo) {
    throw new Error("Couldn't find the report period (for example \"Dec 23 2025 To Jan 22 2026\") in this file.");
  }

  // Map columns to dates using the "Days" row, walking forward from the period start.
  const daysRow = grid.find((r) => label(r) === "days");
  if (!daysRow) throw new Error("Couldn't find the \"Days\" row in this file.");
  const colDate = new Map<number, ISODate>();
  let cursor = periodFrom;
  for (let i = 1; i < daysRow.length; i++) {
    const m = cellText(daysRow[i] ?? null).match(/^(\d{1,2})\b/);
    if (!m) continue;
    const dom = Number(m[1]);
    let guard = 0;
    while (parseISODate(cursor).d !== dom && guard < 40) {
      cursor = addDays(cursor, 1);
      guard++;
    }
    if (cursor > periodTo) {
      warnings.push(`Day ${dom} falls outside the report period and was skipped.`);
      continue;
    }
    colDate.set(i, cursor);
    cursor = addDays(cursor, 1);
  }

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
