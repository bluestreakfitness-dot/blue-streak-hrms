import { describe, expect, it } from "vitest";
import { checkLeave, entitlement, leaveBalances, leaveDates, workingDaysAhead, type BookedDay } from "./rules";
import { computeDays, summarise } from "../attendance/compute";
import { fromIST } from "../attendance/dates";
import type { ShiftTemplate } from "../attendance/engine";

const base = { probationEnd: "2026-03-01", today: "2026-12-07", earliest: "2026-11-23" };

describe("leave days", () => {
  it("skips Sundays and holidays inside a request", () => {
    // Sat 12 Dec to Tue 15 Dec 2026, Sunday 13th off, 14th a holiday
    expect(leaveDates("2026-12-12", "2026-12-15", 0, new Set(["2026-12-14"]))).toEqual(["2026-12-12", "2026-12-15"]);
  });
  it("counts working days of notice", () => {
    // Monday 7 Dec: Tue 8 is 1 working day ahead, Wed 9 is 2
    expect(workingDaysAhead("2026-12-07", "2026-12-08")).toBe(1);
    expect(workingDaysAhead("2026-12-07", "2026-12-09")).toBe(2);
    // Sat 12 Dec to Tue 15 Dec: Mon 14 + Tue 15 (Sunday skipped)
    expect(workingDaysAhead("2026-12-12", "2026-12-15")).toBe(2);
  });
});

describe("leave checks", () => {
  it("allows 2 CL in a month with enough notice", () => {
    const r = checkLeave({ ...base, type: "CL", dates: ["2026-12-10", "2026-12-11"], booked: [] });
    expect(r.problems).toEqual([]);
    expect(r.paid).toHaveLength(2);
  });
  it("blocks a third CL in the same calendar month, but not SL", () => {
    const booked: BookedDay[] = [{ date: "2026-12-02", type: "CL" }, { date: "2026-12-03", type: "CL" }];
    expect(checkLeave({ ...base, type: "CL", dates: ["2026-12-21"], booked }).problems.map((p) => p.code)).toEqual(["cap"]);
    expect(checkLeave({ ...base, type: "SL", dates: ["2026-12-21"], booked }).problems).toEqual([]);
  });
  it("counts the cap per calendar month, not salary cycle", () => {
    const booked: BookedDay[] = [{ date: "2026-11-25", type: "SL" }, { date: "2026-11-26", type: "SL" }];
    expect(checkLeave({ ...base, type: "SL", dates: ["2026-12-01"], booked }).problems).toEqual([]);
  });
  it("needs 3 working days' notice for CL, none for SL", () => {
    expect(checkLeave({ ...base, type: "CL", dates: ["2026-12-08"], booked: [] }).problems.map((p) => p.code)).toEqual(["notice"]);
    expect(checkLeave({ ...base, type: "CL", dates: ["2026-12-09"], booked: [] }).problems.map((p) => p.code)).toEqual(["notice"]);
    expect(checkLeave({ ...base, type: "CL", dates: ["2026-12-10"], booked: [] }).problems).toEqual([]);
    expect(checkLeave({ ...base, type: "SL", dates: ["2026-12-07"], booked: [] }).problems).toEqual([]);
  });
  it("stops at the yearly balance of 12", () => {
    const booked: BookedDay[] = Array.from({ length: 11 }, (_, i) => ({ date: `2026-${String(i + 1).padStart(2, "0")}-05`, type: "SL" as const }));
    const r = checkLeave({ ...base, probationEnd: "2026-01-01", type: "SL", dates: ["2026-12-08", "2026-12-09"], booked });
    expect(r.problems.map((p) => p.code)).toEqual(["balance"]);
  });
  it("makes leave in probation unpaid, and unpaid days don't use the balance", () => {
    const r = checkLeave({ ...base, probationEnd: "2026-12-10", type: "SL", dates: ["2026-12-08", "2026-12-09", "2026-12-10"], booked: [] });
    expect(r.unpaid).toEqual(["2026-12-08", "2026-12-09"]);
    expect(r.paid).toEqual(["2026-12-10"]);
    expect(r.problems).toEqual([]);
  });
  it("gives joiners the full 12 in the year their probation ends", () => {
    expect(entitlement(2026, "2026-11-30")).toBe(12);
    expect(entitlement(2026, "2027-01-15")).toBe(0);
    expect(entitlement(2027, "2027-01-15")).toBe(12);
  });
  it("refuses dates before the open cycle and clashes", () => {
    expect(checkLeave({ ...base, type: "SL", dates: ["2026-11-20"], booked: [] }).problems.map((p) => p.code)).toEqual(["past"]);
    expect(checkLeave({ ...base, type: "SL", dates: ["2026-12-09"], booked: [{ date: "2026-12-09", type: "CL" }] }).problems.map((p) => p.code))
      .toContain("empty");
  });
});

