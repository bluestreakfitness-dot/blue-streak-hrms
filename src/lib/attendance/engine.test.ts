import { describe, expect, it } from "vitest";
import { cycleByName, cycleForDate, cycleLabel, shiftCycle, workingDays } from "./cycle";
import { fromIST, timeToMinutes as t, toIST } from "./dates";
import { computeDays, summarise } from "./compute";
import { evaluateClassDay, evaluateDay, mergePunches, strikeDeductionRupees, strikeLedger, type ShiftTemplate } from "./engine";

const early: ShiftTemplate = { kind: "straight", seg1_start: "06:00", seg1_end: "14:00" };
const split: ShiftTemplate = {
  kind: "split", seg1_start: "06:00", seg1_end: "10:00", seg2_start: "17:00", seg2_end: "21:00",
};
const day = (punches: string[], shift = early) =>
  evaluateDay({ date: "2026-12-01", punches: punches.map(t), shift });

describe("salary cycle", () => {
  it("names the cycle after the month it ends in", () => {
    const c = cycleForDate("2026-11-23");
    expect(c.name).toBe("December 2026");
    expect(c.start).toBe("2026-11-23");
    expect(c.end).toBe("2026-12-22");
    expect(c.payDate).toBe("2027-01-01");
    expect(cycleForDate("2026-12-22").name).toBe("December 2026");
    expect(cycleForDate("2026-12-23").name).toBe("January 2027");
    expect(cycleByName(2027, 1).start).toBe("2026-12-23");
  });
  it("counts working days without Sundays (Vishal's example: 30 days, 4 Sundays = 26)", () => {
    expect(workingDays(cycleByName(2026, 12))).toBe(26);
  });
  it("moves between cycles across the year end", () => {
    expect(shiftCycle(cycleByName(2026, 12), 1).name).toBe("January 2027");
    expect(shiftCycle(cycleByName(2027, 1), -1).name).toBe("December 2026");
    expect(cycleLabel(cycleByName(2026, 12))).toBe("December 2026 Salary · 23 Nov 2026 to 22 Dec 2026");
  });
});

describe("IST conversion", () => {
  it("round-trips wall-clock time", () => {
    const i = fromIST("2026-12-01", 6, 2);
    expect(i.toISOString()).toBe("2026-12-01T00:32:00.000Z");
    expect(toIST(i)).toEqual({ date: "2026-12-01", minute: 362 });
  });
});

describe("punch merging", () => {
  it("merges double taps within 3 minutes", () => {
    expect(mergePunches([t("17:02"), t("17:03"), t("22:05")])).toEqual([t("17:02"), t("22:05")]);
    expect(mergePunches([t("17:02"), t("17:06")])).toEqual([t("17:02"), t("17:06")]);
  });
});

describe("straight shift", () => {
  it("on time is P", () => expect(day(["05:55", "14:02"]).status).toBe("P"));
  it("06:14 is within grace, 06:15 is a late strike of 15 minutes", () => {
    expect(day(["06:14", "14:00"]).status).toBe("P");
    const r = day(["06:15", "14:00"]);
    expect(r.status).toBe("PL");
    expect(r.lateStrikes).toEqual([15]);
  });
  it("13:52 is within early grace, 13:48 is an early strike of 12 minutes", () => {
    expect(day(["06:00", "13:52"]).status).toBe("P");
    const r = day(["06:00", "13:48"]);
    expect(r.status).toBe("LE");
    expect(r.earlyStrikes).toEqual([12]);
  });
  it("only time inside the shift counts: 08:00-16:00 on 06-14 is 6 h, so P with a 120-minute strike", () => {
    const r = day(["08:00", "16:00"]);
    expect(r.insideMin).toBe(360);
    expect(r.status).toBe("PL");
    expect(r.lateStrikes).toEqual([120]);
  });
  it("08:30-16:00 is 5.5 h inside, so HD and not also a strike", () => {
    const r = day(["08:30", "16:00"]);
    expect(r.status).toBe("HD");
    expect(r.lateStrikes).toEqual([]);
  });
  it("under 3 h inside the shift is A", () => expect(day(["11:30", "14:00"]).status).toBe("A"));
  it("no punches is A, one punch is a missing punch", () => {
    expect(day([]).status).toBe("A");
    expect(day(["06:01"]).status).toBe("MP");
  });
  it("a double tap at the start still needs an out punch", () => {
    expect(day(["06:01", "06:02"]).status).toBe("MP");
  });
});

