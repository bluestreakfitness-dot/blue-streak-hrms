// Attendance rules engine: turns one day's punches into a status, using the employee's shift.
// Pure functions, no database access, so every rule here is covered by unit tests.
//
// Rules (decided by Vishal, Dec 2026):
// - Punches within 3 minutes of each other are merged (double taps).
// - Full day needs at least 6 h worked INSIDE shift timings; 3 to 6 h is HD; under 3 h is A.
//   Minutes lost inside the grace (in up to 14 min late, out up to 9 min early) count as worked,
//   so someone on a 6 h shift who arrives within grace still gets a full day.
// - Short shifts (6 h or less, so the full day is the whole shift): arriving up to 60 min late is a
//   full day with a late strike, like on a longer shift; more than 60 min late is HD.
// - Late strike: in at shift start + 15 min or later. Early strike: out 10 min or more before end.
//   Strike minutes are counted from the shift start (or to the shift end), not from the grace.
// - Split shifts: each half's start and end are checked, so a day can have two late strikes.
//   Missing a whole half is HD; missing both is A.
// - A day that is HD or A is not also a strike.
// - A half with a single punch is MP (missing punch), held for review and never auto-paid.
// - Sundays (weekly off) and branch holidays: WO / PH; working on them is flagged for extra pay.
// - Class-session shifts (salaried group class instructors): hours are ignored. Every session
//   attended = full day, some = HD, none = A. Late/early strikes apply as usual.
// - Per-class instructors: each scheduled class is attended or missed; pay = attended x rate.
//   A class counts if at least half of it was spent inside. Late/early strikes count on every
//   attended class. Sundays and holidays are ordinary class days.
//   Decided by Vishal on 2026-12-19.

import { timeToMinutes, type ISODate } from "./dates";

export type ShiftTemplate = {
  kind: "straight" | "split";
  seg1_start: string;
  seg1_end: string;
  seg2_start?: string | null;
  seg2_end?: string | null;
  late_grace_min?: number;
  early_grace_min?: number;
  full_day_min?: number;
  half_day_min?: number;
  /** Class sessions: full day = every session attended, hours ignored. */
  session_based?: boolean;
};

/** One scheduled class of a per-class instructor. */
export type ClassSlot = { id: string; name: string; start: string; end: string; rate: number };

export type DayStatus = "P" | "PL" | "LE" | "HD" | "A" | "MP" | "WO" | "PH" | "NS" | "NC" | "SL" | "CL" | "UL";
// NS = no shift assigned yet, so the engine can't judge the day. NC = no class scheduled (per-class instructors).
// SL / CL = approved sick or casual leave (paid). UL = leave taken during probation (unpaid).

export type Segment = { start: number; end: number };

export type SegmentResult = {
  segment: Segment;
  punches: number[]; // merged punches assigned to this half
  in: number | null;
  out: number | null;
  insideMin: number;
  graceMin: number; // minutes late/early within the grace, credited towards full-day hours
  lateMin: number; // > 0 only when it is a strike
  earlyMin: number; // > 0 only when it is a strike
};

export type DayResult = {
  date: ISODate;
  status: DayStatus;
  insideMin: number;
  segments: SegmentResult[];
  lateStrikes: number[]; // minutes late, one entry per strike (split shifts can have two)
  earlyStrikes: number[];
  workedOnOff: boolean; // punched on a weekly off or public holiday
  reason: string;
};

export const MERGE_WINDOW_MIN = 3;

export function segmentsOf(shift: ShiftTemplate): Segment[] {
  const segs: Segment[] = [{ start: timeToMinutes(shift.seg1_start), end: timeToMinutes(shift.seg1_end) }];
  if (shift.kind === "split" && shift.seg2_start && shift.seg2_end) {
    segs.push({ start: timeToMinutes(shift.seg2_start), end: timeToMinutes(shift.seg2_end) });
  }
  return segs;
}

/** Sorts punches (minute of day) and drops any within `window` minutes of the previous kept one. */
export function mergePunches(minutes: number[], window = MERGE_WINDOW_MIN): number[] {
  const sorted = [...minutes].sort((a, b) => a - b);
  const out: number[] = [];
  for (const m of sorted) {
    if (out.length === 0 || m - out[out.length - 1] > window) out.push(m);
  }
  return out;
}

function overlap(a1: number, a2: number, b1: number, b2: number): number {
  return Math.max(0, Math.min(a2, b2) - Math.max(a1, b1));
}

/** Assigns each punch to its block (boundaries = midpoints of the breaks). Blocks must be in time order. */
function assignToSegments(punches: number[], segs: Segment[]): number[][] {
  const out: number[][] = segs.map(() => []);
  for (const p of punches) {
    let i = 0;
    while (i < segs.length - 1 && p >= (segs[i].end + segs[i + 1].start) / 2) i++;
    out[i].push(p);
  }
  return out;
}

export type EvaluateInput = {
  date: ISODate;
  punches: number[]; // minute of day, IST
  shift: ShiftTemplate | null;
  isWeeklyOff?: boolean;
  isHoliday?: boolean;
};

