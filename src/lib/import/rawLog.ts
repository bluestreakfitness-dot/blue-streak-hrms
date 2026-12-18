// Reader for a plain punch log: one row per punch, exported from eTimeTrack Lite
// ("Attendance Logs" / device log export) or typed by hand. Columns are found by header name:
//   employee code: EmployeeCode, Emp Code, UserId, Enroll No, Card No ...
//   time: LogDate / Punch Time / DateTime in one column, or separate Date and Time columns
//   device (optional): DeviceId, Device, Device Name
// Dates are read day-first (31/12/2026), as eSSL exports them in India. ISO dates also work.

import { toISODate, type ISODate } from "../attendance/dates";
import { cellText, parseTime, type Cell, type Grid, type ParsedPunch, type ParseResult } from "./types";

const CODE_RE = /^(emp(loyee)?\.?\s*(code|id|no\.?)|user\s*id|enrol+(ment)?\s*(no\.?|number|id)?|card\s*no\.?|badge|code)$/i;
const DATETIME_RE = /^(log\s*date|log\s*time|punch\s*(date\s*)?time|date\s*time|date\s*&\s*time|timestamp|logdatetime)$/i;
const DATE_RE = /^(date|punch\s*date|att(endance)?\s*date|log\s*date\s*only)$/i;
const TIME_RE = /^(time|punch\s*time|log\s*time\s*only|in\/?out\s*time)$/i;
const DEVICE_RE = /^(device\s*(id|name|no\.?)?|terminal|machine)$/i;

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function norm(c: Cell): string {
  return cellText(c).replace(/[_\s]+/g, " ").trim();
}

/** Reads a date (and time, if present) from a cell. Excel dates arrive as Date objects in UTC wall-clock. */
export function parseDateTime(c: Cell): { date: ISODate; time: { hh: number; mm: number; ss: number } | null } | null {
  if (c === null || c === "") return null;
  if (c instanceof Date) {
    const date = toISODate(c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate());
    const hasTime = c.getUTCHours() + c.getUTCMinutes() + c.getUTCSeconds() > 0;
    return { date, time: hasTime ? { hh: c.getUTCHours(), mm: c.getUTCMinutes(), ss: c.getUTCSeconds() } : null };
  }
  if (typeof c === "number") {
    // Excel serial date (days since 1899-12-30).
    if (c < 20000 || c > 80000) return null;
    const ms = Math.round((c - 25569) * 86400 * 1000);
    return parseDateTime(new Date(ms));
  }
  const s = String(c).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(.+))?$/);
  let date: ISODate | null = null;
  let rest: string | undefined;
  if (m) {
    date = toISODate(Number(m[1]), Number(m[2]), Number(m[3]));
    rest = m[4];
  } else if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\s+(.+))?$/))) {
    const y = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
    date = toISODate(y, Number(m[2]), Number(m[1]));
    rest = m[4];
  } else if ((m = s.match(/^(\d{1,2})[\s/-]([A-Za-z]{3})[a-z]*[\s/-](\d{2,4})(?:\s+(.+))?$/))) {
    const mon = MONTHS[m[2].toLowerCase()];
    if (!mon) return null;
    const y = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
    date = toISODate(y, mon, Number(m[1]));
    rest = m[4];
  }
  if (!date) return null;
  const time = rest ? parseTime(rest.replace(/(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/, "")) : null;
  return { date, time };
}

export function looksLikeRawLog(grid: Grid): boolean {
  return findHeader(grid) !== null;
}

function findHeader(grid: Grid) {
  for (let r = 0; r < Math.min(grid.length, 20); r++) {
    const heads = grid[r].map(norm);
    const code = heads.findIndex((h) => CODE_RE.test(h));
    if (code < 0) continue;
    const dt = heads.findIndex((h) => DATETIME_RE.test(h));
    const d = heads.findIndex((h) => DATE_RE.test(h));
    const t = heads.findIndex((h) => TIME_RE.test(h));
    const dev = heads.findIndex((h) => DEVICE_RE.test(h));
    if (dt >= 0 || (d >= 0 && t >= 0)) return { row: r, code, dt, d, t, dev };
  }
  return null;
}

export function parseRawLog(grid: Grid): ParseResult {
  const h = findHeader(grid);
  if (!h) {
    throw new Error(
      "Couldn't find the columns. The first rows need an employee code column (for example EmployeeCode or UserId) " +
        "and either a LogDate/Punch Time column or separate Date and Time columns.",
    );
  }
  const warnings: string[] = [];
  const punches: ParsedPunch[] = [];
  let rowsRead = 0;
  let bad = 0;
  for (const row of grid.slice(h.row + 1)) {
    const code = cellText(row[h.code] ?? null).replace(/\.0+$/, "");
    if (!code) continue;
    rowsRead++;
    let parsed = h.dt >= 0 ? parseDateTime(row[h.dt] ?? null) : null;
    if (h.dt < 0 || (parsed && !parsed.time && h.t >= 0)) {
      const d = parseDateTime(row[h.d >= 0 ? h.d : h.dt] ?? null);
      const t = h.t >= 0 ? parseTime(row[h.t] ?? null) : null;
      parsed = d && t ? { date: d.date, time: t } : null;
    }
    if (!parsed || !parsed.time) {
      bad++;
      if (bad <= 5) warnings.push(`Row ${rowsRead + h.row + 1}: couldn't read the punch time for ${code}.`);
      continue;
    }
    const deviceRef = h.dev >= 0 ? cellText(row[h.dev] ?? null) || undefined : undefined;
    punches.push({ enrolmentNo: code, date: parsed.date, ...parsed.time, deviceRef });
  }
  if (bad > 5) warnings.push(`${bad - 5} more rows had unreadable times.`);
  const dates = punches.map((p) => p.date).sort();
  const codes = [...new Set(punches.map((p) => p.enrolmentNo))];
  return {
    format: "raw_log",
    periodFrom: dates[0],
    periodTo: dates[dates.length - 1],
    employees: codes.map((c) => ({ enrolmentNo: c, name: "" })),
    punches,
    rowsRead,
    warnings,
  };
}
