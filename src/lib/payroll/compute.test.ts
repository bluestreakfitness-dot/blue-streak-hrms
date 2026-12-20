import { describe, expect, it } from "vitest";
import { cycleByName, cycleDays } from "../attendance/cycle";
import { weekday } from "../attendance/dates";
import type { ComputedDay } from "../attendance/compute";
import type { DayStatus } from "../attendance/engine";
import { computePayroll, rupeesInWords, salaryOn } from "./compute";

const dec = cycleByName(2026, 12); // 23 Nov - 22 Dec 2026, 26 working days
const mk = (date: string, status: DayStatus, extra: Partial<ComputedDay> = {}): ComputedDay => ({
  date, status, insideMin: 0, segments: [], lateStrikes: [], earlyStrikes: [], workedOnOff: false, reason: "",
  punchTimes: [], isToday: false, pending: false, extraDay: 0, ...extra,
});
/** Every working day P, Sundays WO, with some days replaced. */
function month(over: Record<string, Partial<ComputedDay> & { status?: DayStatus }> = {}) {
  return cycleDays(dec).map((d) => {
    const o = over[d];
    return mk(d, o?.status ?? (weekday(d) === 0 ? "WO" : "P"), o ?? {});
  });
}
const salary = [{ effective_from: "2025-01-01", monthly_total: 26000 }];

describe("payroll", () => {
  it("matches Vishal's worked example: 22 P + 1 HD + 1 SL + 1 CL + 1 A = 24.5 days = ₹24,500", () => {
    const r = computePayroll({
      cycle: dec, salaries: salary, shiftMinutes: 480,
      days: month({ "2026-12-01": { status: "HD" }, "2026-12-02": { status: "SL" }, "2026-12-03": { status: "CL" }, "2026-12-04": { status: "A" } }),
    });
    expect(r.workingDays).toBe(26);
    expect(r.perDay).toBe(1000);
    expect(r.paidDays).toBe(24.5);
    expect(r.net).toBe(24500);
    expect(r.held).toEqual([]);
  });

  it("pays a full month at the full salary", () => {
    expect(computePayroll({ cycle: dec, salaries: salary, shiftMinutes: 480, days: month() }).net).toBe(26000);
  });

  it("adds an extra day for a confirmed Sunday and takes off strikes after the 2 free ones", () => {
    const r = computePayroll({
      cycle: dec, salaries: salary, shiftMinutes: 480,
      days: month({
        "2026-11-29": { status: "WO", extraDay: 1 },
        "2026-12-01": { status: "PL", lateStrikes: [15] },
        "2026-12-02": { status: "PL", lateStrikes: [17] },
        "2026-12-03": { status: "PL", lateStrikes: [19] },
      }),
    });
    // 51 min at 1000 / 480 per minute = 106.25
    expect(r.strikes.deductedMinutes).toBe(51);
    expect(r.deductions).toEqual([{ label: "Late / early strikes", amount: 106.25, detail: "51 min after the 2 free strikes" }]);
    expect(r.net).toBe(Math.round(26000 + 1000 - 106.25));
  });

  it("pays each day at the rate in force when the salary is revised mid-cycle", () => {
    const r = computePayroll({
      cycle: dec, shiftMinutes: 480, days: month(),
      salaries: [{ effective_from: "2025-01-01", monthly_total: 26000 }, { effective_from: "2026-12-07", monthly_total: 31200 }],
    });
    // 23 Nov - 6 Dec: 12 working days at 1000; 7 - 22 Dec: 14 at 1200
    expect(r.net).toBe(12 * 1000 + 14 * 1200);
    expect(salaryOn("2026-12-06", [{ effective_from: "2026-12-07", monthly_total: 1 }])).toBeNull();
  });

  it("only pays a joiner for days after joining (working days stay 26)", () => {
    const days = month().filter((d) => d.date >= "2026-12-14");
    const r = computePayroll({ cycle: dec, salaries: salary, shiftMinutes: 480, days });
    expect(r.workingDays).toBe(26);
    expect(r.net).toBe(8000); // 14-22 Dec less Sunday 20th = 8 days
  });

  it("holds pay for missing punches and adds adjustments", () => {
    const r = computePayroll({
      cycle: dec, salaries: salary, shiftMinutes: 480, days: month({ "2026-12-01": { status: "MP" } }),
      adjustments: [{ kind: "deduction", label: "Salary advance", amount: 2000 }, { kind: "addition", label: "Sales incentive", amount: 750 }],
    });
    expect(r.held).toEqual(["1 missing punch to fix"]);
    expect(r.net).toBe(25000 - 2000 + 750);
  });

  it("reduces a monthly bonus for unpaid days", () => {
    const r = computePayroll({
      cycle: dec, shiftMinutes: 480, days: month({ "2026-12-01": { status: "A" } }),
      salaries: [{ effective_from: "2025-01-01", monthly_total: 26000, bonus: 2600 }],
    });
    expect(r.earnings.find((e) => e.label === "Bonus")!.amount).toBe(2500);
  });

  it("pays per-class instructors by classes taken", () => {
    const slot = { id: "c1", name: "Zumba", start: "07:00", end: "08:00", rate: 300 };
    const cls = (attended: boolean, lateMin = 0) => ({ slot, in: 420, out: 480, attended, lateMin, earlyMin: 0 });
    const days = [
      mk("2026-12-01", "P", { classes: [cls(true)], classPay: 300 }),
      mk("2026-12-02", "A", { classes: [cls(false)], classPay: 0 }),
      mk("2026-12-03", "PL", { classes: [cls(true, 20)], classPay: 300, lateStrikes: [20] }),
    ];
    const r = computePayroll({ cycle: dec, salaries: [], days, classes: [{ ...slot, days: [1, 2, 3] }] });
    expect(r.classes).toEqual({ scheduled: 3, taken: 2 });
    expect(r.net).toBe(600);
    expect(r.held).toEqual([]);
  });
});

describe("amount in words", () => {
  it("uses lakhs and crores", () => {
    expect(rupeesInWords(24500)).toBe("Twenty Four Thousand Five Hundred Rupees Only");
    expect(rupeesInWords(123456)).toBe("One Lakh Twenty Three Thousand Four Hundred Fifty Six Rupees Only");
    expect(rupeesInWords(10000000)).toBe("One Crore Rupees Only");
  });
});
