import { describe, expect, it } from "vitest";
import { csvToGrid } from "./readFile";
import { looksLikeFourPunch, parseFourPunch } from "./fourPunch";
import { parseDateTime, parseRawLog } from "./rawLog";
import type { Grid } from "./types";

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
  it("explains a file without a period", () => {
    expect(() => parseFourPunch([["Days", "1 M"]])).toThrow(/report period/);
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
