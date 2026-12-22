import { describe, expect, it, vi } from "vitest";
import { addDays, fromIST, weekday } from "./dates";
import { findSilences, historyWindow, openingHours, openMinutesBetween, sharedHours, silenceLimit, type WatchedBranch } from "./silence";

const at = (date: string, time: string) => {
  const [h, m] = time.split(":").map(Number);
  return fromIST(date, h, m).toISOString();
};
const hours = openingHours(null, null);

/** Punches at the same times every day but Sunday, from `from` for `days` days. */
function routine(from: string, days: number, times: string[]) {
  const out: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    if (weekday(d) !== 0) out.push(...times.map((t) => at(d, t)));
  }
  return out;
}
const BUSY = ["6:00", "8:20", "11:05", "12:40", "16:45", "19:00", "22:00"];
const branch = (id: string, last: string, h = hours): WatchedBranch => ({ id, name: id, hours: h, lastPunchAt: last });
const busyHistory = async () => routine("2026-11-23", 28, BUSY);

describe("openMinutesBetween", () => {
  it("counts only opening hours", () => {
    expect(openMinutesBetween(at("2026-12-21", "17:31"), at("2026-12-22", "7:00"), hours)).toBe(4 * 60 + 29 + 60);
    expect(openMinutesBetween(at("2026-12-21", "22:10"), at("2026-12-22", "5:50"), hours)).toBe(0);
  });
  it("skips Sundays and the branch's holidays", () => {
    // 19 Dec 2026 is a Saturday
    expect(openMinutesBetween(at("2026-12-19", "22:00"), at("2026-12-21", "6:30"), hours)).toBe(30);
    expect(openMinutesBetween(at("2026-12-24", "22:00"), at("2026-12-26", "6:30"), openingHours(null, null, ["2026-12-25"]))).toBe(30);
  });
  it("uses the branch's own hours, and the default when they make no sense", () => {
    expect(openMinutesBetween(at("2026-12-22", "5:00"), at("2026-12-22", "12:00"), openingHours("09:00:00", "20:00:00"))).toBe(180);
    expect(openingHours("22:00:00", "06:00:00")).toMatchObject({ open: 360, close: 1320 });
  });
});

describe("silenceLimit", () => {
  it("allows for the longest gap that is usual at the branch", () => {
    expect(silenceLimit(routine("2026-11-23", 28, BUSY), hours, 240)).toBe(Math.round(245 * 1.25));
    // three people on two shifts: 8 h gaps every day
    expect(silenceLimit(routine("2026-11-23", 28, ["6:00", "14:00", "22:00"]), hours, 240)).toBe(600);
  });
  it("isn't stretched by a past breakdown", () => {
    const h = routine("2026-11-23", 28, BUSY).filter((p) => !(p > at("2026-12-01", "6:30") && p < at("2026-12-02", "5:00")));
    expect(silenceLimit(h, hours, 240)).toBe(Math.round(245 * 1.25));
  });
  it("is careful until there is a week of history, and never longer than one day", () => {
    expect(silenceLimit([], hours, 240)).toBe(480);
    expect(silenceLimit(routine("2026-11-23", 28, ["6:00"]), hours, 240)).toBe(960);
  });
});

describe("findSilences", () => {
  const working = (d: string, t: string) => ["A", "B", "C"].map((id) => branch(id, at(d, t)));

  it("catches the 21 December stall the same evening", async () => {
    const all = working("2026-12-21", "17:31");
    expect(await findSilences(all, new Date(at("2026-12-21", "20:00")), busyHistory)).toEqual([]);
    const [a] = await findSilences(all, new Date(at("2026-12-21", "21:30")), async () => routine("2026-11-23", 28, [...BUSY, "9:30", "14:30", "18:00", "20:30"]));
    expect(a).toMatchObject({ kind: "all", silentMinutes: 239 });
    expect(a.branches).toHaveLength(3);
  });

  it("still warns the next day, with one message for all", async () => {
    const res = await findSilences(working("2026-12-21", "17:31"), new Date(at("2026-12-22", "10:00")), busyHistory);
    expect(res).toHaveLength(1);
    expect(res[0].kind).toBe("all");
  });

  it("names only the silent branch when others still punch", async () => {
    const res = await findSilences([branch("A", at("2026-12-22", "11:00")), branch("B", at("2026-12-21", "12:00")), branch("C", at("2026-12-22", "10:50"))],
      new Date(at("2026-12-22", "11:10")), busyHistory);
    expect(res.map((r) => [r.kind, r.branches[0].id])).toEqual([["branch", "B"]]);
  });

  it("is quiet on a normal midday gap, overnight and after a Sunday", async () => {
    expect(await findSilences([branch("A", at("2026-12-22", "12:40"))], new Date(at("2026-12-22", "16:44")), busyHistory)).toEqual([]);
    const history = vi.fn(busyHistory);
    expect(await findSilences(working("2026-12-19", "22:00"), new Date(at("2026-12-21", "6:20")), history)).toEqual([]);
    expect(history).not.toHaveBeenCalled();
  });

  it("clears once punches arrive again", async () => {
    expect(await findSilences(working("2026-12-22", "20:01"), new Date(at("2026-12-22", "20:05")), busyHistory)).toEqual([]);
  });

  it("leaves a branch on holiday alone", async () => {
    const off = branch("B", at("2026-12-21", "22:00"), openingHours(null, null, ["2026-12-22"]));
    expect(await findSilences([branch("A", at("2026-12-22", "17:50")), off, branch("C", at("2026-12-22", "17:40"))],
      new Date(at("2026-12-22", "18:00")), busyHistory)).toEqual([]);
  });

  it("treats a day as off for everyone only when at least half the branches are closed", () => {
    const closed = openingHours(null, null, ["2026-12-25"]);
    expect(sharedHours([closed, hours, hours]).holidays.size).toBe(0);
    expect(sharedHours([closed, closed, hours]).holidays.has("2026-12-25")).toBe(true);
  });

  it("learns from the weeks before the silence began", () => {
    expect(historyWindow(at("2026-12-21", "17:31"))).toEqual({ from: "2026-11-23", to: "2026-12-20" });
  });
});
