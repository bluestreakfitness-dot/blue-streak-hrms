import { describe, expect, it } from "vitest";
import { adjustDay, computeDays, summarise } from "../attendance/compute";
import { fromIST } from "../attendance/dates";
import { evaluateClassDay, evaluateDay, type ShiftTemplate } from "../attendance/engine";
import { checkAgainstPunches, dutyOverride, latestDecisions, suggestedMark, type DutyRow } from "./rules";

const row = (o: Partial<DutyRow>): DutyRow => ({
  id: "1", employee_id: "e", work_date: "2026-12-29", kind: "shift_change", from_time: "10:00:00", to_time: "18:00:00", reason: "Cover",
  status: "approved", requested_by: null, referred_by: null, referred_at: null, refer_note: null, mark: "P", mark_minutes: null,
  remarks: null, decided_by: null, decided_role: "branch_manager", decided_at: "2026-12-30T05:00:00Z", decision_edits: 0,
  created_at: "2026-12-29T15:00:00Z", ...o,
});
const shift: ShiftTemplate = { kind: "straight", seg1_start: "06:00", seg1_end: "14:00" };
const day = (punches: number[], date = "2026-12-29", off = false) => evaluateDay({ date, punches, shift, isWeeklyOff: off });

describe("manager's mark on a day", () => {
  it("turns a day that looks wrong against the usual shift into Present", () => {
    const raw = day([10 * 60, 18 * 60]);
    expect(raw.status).not.toBe("P");
    const d = adjustDay(raw, dutyOverride(row({}))!);
    expect(d.status).toBe("P");
    expect(d.lateStrikes).toEqual([]);
    expect(d.correctedBy).toBe("duty");
  });
  it("Late and Left early are paid days that count as strikes with the manager's minutes", () => {
    const late = adjustDay(day([]), dutyOverride(row({ mark: "PL", mark_minutes: 20 }))!);
    expect([late.status, late.lateStrikes, late.earlyStrikes]).toEqual(["PL", [20], []]);
    const early = adjustDay(day([]), dutyOverride(row({ mark: "LE", mark_minutes: 30 }))!);
    expect([early.status, early.lateStrikes, early.earlyStrikes]).toEqual(["LE", [], [30]]);
  });
  it("a rejection with no mark leaves the day to its punches", () => {
    expect(dutyOverride(row({ status: "rejected", mark: null }))).toBeNull();
  });
  it("on a Sunday, Present or Late is an extra day's pay and half day is half", () => {
    const sunday = day([600, 1080], "2026-12-27", true);
    expect(adjustDay(sunday, dutyOverride(row({}))!).extraDay).toBe(1);
    expect(adjustDay(sunday, dutyOverride(row({ mark: "PL", mark_minutes: 20 }))!).extraDay).toBe(1);
    expect(adjustDay(sunday, dutyOverride(row({ mark: "HD" }))!).extraDay).toBe(0.5);
  });
  it("shows today's mark at once instead of 'in progress'", () => {
    const [d] = computeDays({
      from: "2026-12-29", to: "2026-12-29", today: "2026-12-29", shift, punches: [fromIST("2026-12-29", 10, 0)],
      overrides: new Map([["2026-12-29", dutyOverride(row({ status: "rejected", mark: "A" }))!]]),
    });
    expect([d.status, d.pending]).toEqual(["A", false]);
    expect(summarise([d]).counts.A).toBe(1);
  });
  it("pays a per-class instructor's classes for a day on official duty", () => {
    const classes = [{ id: "a", name: "Yoga", start: "06:00", end: "07:00", rate: 500 }, { id: "b", name: "Zumba", start: "18:00", end: "19:00", rate: 300 }];
    const raw = evaluateClassDay({ date: "2026-12-29", punches: [], classes });
    expect(raw.classPay).toBe(0);
    const pay = (mark: DutyRow["mark"]) => adjustDay(raw, dutyOverride(row({ mark, status: mark === "A" ? "rejected" : "approved" }))!).classPay;
    expect([pay("P"), pay("HD"), pay("A")]).toEqual([800, 400, 0]);
  });
});

describe("which decision counts", () => {
  it("the newest decided request of the day, ignoring ones still waiting", () => {
    const first = row({ id: "1", status: "rejected", mark: "A" });
    const second = row({ id: "2", created_at: "2026-12-30T06:00:00Z", decided_at: "2026-12-30T07:00:00Z" });
    expect(latestDecisions([second, first]).get("2026-12-29")!.id).toBe("2");
    expect(latestDecisions([first, { ...second, status: "referred", decided_at: null, mark: null }]).get("2026-12-29")!.id).toBe("1");
  });
});

describe("suggested mark", () => {
  const s = (punches: number[]) => { const r = row({}); return suggestedMark(r, checkAgainstPunches(r, punches)); };
  it("checks punches against the changed timings", () => {
    expect(s([600, 1080])).toEqual({ mark: "P", minutes: null });
    expect(s([620, 1080])).toEqual({ mark: "PL", minutes: 20 });
    expect(s([600, 1050])).toEqual({ mark: "LE", minutes: 30 });
  });
  it("makes the manager pick when a punch is missing", () => expect(s([600]).mark).toBe(""));
  it("suggests Present for official duty", () => expect(suggestedMark({ kind: "official_duty" }, null).mark).toBe("P"));
});