describe("6-hour shift (full day = whole shift)", () => {
  const evening: ShiftTemplate = { kind: "straight", seg1_start: "15:00", seg1_end: "21:00" };
  it("is a full day when in and out are within grace", () => {
    expect(day(["15:09", "21:12"], evening).status).toBe("P");
    expect(day(["15:14", "20:51"], evening).status).toBe("P");
  });
  it("is a full day with a late strike when up to 60 min late", () => {
    const d = day(["15:20", "21:05"], evening);
    expect(d.status).toBe("PL");
    expect(d.lateStrikes).toEqual([20]);
    expect(day(["16:00", "21:00"], evening).status).toBe("PL");
  });
  it("is HD when more than 60 min late, or leaving early past the grace", () => {
    expect(day(["16:01", "21:00"], evening).status).toBe("HD");
    expect(day(["15:00", "20:40"], evening).status).toBe("HD");
  });
  it("leaves longer shifts alone", () => {
    expect(day(["07:00", "14:00"]).status).toBe("PL"); // 8 h shift, 60 min late, 7 h inside
    expect(day(["09:30", "14:00"]).status).toBe("HD");
  });
});

describe("split shift", () => {
  it("both halves on time is P (8 h inside)", () => {
    const r = day(["05:58", "10:01", "16:55", "21:03"], split);
    expect(r.status).toBe("P");
    expect(r.insideMin).toBe(480);
  });
  it("each half can produce its own late strike", () => {
    const r = day(["06:20", "10:00", "17:16", "21:00"], split);
    expect(r.status).toBe("PL");
    expect(r.lateStrikes).toEqual([20, 16]);
  });
  it("missing a whole half is HD", () => {
    expect(day(["06:00", "10:00"], split).status).toBe("HD");
    expect(day(["17:00", "21:00"], split).status).toBe("HD");
  });
  it("a single punch in one half is a missing punch", () => {
    expect(day(["06:00", "10:00", "17:00"], split).status).toBe("MP");
  });
});

describe("weekly off and holidays", () => {
  it("Sunday is WO, and working on it is flagged", () => {
    const off = evaluateDay({ date: "2026-12-06", punches: [], shift: early, isWeeklyOff: true });
    expect(off.status).toBe("WO");
    expect(off.workedOnOff).toBe(false);
    const worked = evaluateDay({ date: "2026-12-06", punches: [t("06:00"), t("14:00")], shift: early, isWeeklyOff: true });
    expect(worked.workedOnOff).toBe(true);
  });
  it("holiday is PH", () => {
    expect(evaluateDay({ date: "2027-03-04", punches: [], shift: early, isHoliday: true }).status).toBe("PH");
  });
});

describe("strike ledger", () => {
  // The worked example from the plan: per-day ₹500, shift 480 minutes.
  const days = [
    { date: "2026-11-23", lateStrikes: [15], earlyStrikes: [] },
    { date: "2026-11-24", lateStrikes: [17], earlyStrikes: [] },
    { date: "2026-11-25", lateStrikes: [], earlyStrikes: [] },
    { date: "2026-11-26", lateStrikes: [19], earlyStrikes: [] },
    { date: "2026-11-27", lateStrikes: [16], earlyStrikes: [] },
  ];
  it("deducts 15+17+19 = 51 minutes on the 3rd strike, then each strike in full", () => {
    const l = strikeLedger(days);
    expect(l.map((e) => e.deductedMin)).toEqual([0, 0, 51, 16]);
    expect(strikeDeductionRupees(51, 500, 480)).toBe(53.13);
    expect(strikeDeductionRupees(16, 500, 480)).toBe(16.67);
  });
  it("counts late and early strikes separately", () => {
    const l = strikeLedger([
      { date: "2026-11-23", lateStrikes: [15], earlyStrikes: [12] },
      { date: "2026-11-24", lateStrikes: [20], earlyStrikes: [] },
      { date: "2026-11-25", lateStrikes: [], earlyStrikes: [11] },
    ]);
    expect(l.reduce((s, e) => s + e.deductedMin, 0)).toBe(0);
  });
});

