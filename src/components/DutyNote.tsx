import { DUTY_KIND_LABEL, dutyDecider, dutyMarkText, dutyStatusLabel, dutyTimes, type DutyRow } from "@/lib/duty/rules";

/** What was asked and decided for a day, with the manager's remarks. Shown wherever that date is shown. */
export function DutyNotes({ rows, hrAdmin = false }: { rows: DutyRow[]; hrAdmin?: boolean }) {
  const live = rows.filter((r) => r.status !== "cancelled");
  if (live.length === 0) return null;
  return (
    <ul className="mt-1 space-y-1">
      {live.map((r) => (
        <li key={r.id} className="rounded-lg bg-slate-50 px-2 py-1 text-xs text-slate-600">
          <b>{DUTY_KIND_LABEL[r.kind]}</b>{r.from_time && ` (${dutyTimes(r)})`}: {dutyStatusLabel(r.status, hrAdmin)}
          {r.decided_at && `, ${dutyMarkText(r)} by ${dutyDecider(r)}`}
          <span className="block">Reason: {r.reason}</span>
          {r.remarks && <span className="block">Remarks: {r.remarks}</span>}
        </li>
      ))}
    </ul>
  );
}
