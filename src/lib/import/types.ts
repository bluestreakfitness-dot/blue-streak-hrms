import type { ISODate } from "../attendance/dates";

export type Cell = string | number | boolean | Date | null;
export type Grid = Cell[][];

export type ParsedPunch = {
  enrolmentNo: string;
  date: ISODate;
  hh: number;
  mm: number;
  ss: number;
  deviceRef?: string;
};

export type ParsedEmployee = { enrolmentNo: string; name: string; department?: string };

export type ParseResult = {
  format: "four_punch" | "raw_log";
  company?: string;
  periodFrom?: ISODate;
  periodTo?: ISODate;
  employees: ParsedEmployee[];
  punches: ParsedPunch[];
  rowsRead: number;
  warnings: string[];
};

/**
 * eSSL shows the same person as "0004" in reports and "4" on some devices.
 * Numeric IDs are stored without leading zeros so both match.
 */
export function normEnrolment(v: string): string {
  const t = v.trim();
  return /^\d+$/.test(t) ? String(Number(t)) : t;
}

export function cellText(c: Cell): string {
  if (c === null || c === undefined) return "";
  if (c instanceof Date) return c.toISOString();
  return String(c).trim();
}

/** Parses "06:02", "6:02", "06:02:33", an Excel day fraction (0.25) or a Date into h/m/s. */
export function parseTime(c: Cell): { hh: number; mm: number; ss: number } | null {
  if (c === null || c === "") return null;
  if (c instanceof Date) return { hh: c.getUTCHours(), mm: c.getUTCMinutes(), ss: c.getUTCSeconds() };
  if (typeof c === "number") {
    if (c < 0 || c >= 1) return null;
    const secs = Math.round(c * 86400);
    return { hh: Math.floor(secs / 3600), mm: Math.floor((secs % 3600) / 60), ss: secs % 60 };
  }
  const m = String(c).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = m[3] ? Number(m[3]) : 0;
  if (m[4]) {
    const pm = m[4].toLowerCase() === "pm";
    if (hh === 12) hh = pm ? 12 : 0;
    else if (pm) hh += 12;
  }
  if (hh > 23 || mm > 59 || ss > 59) return null;
  return { hh, mm, ss };
}
