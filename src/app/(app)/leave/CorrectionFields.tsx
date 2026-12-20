"use client";

import { useState } from "react";

/** Date, what to fix (a missing punch, or the whole day's status) and why. */
export function CorrectionFields({ defaultDate, fixedDate, min, max, hr = false }: {
  defaultDate?: string;
  /** Fixing a known day: the date isn't asked for. */
  fixedDate?: string;
  min?: string;
  max?: string;
  hr?: boolean;
}) {
  const [kind, setKind] = useState<"punch" | "status">("punch");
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
        <select name="kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as "punch" | "status")}>
          <option value="punch">A punch is missing</option>
          <option value="status">{hr ? "Set the day's status" : "Something else (e.g. on duty outside)"}</option>
        </select>
      </label>
      {kind === "punch" ? (
        <label className="block">
          <span className="label">Time of the missing punch</span>
          <input type="time" name="punch_time" className="input" required />
        </label>
      ) : (
        <label className="block">
          <span className="label">{hr ? "Set the day to" : "The day should be"}</span>
          <select name="set_status" className="input" defaultValue="P">
            <option value="P">Present (full day)</option>
            <option value="HD">Half day</option>
            <option value="A">Absent</option>
          </select>
          <span className="mt-1 block text-xs text-slate-500">On a Sunday or holiday, Present means an extra day&apos;s pay for working it.</span>
        </label>
      )}
      <label className="block">
        <span className="label">Reason</span>
        <input name="reason" className="input" placeholder={hr ? "Device was down, on duty at another branch…" : "Forgot to punch out at 9 pm…"} required minLength={3} />
      </label>
    </>
  );
}
