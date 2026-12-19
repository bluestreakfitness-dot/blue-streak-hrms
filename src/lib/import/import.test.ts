import { describe, expect, it } from "vitest";
import { csvToGrid } from "./readFile";
import { looksLikeFourPunch, parseFourPunch } from "./fourPunch";
import { parseDateTime, parseRawLog } from "./rawLog";
import type { Grid } from "./types";
import { cycleByName } from "../attendance/cycle";
import { addDays, parseISODate, weekday, type ISODate } from "../attendance/dates";

// A cut-down copy of the eTimeTrack Lite four-punch layout, with made-up people.
// Note the gaps in the Days row (merged cells) and the month change from 31 to 1.
const fourPunch: Grid = [
  [null, "Monthly Status Report (Detailed Work Duration(Four Punch))"],
  [],
  [null, "Dec 29 2025  To  Jan 2 2026"],
  ["Company:", null, null, "Fit7_Saharanpur", null, "Printed On : Jan 28 2026 14:52"],
  [],
  ["Days", null, "29 M", null, "30 T", "31 W", null, "1 Th", "2 F"],
  [],
  ["Department:", null, null, null, "Training"],
  [],
  ["Employee:", null, null, null, "6012 : Test Trainer", null, null, null, " Total Work Duration: ..."],
  ["Status", null, "P", null, "P", "A", null, "P", "P"],
  ["InTime1", null, "06:01", null, "06:20", null, null, "17:02", "05:59"],
  ["OutTime1", null, "10:02", null, "10:00", null, null, "17:03", "10:00"],
  ["InTime2", null, "17:00", null, null, null, null, "22:05", null],
  ["OutTime2", null, "21:05", null, null, null, null, null, null],
  ["Duration"],
  ["Shift", null, "FS", null, "FS", "FS", null, "FS", "FS"],
  [],
  ["Employee:", null, null, null, "0004 : Former Staff"],
  ["Status", null, "A", null, "A", "A", null, "A", "A"],
  ["InTime1"],
  ["OutTime1"],
  ["InTime2"],
  ["OutTime2"],
];

describe("four-punch report", () => {
  it("is recognised", () => expect(looksLikeFourPunch(fourPunch)).toBe(true));
  it("reads period, company, people and punches with the right dates", () => {
    const r = parseFourPunch(fourPunch);
    expect(r.periodFrom).toBe("2025-12-29");
    expect(r.periodTo).toBe("2026-01-02");
    expect(r.company).toBe("Fit7_Saharanpur");
    expect(r.employees).toEqual([
      { enrolmentNo: "6012", name: "Test Trainer", department: "Training" },
      { enrolmentNo: "0004", name: "Former Staff", department: "Training" },
    ]);
    const fmt = r.punches.map((p) => `${p.date} ${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`);
    expect(fmt).toEqual([
      "2025-12-29 06:01", "2025-12-30 06:20", "2026-01-01 17:02", "2026-01-02 05:59",
      "2025-12-29 10:02", "2025-12-30 10:00", "2026-01-01 17:03", "2026-01-02 10:00",
      "2025-12-29 17:00", "2026-01-01 22:05",
      "2025-12-29 21:05",
    ]);
  });
});

// eSSL "Work Duration Report (Four Punch)": no period line, only "23 F", "24 St"… in the Days row.
function workDuration(start: ISODate, days: number): Grid {
  const letters = ["S", "M", "T", "W", "Th", "F", "St"];
  const dayCells = Array.from({ length: days }, (_, i) => {
    const d = addDays(start, i);
    return `${parseISODate(d).d} ${letters[weekday(d)]}`;
  });
  const times = (t: string) => dayCells.map((_, i) => (i === 0 || i === days - 1 ? t : null));
  return [
    ["Days", null, ...dayCells],
    [],
    ["Department:", null, null, null, "CC"],
    ["Employee:", null, null, null, "6200 : Test Coach", null, "Total Work Duration: 145:45 Hrs."],
    ["Status", null, ...dayCells.map(() => "P")],
    ["InTime1", null, ...times("15:09")],
    ["OutTime1", null, ...times("21:12")],
    ["InTime2", null],
    ["OutTime2", null],
    ["Duration", null],
    ["Shift", null, ...dayCells.map(() => "FS")],
  ];
}

