import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { cycleForDate, shiftCycle } from "@/lib/attendance/cycle";
import { formatDate, todayIST } from "@/lib/attendance/dates";
import { CL_NOTICE_WORKING_DAYS, LEAVE_NAMES, LEAVE_PER_MONTH, leaveBalances } from "@/lib/leave/rules";
import { bookedLeave, REQUEST_TONE, requestStatusLabel, type CorrectionRow, type LeaveRequestRow } from "@/lib/requests";
import { dutyRequests } from "@/lib/data";
import { DUTY_KIND_LABEL, DUTY_TONE, dutyDecider, dutyMarkText, dutyStatusLabel, dutyTimes, isDutyKind } from "@/lib/duty/rules";
import { ActionForm } from "@/components/ActionForm";
import { RequestActions } from "@/components/RequestActions";
import { EmptyState, Field, PageHeader, Pill } from "@/components/ui";
import { CorrectionFields } from "./CorrectionFields";
import { applyLeave, decideRequest, requestCorrection } from "./actions";

export const metadata = { title: "Leave" };

export default async function LeavePage({ searchParams }: PageProps<"/leave">) {
  const user = await getCurrentUser();
  if (!user.employeeId) redirect(user.role === "employee" ? "/login?error=no-access" : "/requests");
  const sp = await searchParams;
  const fixDate = typeof sp.fix === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.fix) ? sp.fix : null;

  const hrAdmin = user.actualRole === "hr_admin"; // their requests go straight to the Super Admin
  const fixKind = isDutyKind(sp.kind) ? sp.kind : undefined;

  const supabase = await createClient();
  const { data: emp } = await supabase.from("employees").select("id, branch_id, weekly_off, probation_end_date").eq("id", user.employeeId).single();
  if (!emp) redirect("/login?error=no-access");
  const today = todayIST();
  const cycle = cycleForDate(today);
  const [{ approved, waiting }, { data: leaves }, { data: fixes }, dutyAll] = await Promise.all([
    bookedLeave(emp),
    supabase.from("leave_requests").select("*").eq("employee_id", emp.id).order("from_date", { ascending: false }).limit(30),
    supabase.from("attendance_corrections").select("*").eq("employee_id", emp.id).order("work_date", { ascending: false }).limit(30),
    dutyRequests([emp.id], shiftCycle(cycle, -2).start, today),
  ]);
  const duty = [...dutyAll].reverse();
  // A rejected request can be asked again while its cycle is open, unless a newer one is there.
  const canAskAgain = (r: (typeof duty)[number]) => r.status === "rejected" && r.work_date >= cycle.start
    && !duty.some((o) => o.work_date === r.work_date && o.status !== "cancelled" && o.created_at > r.created_at);
  const balances = leaveBalances(today, emp.probation_end_date, approved, waiting);
  const onProbation = emp.probation_end_date && emp.probation_end_date > today;

  return (
    <div className="space-y-5">
      <PageHeader title="Leave" subtitle={`12 SL and 12 CL a year, up to ${LEAVE_PER_MONTH} of each a month`} />

      {onProbation && (
        <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-800">
          You&apos;re on probation until {formatDate(emp.probation_end_date!)}. Leave before then is unpaid; after it you get the full 12 SL and 12 CL.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3">
        {balances.map((b) => (
          <div key={b.type} className={`card ${b.type === "SL" ? "bg-gradient-to-br from-teal-50 to-white" : "bg-gradient-to-br from-cyan-50 to-white"}`}>
            <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{LEAVE_NAMES[b.type]}</p>
            <p className="mt-1 text-4xl font-extrabold tracking-tight">{b.left}<span className="text-base font-semibold text-slate-400"> / {b.entitled} left</span></p>
            <p className="mt-1 text-xs text-slate-500">
              {b.usedYear} used this year · {b.usedMonth} of {LEAVE_PER_MONTH} this month{b.waiting ? ` · ${b.waiting} waiting` : ""}
            </p>
          </div>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card">
          <h2 className="font-bold">Ask for leave</h2>
          <p className="text-xs text-slate-500">
            CL: at least {CL_NOTICE_WORKING_DAYS} working days ahead. SL: on the day or after, within this salary cycle. Sundays and holidays inside the dates don&apos;t count.
          </p>
          <ActionForm action={applyLeave} submit="Send request" className="mt-3 grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="employee_id" value={emp.id} />
            <Field label="Type">
              <select name="leave_type" className="input" defaultValue="CL">
                <option value="CL">Casual leave (CL)</option>
                <option value="SL">Sick leave (SL)</option>
              </select>
            </Field>
            <div className="hidden sm:block" />
            <Field label="From"><input type="date" name="from_date" min={cycle.start} className="input" required /></Field>
            <Field label="To"><input type="date" name="to_date" min={cycle.start} className="input" required /></Field>
            <div className="sm:col-span-2"><Field label="Reason"><input name="reason" className="input" placeholder="Family function, fever…" /></Field></div>
          </ActionForm>
        </section>

        <section className="card" id="fix">
          <h2 className="font-bold">Ask to fix a day</h2>
          <p className="text-xs text-slate-500">Forgot to punch, worked different timings, or were out on office work? Pick what happened.{hrAdmin && " Your requests go straight to the Super Admin."}</p>
          <ActionForm key={`${fixDate}${fixKind}`} action={requestCorrection} submit="Send request" className="mt-3 grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="employee_id" value={emp.id} />
            <CorrectionFields decider={hrAdmin ? "This goes to the Super Admin, who decides." : undefined} defaultKind={fixKind} defaultDate={fixDate ?? undefined} min={cycle.start} max={today} />
          </ActionForm>
        </section>
      </div>

      <section>
        <h2 className="mb-3 text-lg font-bold">Your requests</h2>
        {(leaves ?? []).length + (fixes ?? []).length + duty.length === 0 ? (
          <EmptyState title="No requests yet" />
        ) : (
          <ul className="space-y-2">
            {duty.map((r) => (
              <li key={r.id} className="card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">{formatDate(r.work_date)} · {DUTY_KIND_LABEL[r.kind]}{r.from_time && ` · ${dutyTimes(r)}`}</p>
                  <Pill tone={DUTY_TONE[r.status]}>{dutyStatusLabel(r.status, hrAdmin)}</Pill>
                </div>
                <p className="text-sm text-slate-500">{r.reason}</p>
                {r.decided_at && <p className="text-sm text-slate-500">Decision by {dutyDecider(r)}: {dutyMarkText(r)}</p>}
                {r.remarks && <p className="text-sm text-slate-500">Remarks: {r.remarks}</p>}
                {(r.status === "pending" || r.status === "referred") && (
                  <RequestActions action={decideRequest} table="duty" id={r.id} withNote={false} choices={[{ decision: "cancel", label: "Cancel request" }]} />
                )}
                {canAskAgain(r) && (
                  <Link href={`/leave?fix=${r.work_date}&kind=${r.kind}#fix`} className="mt-1 inline-block text-sm font-semibold text-brand-600">Ask again →</Link>
                )}
              </li>
            ))}
            {((leaves ?? []) as LeaveRequestRow[]).map((r) => (
              <li key={r.id} className="card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">{r.leave_type} · {formatDate(r.from_date)}{r.to_date !== r.from_date && ` to ${formatDate(r.to_date)}`}</p>
                  <Pill tone={REQUEST_TONE[r.status]}>{requestStatusLabel(r.status, hrAdmin)}</Pill>
                </div>
                {r.reason && <p className="text-sm text-slate-500">{r.reason}</p>}
                {r.recommend_note && <p className="text-sm text-slate-500">Manager: {r.recommend_note}</p>}
                {r.decision_note && <p className="text-sm text-slate-500">Comment: {r.decision_note}</p>}
                {(r.status === "pending" || r.status === "recommended") && (
                  <RequestActions action={decideRequest} table="leave" id={r.id} withNote={false} choices={[{ decision: "cancel", label: "Cancel request" }]} />
                )}
              </li>
            ))}
            {((fixes ?? []) as CorrectionRow[]).map((r) => (
              <li key={r.id} className="card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">Fix {formatDate(r.work_date)} · {r.kind === "punch" ? `add punch at ${r.punch_time?.slice(0, 5)}` : `mark ${r.set_status}`}</p>
                  <Pill tone={REQUEST_TONE[r.status]}>{requestStatusLabel(r.status, hrAdmin)}</Pill>
                </div>
                <p className="text-sm text-slate-500">{r.reason}</p>
                {r.recommend_note && <p className="text-sm text-slate-500">Manager: {r.recommend_note}</p>}
                {r.decision_note && <p className="text-sm text-slate-500">Comment: {r.decision_note}</p>}
                {(r.status === "pending" || r.status === "recommended") && (
                  <RequestActions action={decideRequest} table="correction" id={r.id} withNote={false} choices={[{ decision: "cancel", label: "Cancel request" }]} />
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm"><Link href={`/employees/${emp.id}`} className="font-semibold text-brand-600">See your attendance calendar →</Link></p>
      </section>
    </div>
  );
}