describe("balances", () => {
  it("shows used this year and this month, and what's waiting", () => {
    const b = leaveBalances("2026-12-07", "2026-03-01",
      [{ date: "2026-12-02", type: "CL" }, { date: "2026-06-02", type: "CL" }, { date: "2025-12-02", type: "CL" }],
      [{ date: "2026-12-15", type: "SL" }]);
    expect(b).toEqual([
      { type: "SL", entitled: 12, usedYear: 0, usedMonth: 0, waiting: 1, left: 11 },
      { type: "CL", entitled: 12, usedYear: 2, usedMonth: 1, waiting: 0, left: 10 },
    ]);
  });
});

describe("leave and HR corrections on the calendar", () => {
  const shift: ShiftTemplate = { kind: "straight", seg1_start: "06:00", seg1_end: "14:00" };
  const p = (d: string, h: number, m: number) => fromIST(d, h, m);
  const days = computeDays({
    from: "2026-12-07", to: "2026-12-13", today: "2026-12-20", shift,
    punches: [
      p("2026-12-07", 6, 20), p("2026-12-07", 14, 0), // late strike, but HR sets P
      p("2026-12-09", 6, 0),                           // missing punch
      p("2026-12-13", 6, 0), p("2026-12-13", 14, 0),  // worked Sunday
    ],
    leaves: new Map([["2026-12-08", "CL"], ["2026-12-10", "SL"]]),
    probationEnd: "2026-12-10",
    overrides: new Map([
      ["2026-12-07", { status: "P", reason: "Device was down" }],
      ["2026-12-13", { status: "P", reason: "Covered the Sunday" }],
    ]),
  });
  const by = new Map(days.map((d) => [d.date, d]));
  it("HR correction wins and clears strikes", () => {
    expect(by.get("2026-12-07")!.status).toBe("P");
    expect(by.get("2026-12-07")!.lateStrikes).toEqual([]);
    expect(by.get("2026-12-07")!.corrected).toBe(true);
  });
  it("leave in probation is UL, after it SL/CL", () => {
    expect(by.get("2026-12-08")!.status).toBe("UL");
    expect(by.get("2026-12-10")!.status).toBe("SL");
  });
  it("leaves an uncorrected missing punch as MP", () => expect(by.get("2026-12-09")!.status).toBe("MP"));
  it("a confirmed Sunday stays WO with an extra day's pay", () => {
    expect(by.get("2026-12-13")!.status).toBe("WO");
    expect(by.get("2026-12-13")!.extraDay).toBe(1);
  });
  it("summary counts paid leave and confirmed extra days", () => {
    const s = summarise(days);
    // P (7th) + SL (10th) + 11th & 12th absent = 2 paid days; UL unpaid
    expect(s.paidDays).toBe(2);
    expect(s.extraDays).toBe(1);
    expect(s.workedOnOff).toBe(0);
    expect(s.lateStrikes).toBe(0);
  });
});
