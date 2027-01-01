"use client";

import { useState } from "react";

type Kind = "punch" | "shift_change" | "official_duty" | "status";

/** Date, what to fix and why. Employees can also say their shift was changed or they were on official duty. */
export function CorrectionFields({ defaultDate, fixedDate, min, max, hr = false, defaultKind = "punch", decider = "HR refers this to your branch manager, who decides." }: {
  defaultDate?: string;
  /** Fixing a known day: the date isn't asked for. */
  fixedDate?: string;
  min?: string;
  max?: string;
  hr?: boolean;
  defaultKind?: Kind;
  /** Who decides a shift-change or official-duty request. */
  decider?: string;
}) {
  const [kind, setKind] = useState<Kind>(defaultKind);
  return (
    <>
      {fixedDate ? <input type="hidden" name="work_date" value={fixedDate} /> : (
        <label className="block">
          <span className="label">Day</span>
          <input type="date" name="work_date" defaultValue={defaultDate} min={min} max={max} className="input" required />
        </label>
      )}
      <label className="block">
        <span className="label">What&apos;s wrong</span>
        <select name="kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          <option value="punch">A punch is missing</option>
          {!hr && <option value="shift_change">Branch manager changed my shift timings</option>}
          {!hr && <option value="official_duty">I was on official duty outside the branch</option>}
          <option value="status">{hr ? "Set the day's status" : "Something else"}</option>
        </select>
      </label>
      {kind === "punch" ? (
        <label className="block">
          <span className="label">Time of the missing punch</span>
          <input type="time" name="punch_time" className="input" required />
        </label>
      ) : kind === "status" ? (
        <label className="block">
          <span className="label">{hr ? "Set the day to" : "The day should be"}</span>
          <select name="set_status" className="input" defaultValue="P">
            <option value="P">Present (full day)</option>
            <option value="HD">Half day</option>
            <option value="A">Absent</option>
          </select>
          <span className="mt-1 block text-xs text-slate-500">On a Sunday or holiday, Present means an extra day&apos;s pay for working it.</span>
        </label>
      ) : (
        <div>
          <span className="label">{kind === "shift_change" ? "Timings you were asked to work" : "Time spent on duty (optional)"}</span>
          <div className="flex items-center gap-2">
            <input type="time" name="from_time" aria-label="From" className="input" required={kind === "shift_change"} />
            <span className="text-sm text-slate-500">to</span>
            <input type="time" name="to_time" aria-label="To" className="input" required={kind === "shift_change"} />
          </div>
          <span className="mt-1 block text-xs text-slate-500">{decider}</span>
        </div>
      )}
      <label className="block">
        <span className="label">{kind === "official_duty" ? "Where you went and why" : "Reason"}</span>
        <input name="reason" className="input" placeholder={hr ? "Device was down, on duty at another branch…" : kind === "shift_change" ? "Asked to cover the evening batch…" : kind === "official_duty" ? "Event at the sports complex, bank work…" : "Forgot to punch out at 9 pm…"} required minLength={3} />
      </label>
    </>
  );
}
