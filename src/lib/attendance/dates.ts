// Date helpers. All attendance runs on Indian Standard Time (UTC+05:30, no DST).
// Calendar dates are plain "YYYY-MM-DD" strings so they never shift with the server's time zone.

export const IST_OFFSET_MIN = 330;

export type ISODate = string; // "2026-12-22"

export function toISODate(y: number, m: number, d: number): ISODate {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toISOString().slice(0, 10);
}

export function parseISODate(s: ISODate): { y: number; m: number; d: number } {
  const [y, m, d] = s.split("-").map(Number);
  return { y, m, d };
}

export function addDays(s: ISODate, n: number): ISODate {
  const { y, m, d } = parseISODate(s);
  return toISODate(y, m, d + n);
}

/** 0 = Sunday ... 6 = Saturday */
export function weekday(s: ISODate): number {
  const { y, m, d } = parseISODate(s);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function daysBetweenInclusive(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let cur = from; cur <= to; cur = addDays(cur, 1)) out.push(cur);
  return out;
}

/** The IST calendar date and minute-of-day (0..1439, seconds dropped) of an instant. */
export function toIST(instant: Date | string): { date: ISODate; minute: number } {
  const ms = new Date(instant).getTime() + IST_OFFSET_MIN * 60_000;
  const shifted = new Date(ms);
  return {
    date: shifted.toISOString().slice(0, 10),
    minute: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

/** Builds the UTC instant for an IST wall-clock date and time. */
export function fromIST(date: ISODate, hh: number, mm: number, ss = 0): Date {
  const { y, m, d } = parseISODate(date);
  return new Date(Date.UTC(y, m - 1, d, hh, mm, ss) - IST_OFFSET_MIN * 60_000);
}

export function todayIST(now = new Date()): ISODate {
  return toIST(now).date;
}

/** "06:05" or "06:05:00" -> 365 */
export function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

export function minutesToTime(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

export function monthName(m: number): string {
  return MONTHS[m - 1];
}

export function formatDate(s: ISODate): string {
  const { y, m, d } = parseISODate(s);
  return `${d} ${MONTHS[m - 1].slice(0, 3)} ${y}`;
}

/** Hours since an instant (Infinity when missing). Server-rendered "x hours ago" checks. */
export function hoursSince(iso: string | Date | null | undefined, now = new Date()): number {
  return iso ? (now.getTime() - new Date(iso).getTime()) / 3_600_000 : Infinity;
}
