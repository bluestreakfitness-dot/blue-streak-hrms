"use client";

import { useState } from "react";
import { ActionForm } from "./ActionForm";
import type { ActionState } from "./form";

type Mark = "" | "P" | "HD" | "PL" | "LE" | "A";

/** The branch manager's decision on a shift-change or official-duty request: approve or reject, the day's mark, and remarks. */
export function DutyDecisionForm({ action, id, start, submit = "Save decision" }: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  id: string;
  start: { decision: "approved" | "rejected"; mark: Mark; minutes: number | null; remarks: string };
  submit?: string;
}) {
  const [decision, setDecision] = useState(start.decision);
  const [mark, setMark] = useState<Mark>(start.mark);
  const [minutes, setMinutes] = useState(start.minutes ? String(start.minutes) : "");
  const [remarks, setRemarks] = useState(start.remarks);
  const rejecting = decision === "rejected";
  const pick = (d: typeof decision) => {
    setDecision(d);
    setMark(d === start.decision ? start.mark : d === "rejected" ? "" : start.mark === "A" ? "" : start.mark);
  };
  return (
    <ActionForm action={action} submit={submit} className="mt-3 grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="decision" value={decision} />
      <div className="flex gap-2 sm:col-span-2" role="group" aria-label="Decision">
        <button type="button" aria-pressed={!rejecting} onClick={() => pick("approved")}
          className={`flex-1 rounded-xl px-3 py-2 text-sm font-semibold ring-1 ${rejecting ? "bg-white text-slate-600 ring-slate-200" : "bg-emerald-600 text-white ring-emerald-600"}`}>Approve</button>
        <button type="button" aria-pressed={rejecting} onClick={() => pick("rejected")}
          className={`flex-1 rounded-xl px-3 py-2 text-sm font-semibold ring-1 ${rejecting ? "bg-rose-600 text-white ring-rose-600" : "bg-white text-slate-600 ring-slate-200"}`}>Reject</button>
      </div>
      <label className="block">
        <span className="label">Mark the day</span>
        <select name="mark" className="input" value={mark} onChange={(e) => setMark(e.target.value as Mark)} required={!rejecting}>
          <option value="">{rejecting ? "Leave it as per punches" : "Pick one"}</option>
          {!rejecting && <option value="P">Present</option>}
          <option value="HD">Half day</option>
          <option value="PL">Punched late</option>
          <option value="LE">Left early</option>
          {rejecting && <option value="A">Absent</option>}
        </select>
        {!rejecting && <span className="mt-1 block text-xs text-slate-500">For Absent, choose Reject.</span>}
      </label>
      {(mark === "PL" || mark === "LE") && (
        <label className="block">
          <span className="label">{mark === "PL" ? "Minutes late" : "Minutes early"}</span>
          <input type="number" name="minutes" min={1} max={720} value={minutes} onChange={(e) => setMinutes(e.target.value)} className="input" required />
          <span className="mt-1 block text-xs text-slate-500">Counts as a strike, like any other.</span>
        </label>
      )}
      <label className="block sm:col-span-2">
        <span className="label">Remarks{rejecting ? "" : " (optional)"}</span>
        <input name="remarks" className="input" maxLength={500} required={rejecting} value={remarks} onChange={(e) => setRemarks(e.target.value)}
          placeholder={rejecting ? "Why it's rejected" : "Shown on this date to the employee, HR and managers"} />
      </label>
    </ActionForm>
  );
}