/** On a short shift, lateness up to this many minutes is a late strike rather than a half day. */
export const SHORT_SHIFT_LATE_MAX = 60;

export function evaluateDay({ date, punches, shift, isWeeklyOff, isHoliday }: EvaluateInput): DayResult {
  const merged = mergePunches(punches);
  const base = { date, insideMin: 0, segments: [], lateStrikes: [], earlyStrikes: [] };

  if (isHoliday || isWeeklyOff) {
    return {
      ...base,
      status: isHoliday ? "PH" : "WO",
      workedOnOff: merged.length >= 2,
      reason: merged.length >= 2
        ? `Worked on ${isHoliday ? "a holiday" : "a weekly off"}: check for extra day's pay`
        : isHoliday ? "Public holiday" : "Weekly off",
    };
  }
  if (!shift) {
    return { ...base, status: "NS", workedOnOff: false, reason: "No shift assigned" };
  }

  const segs = segmentsOf(shift);
  const lateGrace = shift.late_grace_min ?? 15;
  const earlyGrace = shift.early_grace_min ?? 10;
  const shiftLen = segs.reduce((s, g) => s + (g.end - g.start), 0);
  // A shift shorter than 6 h can't need 6 h inside it, so cap the thresholds at the shift length.
  const fullDay = Math.min(shift.full_day_min ?? 360, shiftLen);
  const halfDay = Math.min(shift.half_day_min ?? 180, fullDay);
  const shortShift = shiftLen <= (shift.full_day_min ?? 360);

  const groups = assignToSegments(merged, segs);
  const segments: SegmentResult[] = segs.map((segment, i) => {
    const ps = groups[i];
    const inT = ps.length >= 1 ? ps[0] : null;
    const outT = ps.length >= 2 ? ps[ps.length - 1] : null;
    const insideMin = inT !== null && outT !== null ? overlap(inT, outT, segment.start, segment.end) : 0;
    const late = inT !== null && inT - segment.start >= lateGrace ? inT - segment.start : 0;
    const early = outT !== null && segment.end - outT >= earlyGrace ? segment.end - outT : 0;
    // Lateness or early leaving within the grace isn't held against the hours.
    const graceMin = insideMin > 0
      ? (inT !== null && (late === 0 || (shortShift && late <= SHORT_SHIFT_LATE_MAX)) ? Math.max(0, inT - segment.start) : 0)
        + (outT !== null && early === 0 ? Math.max(0, segment.end - outT) : 0)
      : 0;
    return { segment, punches: ps, in: inT, out: outT, insideMin, graceMin, lateMin: late, earlyMin: early };
  });

  const insideMin = segments.reduce((s, r) => s + r.insideMin, 0);
  const creditedMin = Math.min(shiftLen, insideMin + segments.reduce((s, r) => s + r.graceMin, 0));
  const result = (status: DayStatus, reason: string, strikes = false): DayResult => ({
    date,
    status,
    insideMin,
    segments,
    lateStrikes: strikes ? segments.filter((s) => s.lateMin > 0).map((s) => s.lateMin) : [],
    earlyStrikes: strikes ? segments.filter((s) => s.earlyMin > 0).map((s) => s.earlyMin) : [],
    workedOnOff: false,
    reason,
  });

  if (merged.length === 0) return result("A", "No punches");

  const single = segments.find((s) => s.punches.length === 1);
  if (single) {
    const half = segments.length > 1 ? (segments.indexOf(single) === 0 ? "first half" : "second half") : "shift";
    return result("MP", `Only one punch in the ${half}: needs a correction`);
  }

  const attended = segments.filter((s) => s.insideMin > 0);
  if (shift.session_based) {
    if (attended.length === 0) return result("A", "No session attended");
    if (attended.length < segments.length) return result("HD", `Attended ${attended.length} of ${segments.length} sessions`);
  } else if (segments.length > 1 && attended.length === 1) {
    return result("HD", "Missed one half of the split shift");
  }
  if (!shift.session_based && creditedMin < halfDay) return result("A", `Only ${fmtDur(insideMin)} inside shift (under ${fmtDur(halfDay)})`);
  if (!shift.session_based && creditedMin < fullDay) return result("HD", `${fmtDur(insideMin)} inside shift (under ${fmtDur(fullDay)})`);

  const lateTotal = segments.reduce((s, r) => s + r.lateMin, 0);
  const earlyTotal = segments.reduce((s, r) => s + r.earlyMin, 0);
  if (lateTotal > 0) return result("PL", `In ${lateTotal} min late`, true);
  if (earlyTotal > 0) return result("LE", `Out ${earlyTotal} min early`, true);
  return result("P", `${fmtDur(insideMin)} inside shift`);
}

export type ClassResult = { slot: ClassSlot; in: number | null; out: number | null; attended: boolean; lateMin: number; earlyMin: number };
export type ClassDayResult = DayResult & { classes: ClassResult[]; classPay: number };

const CLASS_GRACE = { late: 15, early: 10 };

