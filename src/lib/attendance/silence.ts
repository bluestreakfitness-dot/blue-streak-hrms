// Spots a branch whose machine has stopped sending punches.
//
// Only opening hours count, and Sundays and the branch's holidays are skipped. A long gap can be normal
// (midday between shifts, or a small team), so each limit is the larger of a fixed minimum and what is
// usual for that branch over the past weeks. When every branch goes quiet together the problem is the
// attendance PC, and that shows much sooner because one of the branches is nearly always punching.

import { addDays, daysBetweenInclusive, timeToMinutes, toIST, weekday, type ISODate } from "./dates";

const DEFAULT_OPEN = 6 * 60;
const DEFAULT_CLOSE = 22 * 60;
/** Shortest silence, in opening minutes, that can raise a warning. */
export const BRANCH_MIN_SILENCE = 4 * 60;
export const ALL_MIN_SILENCE = 3 * 60;
/** Used instead until a branch has enough days of punches to learn from. */
const NEW_BRANCH_SILENCE = 8 * 60;
const MIN_HISTORY_DAYS = 7;
export const HISTORY_DAYS = 28;
/** Fewer branches than this can all be quiet by chance, so they are only checked one by one. */
const MIN_BRANCHES_FOR_ALL = 3;

export type OpeningHours = { open: number; close: number; holidays: ReadonlySet<ISODate> };

export type WatchedBranch = {
  id: string;
  name: string;
  hours: OpeningHours;
  /** Latest punch sent by the Sync Agent. */
  lastPunchAt: string;
};

export type SilenceAlert = {
  kind: "all" | "branch";
  branches: { id: string; name: string }[];
  lastPunchAt: string;
  silentMinutes: number;
};

/** Opening hours from the branch's settings, or 06:00 to 22:00 when they aren't filled in. */
export function openingHours(opensAt: string | null, closesAt: string | null, holidays: Iterable<ISODate> = []): OpeningHours {
  const open = opensAt ? timeToMinutes(opensAt) : DEFAULT_OPEN;
  const close = closesAt ? timeToMinutes(closesAt) : DEFAULT_CLOSE;
  const usable = close > open;
  return { open: usable ? open : DEFAULT_OPEN, close: usable ? close : DEFAULT_CLOSE, holidays: new Set(holidays) };
}

const isOpenDay = (d: ISODate, h: OpeningHours) => weekday(d) !== 0 && !h.holidays.has(d);

/** Minutes of opening time between two instants. */
export function openMinutesBetween(from: string | Date, to: string | Date, h: OpeningHours): number {
  const a = toIST(from);
  const b = toIST(to);
  let total = 0;
  for (const d of daysBetweenInclusive(a.date, b.date)) {
    if (!isOpenDay(d, h)) continue;
    const start = d === a.date ? Math.max(h.open, a.minute) : h.open;
    const end = d === b.date ? Math.min(h.close, b.minute) : h.close;
    total += Math.max(0, end - start);
  }
  return total;
}

/** How long a silence must last before it is unusual, given the punches of the past weeks. */
export function silenceLimit(history: string[], h: OpeningHours, minimum: number): number {
  const byDay = new Map<ISODate, number[]>();
  for (const p of history) {
    const { date, minute } = toIST(p);
    if (isOpenDay(date, h)) byDay.set(date, [...(byDay.get(date) ?? []), Math.min(h.close, Math.max(h.open, minute))]);
  }
  if (byDay.size < MIN_HISTORY_DAYS) return Math.max(minimum, NEW_BRANCH_SILENCE);
  const longest = [...byDay.values()].map((times) => {
    const points = [h.open, ...times.sort((x, y) => x - y), h.close];
    return Math.max(...points.slice(1).map((t, i) => t - points[i]));
  }).sort((x, y) => x - y);
  // The 90th percentile, so a past breakdown or two doesn't stretch the limit.
  const usual = longest[Math.ceil(longest.length * 0.9) - 1];
  // Never wait longer than one full day of opening time.
  return Math.min(h.close - h.open, Math.max(minimum, Math.round(usual * 1.25)));
}

/** Hours that apply to all branches together: when all are open, on days most of them are. */
export function sharedHours(all: OpeningHours[]): OpeningHours {
  const count = new Map<ISODate, number>();
  for (const h of all) for (const d of h.holidays) count.set(d, (count.get(d) ?? 0) + 1);
  const open = Math.max(...all.map((h) => h.open));
  const close = Math.min(...all.map((h) => h.close));
  const holidays = new Set([...count].filter(([, n]) => n * 2 >= all.length).map(([d]) => d));
  return close > open ? { open, close, holidays } : { open: DEFAULT_OPEN, close: DEFAULT_CLOSE, holidays };
}

/** The weeks to learn from: they end the day before the last punch, so the silence itself isn't in them. */
export function historyWindow(lastPunchAt: string): { from: ISODate; to: ISODate } {
  const last = toIST(lastPunchAt).date;
  return { from: addDays(last, -HISTORY_DAYS), to: addDays(last, -1) };
}

/**
 * Finds unusual silences. `loadHistory` returns the punch times of some branches over the weeks before
 * the last punch; it is only called once a silence passes the minimum, so a normal day needs no history.
 */
export async function findSilences(
  branches: WatchedBranch[],
  now: Date,
  loadHistory: (branchIds: string[], lastPunchAt: string) => Promise<string[]>,
): Promise<SilenceAlert[]> {
  const check = async (group: WatchedBranch[], h: OpeningHours, minimum: number, kind: SilenceAlert["kind"]) => {
    const lastPunchAt = group.map((b) => new Date(b.lastPunchAt).toISOString()).sort().at(-1)!;
    const silentMinutes = openMinutesBetween(lastPunchAt, now, h);
    if (silentMinutes < minimum) return null;
    const history = await loadHistory(group.map((b) => b.id), lastPunchAt);
    if (silentMinutes < silenceLimit(history, h, minimum)) return null;
    return { kind, branches: group.map(({ id, name }) => ({ id, name })), lastPunchAt, silentMinutes };
  };
  if (branches.length >= MIN_BRANCHES_FOR_ALL) {
    const all = await check(branches, sharedHours(branches.map((b) => b.hours)), ALL_MIN_SILENCE, "all");
    if (all) return [all];
  }
  const each = await Promise.all(branches.map((b) => check([b], b.hours, BRANCH_MIN_SILENCE, "branch")));
  return each.filter((a) => a !== null).sort((a, b) => a.lastPunchAt.localeCompare(b.lastPunchAt));
}