describe("computeDays", () => {
  it("builds a cycle and leaves out days before joining and in the future", () => {
    const punches = [
      fromIST("2026-12-01", 6, 0), fromIST("2026-12-01", 14, 0),
      fromIST("2026-12-02", 6, 30), fromIST("2026-12-02", 14, 0),
      fromIST("2026-12-03", 6, 1),
    ];
    const days = computeDays({
      from: "2026-11-23", to: "2026-12-22", today: "2026-12-03",
      punches, shift: early, joinDate: "2026-11-30",
    });
    expect(days[0].date).toBe("2026-11-30");
    expect(days.at(-1)?.date).toBe("2026-12-03");
    expect(days.map((d) => d.status)).toEqual(["A", "P", "PL", "MP"]);
    expect(days.at(-1)?.reason).toBe("Today, still in progress");
    const s = summarise(days);
    expect(s.paidDays).toBe(2);
    expect(s.counts.A).toBe(1);
    expect(s.counts.MP).toBe(0); // today is not final
  });
});

describe("salaried instructor (class sessions)", () => {
  const sessions: ShiftTemplate = {
    kind: "split", seg1_start: "06:00", seg1_end: "06:45", seg2_start: "18:00", seg2_end: "19:00", session_based: true,
  };
  it("both sessions = full day, hours ignored", () => {
    expect(day(["05:58", "06:46", "17:59", "19:01"], sessions).status).toBe("P");
  });
  it("one session = half day, none = absent", () => {
    expect(day(["05:58", "06:46"], sessions).status).toBe("HD");
    expect(day([], sessions).status).toBe("A");
  });
  it("late past grace is a strike", () => {
    const d = day(["06:20", "06:46", "18:00", "19:00"], sessions);
    expect(d.status).toBe("PL");
    expect(d.lateStrikes).toEqual([20]);
  });
});

describe("per-class instructor", () => {
  const yogaAM = { id: "a", name: "Morning yoga", start: "06:00", end: "06:45", rate: 500 };
  const yogaPM = { id: "b", name: "Evening yoga", start: "19:00", end: "20:00", rate: 350 };
  const cls = (punches: string[], classes = [yogaAM, yogaPM]) =>
    evaluateClassDay({ date: "2026-12-06", punches: punches.map(t), classes });

  it("pays each class taken", () => {
    const d = cls(["05:55", "06:47", "18:58", "20:02"]);
    expect(d.status).toBe("P");
    expect(d.classPay).toBe(850);
  });
  it("pays only the classes taken", () => {
    const d = cls(["18:58", "20:02"]);
    expect(d.status).toBe("HD");
    expect(d.classPay).toBe(350);
    expect(d.reason).toBe("Morning yoga missed · Evening yoga taken");
  });
  it("counts a late class as taken, with a strike", () => {
    const d = cls(["06:16", "06:45"], [yogaAM]);
    expect(d.status).toBe("PL");
    expect(d.lateStrikes).toEqual([16]);
    expect(d.classPay).toBe(500);
  });
  it("doesn't pay a class with less than half of it attended", () => {
    const d = cls(["06:30", "06:45"], [yogaAM]);
    expect(d.status).toBe("A");
    expect(d.classPay).toBe(0);
  });
  it("holds a class with one punch for correction", () => {
    expect(cls(["05:59"], [yogaAM]).status).toBe("MP");
  });
  it("marks days without a class", () => {
    expect(cls([], []).status).toBe("NC");
  });
});