describe("work duration report (no dates)", () => {
  const grid = workDuration("2026-10-23", 31);
  const nov = cycleByName(2026, 11);

  it("is recognised as a four-punch report", () => expect(looksLikeFourPunch(grid)).toBe(true));

  it("uses the cycle HR picked", () => {
    const r = parseFourPunch(grid, { cycle: nov });
    expect([r.periodFrom, r.periodTo]).toEqual(["2026-10-23", "2026-11-22"]);
    expect(r.employees).toEqual([{ enrolmentNo: "6200", name: "Test Coach", department: "CC" }]);
    expect(r.punches.map((p) => `${p.date} ${p.hh}:${p.mm}`)).toEqual([
      "2026-10-23 15:9", "2026-11-22 15:9", "2026-10-23 21:12", "2026-11-22 21:12",
    ]);
  });

  it("refuses a cycle whose weekdays don't match", () => {
    expect(() => parseFourPunch(grid, { cycle: cycleByName(2026, 10) })).toThrow(/weekdays in this file don't match/);
  });

  it("never guesses the cycle, but suggests the ones that fit", () => {
    // The February 2026 cycle (from Fri 23 Jan) has the same weekdays as November 2026.
    expect(() => parseFourPunch(grid, { today: "2026-12-19" }))
      .toThrow(/Pick its salary cycle.*fit November 2026 \(23 Oct 2026 to 22 Nov 2026\) or February 2026/);
  });

  it("asks for the cycle when the Days row has no weekday letters", () => {
    expect(() => parseFourPunch([["Days", "23", "24"], ["Employee:", "1 : A"], ["InTime1", "09:00"]])).toThrow(/Pick its salary cycle/);
  });
});

describe("raw punch log", () => {
  it("reads a single date-time column, day-first", () => {
    const grid = csvToGrid("EmployeeCode,LogDate,DeviceId\n6012,01/12/2026 06:02:33,1\n6012,01/12/2026 14:05,1\n");
    const r = parseRawLog(grid);
    expect(r.punches).toEqual([
      { enrolmentNo: "6012", date: "2026-12-01", hh: 6, mm: 2, ss: 33, deviceRef: "1" },
      { enrolmentNo: "6012", date: "2026-12-01", hh: 14, mm: 5, ss: 0, deviceRef: "1" },
    ]);
    expect(r.periodFrom).toBe("2026-12-01");
  });
  it("reads separate Date and Time columns and 12-hour times", () => {
    const grid = csvToGrid("Emp Code\tName\tDate\tTime\n0042\tX\t2026-12-02\t5:45 PM\n");
    expect(parseRawLog(grid).punches[0]).toMatchObject({ enrolmentNo: "0042", date: "2026-12-02", hh: 17, mm: 45 });
  });
  it("reads Excel dates", () => {
    expect(parseDateTime(new Date(Date.UTC(2026, 11, 1, 6, 2, 0)))).toEqual({
      date: "2026-12-01", time: { hh: 6, mm: 2, ss: 0 },
    });
    expect(parseDateTime("01-Dec-2026 06:02")?.date).toBe("2026-12-01");
  });
  it("explains a file without the right columns", () => {
    expect(() => parseRawLog(csvToGrid("a,b\n1,2\n"))).toThrow(/Couldn't find the columns/);
  });
});

describe("enrolment numbers", () => {
  it("treats 0004 and 4 as the same ID", async () => {
    const { normEnrolment } = await import("./types");
    expect(normEnrolment("0004")).toBe("4");
    expect(normEnrolment(" 6012 ")).toBe("6012");
    expect(normEnrolment("0")).toBe("0");
    expect(normEnrolment("A12")).toBe("A12");
  });
});