/** A per-class instructor's day: which of the day's classes were taken, and what they earn. */
export function evaluateClassDay({ date, punches, classes }: { date: ISODate; punches: number[]; classes: ClassSlot[] }): ClassDayResult {
  const merged = mergePunches(punches);
  const slots = [...classes].sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start));
  const empty = { date, insideMin: 0, segments: [], lateStrikes: [], earlyStrikes: [], workedOnOff: false, classes: [], classPay: 0 };
  if (slots.length === 0) {
    return { ...empty, status: "NC", reason: merged.length ? "Punched, but no class is scheduled today" : "No class scheduled" };
  }
  const segs = slots.map((c) => ({ start: timeToMinutes(c.start), end: timeToMinutes(c.end) }));
  const groups = assignToSegments(merged, segs);
  const segments: SegmentResult[] = [];
  const results: ClassResult[] = slots.map((slot, i) => {
    const seg = segs[i];
    const ps = groups[i];
    const inT = ps.length >= 1 ? ps[0] : null;
    const outT = ps.length >= 2 ? ps[ps.length - 1] : null;
    const inside = inT !== null && outT !== null ? overlap(inT, outT, seg.start, seg.end) : 0;
    const attended = inside * 2 >= seg.end - seg.start;
    const late = attended && inT! - seg.start >= CLASS_GRACE.late ? inT! - seg.start : 0;
    const early = attended && seg.end - outT! >= CLASS_GRACE.early ? seg.end - outT! : 0;
    segments.push({ segment: seg, punches: ps, in: inT, out: outT, insideMin: inside, graceMin: 0, lateMin: late, earlyMin: early });
    return { slot, in: inT, out: outT, attended, lateMin: late, earlyMin: early };
  });
  const taken = results.filter((r) => r.attended);
  const single = results.find((r) => r.in !== null && r.out === null);
  const status: DayStatus = single ? "MP"
    : taken.length === 0 ? "A"
    : taken.length < results.length ? "HD"
    : taken.some((r) => r.lateMin > 0) ? "PL"
    : taken.some((r) => r.earlyMin > 0) ? "LE"
    : "P";
  const reason = single
    ? `Only one punch for ${single.slot.name}: needs a correction`
    : results.map((r) => `${r.slot.name} ${r.attended ? (r.lateMin ? `${r.lateMin} min late` : "taken") : "missed"}`).join(" · ");
  return {
    ...empty,
    status,
    reason,
    insideMin: segments.reduce((s, r) => s + r.insideMin, 0),
    segments,
    lateStrikes: taken.filter((r) => r.lateMin > 0).map((r) => r.lateMin),
    earlyStrikes: taken.filter((r) => r.earlyMin > 0).map((r) => r.earlyMin),
    classes: results,
    classPay: taken.reduce((s, r) => s + Number(r.slot.rate), 0),
  };
}

export function fmtDur(min: number): string {
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
}

export type StrikeLedgerEntry = {
  date: ISODate;
  kind: "late" | "early";
  strikeNo: number;
  minutes: number;
  deductedMin: number; // minutes deducted on this day
};

/**
 * Applies the 2-free-strikes rule across a salary cycle. Late and early are counted separately.
 * On the 3rd strike the minutes of strikes 1, 2 and 3 are deducted; every later strike in full.
 * Days must be in date order and belong to one cycle.
 */
export function strikeLedger(days: Pick<DayResult, "date" | "lateStrikes" | "earlyStrikes">[], freeStrikes = 2): StrikeLedgerEntry[] {
  const out: StrikeLedgerEntry[] = [];
  for (const kind of ["late", "early"] as const) {
    let count = 0;
    let held = 0; // minutes of the free strikes, deducted when the next one arrives
    for (const day of days) {
      for (const minutes of kind === "late" ? day.lateStrikes : day.earlyStrikes) {
        count += 1;
        let deductedMin = 0;
        if (count <= freeStrikes) held += minutes;
        else if (count === freeStrikes + 1) deductedMin = held + minutes;
        else deductedMin = minutes;
        out.push({ date: day.date, kind, strikeNo: count, minutes, deductedMin });
      }
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === "late" ? -1 : 1));
}

/** Per-minute rate = per-day salary / shift minutes. Only the final amount is rounded, to the paisa. */
export function strikeDeductionRupees(totalMinutes: number, perDaySalary: number, shiftMinutes: number): number {
  return Math.round(((totalMinutes * perDaySalary) / shiftMinutes) * 100) / 100;
}

export const STATUS_LABELS: Record<DayStatus, string> = {
  P: "Present",
  PL: "Late",
  LE: "Left early",
  HD: "Half day",
  A: "Absent",
  MP: "Missing punch",
  WO: "Weekly off",
  PH: "Public holiday",
  NS: "No shift",
  NC: "No class",
  SL: "Sick leave",
  CL: "Casual leave",
  UL: "Unpaid leave",
};

/** Paid-day value of a status. MP is held (0) until resolved. */
export function paidValue(status: DayStatus): number {
  switch (status) {
    case "P":
    case "PL":
    case "LE":
    case "PH":
    case "SL":
    case "CL":
      return 1;
    case "HD":
      return 0.5;
    default:
      return 0;
  }
}
