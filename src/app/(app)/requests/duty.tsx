import type { ReactNode } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import type { CurrentUser } from "@/lib/auth";
import { formatDate, minutesToTime, toIST } from "@/lib/attendance/dates";
import { istRange } from "@/lib/data";
import { DUTY_KIND_LABEL, DUTY_STATUS_LABEL, DUTY_TONE, checkAgainstPunches, dutyMarkText, dutyTimes, latestDecisions, suggestedMark, type DutyRow } from "@/lib/duty/rules";
import { hrEmployeeIds } from "@/lib/hrOnly";
import { isAdminRole } from "@/lib/roles";
import { DutyDecisionForm } from "@/components/DutyDecisionForm";
import { RequestActions } from "@/components/RequestActions";
import { EmptyState, Pill } from "@/components/ui";
import { decideDuty, decideRequest } from "../leave/actions";

type Emp = { full_name: string; employee_code: string; branch_id: string; user_id: string | null; branches: { name: string } | null };
export type DutyWithEmp = DutyRow & { employees: Emp };

const managerKey = (e: Emp) => `${e.branch_id}|${e.user_id ?? ""}`;

/** Which rows have a branch manager who could decide them (the person asking doesn't count). */
export async function managersFor(rows: { employees: Emp }[]): Promise<(e: Emp) => boolean> {
  const supabase = await createClient();
  const has = new Map<string, boolean>();
  const byKey = new Map(rows.map((r) => [managerKey(r.employees), r.employees]));
  await Promise.all([...byKey].map(async ([k, e]) => {
    const { data } = await supabase.rpc("branch_has_manager", { b: e.branch_id, but_not: e.user_id });
    has.set(k, data === true);
  }));
  return (e) => has.get(managerKey(e)) === true;
}

/** Same rule as the database: the Owner always (and alone for HR Admins), the branch manager, or HR where there is no manager. Never your own. */
function mayDecide(user: CurrentUser, r: DutyWithEmp, hasManager: (e: Emp) => boolean, hrIds: Set<string>) {
  if (user.role === "owner") return true;
  if (hrIds.has(r.employee_id) || r.employee_id === user.employeeId || r.decided_role === "owner") return false;
  return user.role === "branch_manager" ? r.status !== "pending" : isAdminRole(user.role) && !hasManager(r.employees);
}

function Head({ r, children }: { r: DutyWithEmp; children: ReactNode }) {
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p><Link href={`/employees/${r.employee_id}`} className="font-bold">{r.employees.full_name}</Link>
          <span className="text-sm text-slate-500"> · {r.employees.employee_code} · {r.employees.branches?.name}</span></p>
        {children}
      </div>
      <p className="mt-1 font-semibold">
        <Link href={`/employees/${r.employee_id}?day=${r.work_date}#d-${r.work_date}`} className="underline decoration-slate-300">{formatDate(r.work_date)}</Link>
        {" · "}{DUTY_KIND_LABEL[r.kind]}{r.from_time && ` · ${dutyTimes(r)}`}
      </p>
      <p className="text-sm text-slate-600">“{r.reason}”</p>
    </>
  );
}

/** Requests waiting for HR to refer, or for the branch manager to decide. */
export async function DutyWaiting({ rows, user, hrIds }: { rows: DutyWithEmp[]; user: CurrentUser; hrIds: Set<string> }) {
  const admin = isAdminRole(user.role);
  const supabase = await createClient();
  const [hasManager, punches] = await Promise.all([
    managersFor(rows),
    Promise.all(rows.map(async (r) => {
      const range = istRange(r.work_date, r.work_date);
      const { data } = await supabase.from("employee_punches").select("punched_at").eq("employee_id", r.employee_id)
        .gte("punched_at", range.gte).lt("punched_at", range.lt).order("punched_at");
      return (data ?? []).map((p) => toIST(p.punched_at).minute);
    })),
  ]);
  return (
    <section>
      <h2 className="text-lg font-bold">Shift changes and official duty <span className="text-slate-400">{rows.length}</span></h2>
      <p className="mb-3 text-sm text-slate-500">HR refers these to the branch manager, who decides and marks the day.</p>
      {rows.length === 0 ? <EmptyState title="None waiting" /> : (
        <ul className="space-y-3">
          {rows.map((r, i) => {
            const managed = hasManager(r.employees) && !hrIds.has(r.employee_id);
            const check = checkAgainstPunches(r, punches[i]);
            const s = suggestedMark(r, check);
            const form = <DutyDecisionForm action={decideDuty} id={r.id} start={{ decision: "approved", mark: s.mark, minutes: s.minutes, remarks: "" }} />;
            const decide = mayDecide(user, r, hasManager, hrIds);
            const refer = admin && managed && r.status === "pending";
            return (
              <li key={r.id} className="card">
                <Head r={r}>
                  {hrIds.has(r.employee_id) ? <Pill tone="amber">HR Admin, only you can decide</Pill>
                    : decide && !admin ? <Pill tone="amber">Waiting for you</Pill>
                    : admin && !managed ? <Pill tone="slate">No branch manager, comes to you</Pill>
                    : <Pill tone={DUTY_TONE[r.status]}>{DUTY_STATUS_LABEL[r.status]}</Pill>}
                </Head>
                {r.refer_note && <p className="text-sm text-slate-600">HR: “{r.refer_note}”</p>}
                <p className="mt-1 text-xs text-slate-500">
                  Punches that day: {punches[i].map(minutesToTime).join(" · ") || "none"}
                  {check && ` · Against the changed timings: ${check.reason}`}
                </p>
                {refer && (
                  <RequestActions action={decideRequest} table="duty" id={r.id} notePlaceholder="Note for the manager (optional)"
                    choices={[{ decision: "refer", label: "Refer to branch manager", tone: "primary" }]} />
                )}
                {decide && (admin && managed
                  ? <details className="mt-2"><summary className="cursor-pointer text-sm font-semibold text-brand-600">Decide it yourself</summary>{form}</details>
                  : form)}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Decided and cancelled requests of a cycle. The manager can change a decision here. */
export async function DutyAttended({ rows, user, name, when }: {
  rows: DutyWithEmp[]; user: CurrentUser; name: (id: string | null) => string; when: (ts: string | null) => string;
}) {
  const [hasManager, hrIds] = await Promise.all([managersFor(rows), hrEmployeeIds()]);
  const latest = new Set([...new Set(rows.map((r) => r.employee_id))]
    .flatMap((id) => [...latestDecisions(rows.filter((r) => r.employee_id === id)).values()].map((r) => r.id)));
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">Shift changes and official duty <span className="text-slate-400">{rows.length}</span></h2>
      {rows.length === 0 ? <EmptyState title="None attended in this cycle" /> : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id} className="card">
              <Head r={r}>
                <div className="flex flex-wrap gap-1">
                  {r.decision_edits > 0 && <Pill>Decision changed</Pill>}
                  <Pill tone={DUTY_TONE[r.status]}>{DUTY_STATUS_LABEL[r.status]}</Pill>
                </div>
              </Head>
              <div className="mt-2 space-y-0.5 border-t border-slate-100 pt-2 text-sm text-slate-600">
                {r.referred_by && <p>Referred by <b>{name(r.referred_by)}</b> · {when(r.referred_at)}{r.refer_note && <> · “{r.refer_note}”</>}</p>}
                {r.decided_by && <p>{DUTY_STATUS_LABEL[r.status]} by <b>{name(r.decided_by)}</b> · {when(r.decided_at)} · {dutyMarkText(r)}</p>}
                {r.remarks && <p>Remarks: “{r.remarks}”</p>}
              </div>
              {latest.has(r.id) && mayDecide(user, r, hasManager, hrIds) && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-sm font-semibold text-brand-600">Change decision</summary>
                  <DutyDecisionForm key={r.decided_at} action={decideDuty} id={r.id} submit="Save new decision"
                    start={{ decision: r.status as "approved" | "rejected", mark: r.mark ?? "", minutes: r.mark_minutes, remarks: r.remarks ?? "" }} />
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
