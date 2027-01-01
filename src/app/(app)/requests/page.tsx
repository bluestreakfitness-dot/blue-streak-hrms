import Link from "next/link";
import { requireRole, type CurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { cycleByName, cycleForDate, cycleLabel, shiftCycle } from "@/lib/attendance/cycle";
import { formatDate, minutesToTime, todayIST, toIST } from "@/lib/attendance/dates";
import { attendanceForEmployees, listBranches, pickBranch } from "@/lib/data";
import { leaveBalances, leaveDates } from "@/lib/leave/rules";
import { bookedLeave, REQUEST_STATUS_LABEL, REQUEST_TONE, type CorrectionRow, type LeaveRequestRow } from "@/lib/requests";
import { hrEmployeeIds, onlySuperAdmin } from "@/lib/hrOnly";
import { waitingScope } from "@/lib/requestCount";
import { isAdminRole } from "@/lib/roles";
import { RequestActions } from "@/components/RequestActions";
import { EmptyState, PageHeader, Pill, StatusChip } from "@/components/ui";
import { decideRequest } from "../leave/actions";
import { DutyAttended, DutyWaiting, type DutyWithEmp } from "./duty";

export const metadata = { title: "Requests" };

type Emp = { full_name: string; employee_code: string; branch_id: string; user_id: string | null; weekly_off: number; probation_end_date: string | null; branches: { name: string } | null };

const EMP_COLS = "employees!inner(full_name, employee_code, branch_id, user_id, weekly_off, probation_end_date, branches(name))";

function Who({ e, id }: { e: Emp; id: string }) {
  return (
    <p><Link href={`/employees/${id}`} className="font-bold">{e.full_name}</Link>
      <span className="text-sm text-slate-500"> · {e.employee_code} · {e.branches?.name}</span></p>
  );
}

function fixText(r: CorrectionRow) {
  return r.kind === "punch" ? `Add a punch at ${r.punch_time?.slice(0, 5)}` : `Mark the day ${r.set_status}`;
}

function Tabs({ view, waiting }: { view: "waiting" | "attended"; waiting: number | null }) {
  const cls = (on: boolean) => `rounded-full px-4 py-1.5 text-sm font-semibold ${on ? "bg-slate-900 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`;
  return (
    <div className="flex gap-2">
      <Link href="/requests" className={cls(view === "waiting")}>Waiting{waiting !== null && ` · ${waiting}`}</Link>
      <Link href="/requests?view=attended" className={cls(view === "attended")}>Attended requests</Link>
    </div>
  );
}

export default async function RequestsPage({ searchParams }: PageProps<"/requests">) {
  const user = await requireRole("owner", "hr_admin", "branch_manager");
  const sp = await searchParams;
  if (sp.view === "attended") {
    return <Attended user={user} branchParam={typeof sp.branch === "string" ? sp.branch : undefined} cycleParam={typeof sp.cycle === "string" ? sp.cycle : undefined} />;
  }
  const admin = isAdminRole(user.role);
  const supabase = await createClient();
  const [{ steps: waitingFor, dutySteps, shows }, hrIds] = await Promise.all([waitingScope(), hrEmployeeIds()]);
  const [{ data: leaves }, { data: fixes }, { data: duty }] = await Promise.all([
    supabase.from("leave_requests").select(`*, ${EMP_COLS}`).in("status", waitingFor).order("from_date"),
    supabase.from("attendance_corrections").select(`*, ${EMP_COLS}`).in("status", waitingFor).order("work_date"),
    // Before its migration is run this returns nothing, and the section is simply empty.
    supabase.from("duty_requests").select(`*, ${EMP_COLS}`).in("status", dutySteps).order("work_date"),
  ]);
  const dutyRows = ((duty ?? []) as DutyWithEmp[]).filter(shows);
  // Nobody acts on their own requests, and only the Owner acts on HR Admins'.
  const leaveRows = ((leaves ?? []) as (LeaveRequestRow & { employees: Emp })[]).filter(shows);
  const fixRows = ((fixes ?? []) as (CorrectionRow & { employees: Emp })[]).filter(shows);

  // Leave balance next to each request.
  const today = todayIST();
  const balances = new Map<string, string>();
  await Promise.all([...new Set(leaveRows.map((r) => r.employee_id))].map(async (id) => {
    const e = leaveRows.find((r) => r.employee_id === id)!.employees;
    const booked = await bookedLeave({ id, branch_id: e.branch_id, weekly_off: e.weekly_off, probation_end_date: e.probation_end_date });
    const b = leaveBalances(today, e.probation_end_date, booked.approved, []);
    balances.set(id, b.map((x) => `${x.type} ${x.left} left (${x.usedMonth} this month)`).join(" · "));
  }));

  // For HR: which pending requests have a branch manager who should recommend them first.
  // (A branch with no manager login, or whose only manager is the person asking, comes straight to HR.)
  const managerKey = (e: Emp) => `${e.branch_id}|${e.user_id ?? ""}`;
  const hasManager = new Map<string, boolean>();
  if (admin) {
    const pending = [...leaveRows, ...fixRows].filter((r) => r.status === "pending");
    await Promise.all([...new Set(pending.map((r) => managerKey(r.employees)))].map(async (k) => {
      const r = pending.find((x) => managerKey(x.employees) === k)!;
      const { data } = await supabase.rpc("branch_has_manager", { b: r.employees.branch_id, but_not: r.employees.user_id });
      hasManager.set(k, data === true);
    }));
  }
  const fromHr = (r: { employee_id: string }) => hrIds.has(r.employee_id);
  const skipsManager = (r: { status: string; employees: Emp }) => admin && r.status === "pending" && hasManager.get(managerKey(r.employees)) === true;

  const actions = (r: { status: string; employees: Emp }) => admin
    ? [{ decision: "approve" as const, label: skipsManager(r) ? "Approve without manager" : "Approve", tone: "primary" as const }, { decision: "reject" as const, label: "Reject" }]
    : r.status === "pending" ? [{ decision: "recommend" as const, label: "Recommend", tone: "primary" as const }, { decision: "reject" as const, label: "Reject" }] : [];
  const notePlaceholder = (r: { status: string; employees: Emp }) => skipsManager(r) ? "Reason, needed to approve without the manager" : "Comment (optional)";
  const stage = (r: { employee_id: string; status: string; employees: Emp; recommend_note: string | null }) => fromHr(r)
    ? <Pill tone="amber">HR Admin, only you can decide</Pill>
    : r.status === "recommended"
    ? <Pill tone="blue">Recommended by manager</Pill>
    : !admin ? <Pill tone="amber">Waiting for you</Pill>
    : skipsManager(r) ? <Pill tone="amber">Waiting for branch manager</Pill>
    : <Pill tone="slate">No branch manager, comes to you</Pill>;
  const managerNote = (r: { recommend_note: string | null }) => r.recommend_note && <p className="text-sm text-slate-600">Manager: “{r.recommend_note}”</p>;

  return (
    <div className="space-y-6">
      <PageHeader title="Requests" subtitle={admin
        ? "Leave and attendance fixes: branch managers recommend, you approve. Shift changes and official duty: you refer, the branch manager decides."
        : "Leave and attendance fixes: you recommend, HR approves. Shift changes and official duty: HR refers them to you, and you decide."} />
      <Tabs view="waiting" waiting={leaveRows.length + fixRows.length + dutyRows.length} />

      <section>
        <h2 className="mb-3 text-lg font-bold">Leave <span className="text-slate-400">{leaveRows.length}</span></h2>
        {leaveRows.length === 0 ? <EmptyState title="No leave waiting 🎉" /> : (
          <ul className="space-y-3">
            {leaveRows.map((r) => {
              const n = leaveDates(r.from_date, r.to_date, r.employees.weekly_off).length;
              return (
                <li key={r.id} className="card">
                  <div className="flex flex-wrap items-start justify-between gap-2"><Who e={r.employees} id={r.employee_id} />{stage(r)}</div>
                  <p className="mt-1 font-semibold">
                    <StatusChip status={r.leave_type} /> {formatDate(r.from_date)}{r.to_date !== r.from_date && ` to ${formatDate(r.to_date)}`}
                    <span className="font-normal text-slate-500"> · {n} day{n === 1 ? "" : "s"}</span>
                  </p>
                  {r.reason && <p className="text-sm text-slate-600">“{r.reason}”</p>}
                  {managerNote(r)}
                  <p className="mt-1 text-xs text-slate-500">{balances.get(r.employee_id)}</p>
                  <RequestActions action={decideRequest} table="leave" id={r.id} choices={actions(r)} notePlaceholder={notePlaceholder(r)} />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold">Attendance fixes <span className="text-slate-400">{fixRows.length}</span></h2>
        {fixRows.length === 0 ? <EmptyState title="No fixes waiting" /> : (
          <ul className="space-y-3">
            {fixRows.map((r) => (
              <li key={r.id} className="card">
                <div className="flex flex-wrap items-start justify-between gap-2"><Who e={r.employees} id={r.employee_id} />{stage(r)}</div>
                <p className="mt-1 font-semibold">
                  <Link href={`/employees/${r.employee_id}?day=${r.work_date}#d-${r.work_date}`} className="underline decoration-slate-300">{formatDate(r.work_date)}</Link>
                  {" · "}{fixText(r)}
                </p>
                <p className="text-sm text-slate-600">“{r.reason}”</p>
                {managerNote(r)}
                <RequestActions action={decideRequest} table="correction" id={r.id} choices={actions(r)} notePlaceholder={notePlaceholder(r)} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <DutyWaiting rows={dutyRows} user={user} hrIds={hrIds} />

      {admin && <Exceptions branchParam={typeof sp.branch === "string" ? sp.branch : undefined} user={user} />}
    </div>
  );
}

function when(ts: string | null) {
  if (!ts) return "";
  const t = toIST(ts);
  return `${formatDate(t.date)}, ${minutesToTime(t.minute)}`;
}

/** Requests that were approved, rejected or cancelled, for one salary cycle (by the day asked for). */
async function Attended({ user, branchParam, cycleParam }: { user: CurrentUser; branchParam?: string; cycleParam?: string }) {
  const supabase = await createClient();
  const branches = (await listBranches()).filter((b) => user.role === "owner" || user.branchIds.length === 0 || user.branchIds.includes(b.id));
  const branchId = branches.some((b) => b.id === branchParam) ? branchParam : undefined;
  const m = /^(\d{4})-(\d{2})$/.exec(cycleParam ?? "");
  const cycle = m ? cycleByName(Number(m[1]), Number(m[2])) : cycleForDate(todayIST());
  const cycleKey = (c: typeof cycle) => `${c.year}-${String(c.month).padStart(2, "0")}`;
  const done = ["approved", "rejected", "cancelled"];

  let leaveQ = supabase.from("leave_requests").select(`*, ${EMP_COLS}`).in("status", done)
    .lte("from_date", cycle.end).gte("to_date", cycle.start).order("from_date", { ascending: false });
  let fixQ = supabase.from("attendance_corrections").select(`*, ${EMP_COLS}`).in("status", done)
    .gte("work_date", cycle.start).lte("work_date", cycle.end).order("work_date", { ascending: false });
  let dutyQ = supabase.from("duty_requests").select(`*, ${EMP_COLS}`).in("status", done)
    .gte("work_date", cycle.start).lte("work_date", cycle.end).order("work_date", { ascending: false }).order("created_at", { ascending: false });
  if (branchId) {
    dutyQ = dutyQ.eq("employees.branch_id", branchId);
    leaveQ = leaveQ.eq("employees.branch_id", branchId);
    fixQ = fixQ.eq("employees.branch_id", branchId);
  }
  const [{ data: leaves }, { data: fixes }, { data: duty }] = await Promise.all([leaveQ, fixQ, dutyQ]);
  const dutyRows = (duty ?? []) as DutyWithEmp[];
  const leaveRows = (leaves ?? []) as (LeaveRequestRow & { employees: Emp })[];
  const fixRows = (fixes ?? []) as (CorrectionRow & { employees: Emp })[];

  const ids = [...new Set([...[...leaveRows, ...fixRows].flatMap((r) => [r.recommended_by, r.decided_by]),
    ...dutyRows.flatMap((r) => [r.referred_by, r.decided_by])].filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data } = await supabase.rpc("request_people", { ids });
    for (const p of (data ?? []) as { user_id: string; name: string }[]) names.set(p.user_id, p.name);
  }
  const name = (id: string | null) => (id && names.get(id)) || "Someone";
  const verb = { approved: "Approved", rejected: "Rejected", cancelled: "Cancelled" } as Record<string, string>;

  const trail = (r: LeaveRequestRow | CorrectionRow) => (
    <div className="mt-2 space-y-0.5 border-t border-slate-100 pt-2 text-sm text-slate-600">
      {r.recommended_by && (
        <p>Recommended by <b>{name(r.recommended_by)}</b> · {when(r.recommended_at)}{r.recommend_note && <> · “{r.recommend_note}”</>}</p>
      )}
      {r.decided_by && (
        <p>{verb[r.status]} by <b>{name(r.decided_by)}</b> · {when(r.decided_at)}{r.decision_note && <> · “{r.decision_note}”</>}</p>
      )}
      {!r.recommended_by && r.status === "approved" && !r.skipped_manager && <p className="text-xs text-slate-400">Decided by HR directly.</p>}
    </div>
  );
  const badges = (r: LeaveRequestRow | CorrectionRow) => (
    <div className="flex flex-wrap gap-1">
      {r.skipped_manager && <Pill tone="amber">Approved without manager</Pill>}
      <Pill tone={REQUEST_TONE[r.status]}>{REQUEST_STATUS_LABEL[r.status]}</Pill>
    </div>
  );
  const link = (c: typeof cycle) => `/requests?view=attended&cycle=${cycleKey(c)}${branchId ? `&branch=${branchId}` : ""}`;

  return (
    <div className="space-y-6">
      <PageHeader title="Requests" subtitle="Requests that have been approved, rejected or cancelled." />
      <Tabs view="attended" waiting={null} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={link(shiftCycle(cycle, -1))} className="btn-secondary" aria-label="Previous cycle">←</Link>
          <p className="text-sm font-semibold">{cycleLabel(cycle)}</p>
          <Link href={link(shiftCycle(cycle, 1))} className="btn-secondary" aria-label="Next cycle">→</Link>
        </div>
        {branches.length > 1 && (
          <form className="flex gap-2">
            <input type="hidden" name="view" value="attended" />
            <input type="hidden" name="cycle" value={cycleKey(cycle)} />
            <select name="branch" defaultValue={branchId ?? ""} className="input">
              <option value="">All branches</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <button className="btn-secondary">Show</button>
          </form>
        )}
      </div>

      <section>
        <h2 className="mb-3 text-lg font-bold">Leave <span className="text-slate-400">{leaveRows.length}</span></h2>
        {leaveRows.length === 0 ? <EmptyState title="No attended leave in this cycle" /> : (
          <ul className="space-y-3">
            {leaveRows.map((r) => {
              const n = leaveDates(r.from_date, r.to_date, r.employees.weekly_off).length;
              return (
                <li key={r.id} className="card">
                  <div className="flex flex-wrap items-start justify-between gap-2"><Who e={r.employees} id={r.employee_id} />{badges(r)}</div>
                  <p className="mt-1 font-semibold">
                    <StatusChip status={r.leave_type} /> {formatDate(r.from_date)}{r.to_date !== r.from_date && ` to ${formatDate(r.to_date)}`}
                    <span className="font-normal text-slate-500"> · {n} day{n === 1 ? "" : "s"}</span>
                  </p>
                  {r.reason && <p className="text-sm text-slate-600">“{r.reason}”</p>}
                  {trail(r)}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold">Attendance fixes <span className="text-slate-400">{fixRows.length}</span></h2>
        {fixRows.length === 0 ? <EmptyState title="No attended fixes in this cycle" /> : (
          <ul className="space-y-3">
            {fixRows.map((r) => (
              <li key={r.id} className="card">
                <div className="flex flex-wrap items-start justify-between gap-2"><Who e={r.employees} id={r.employee_id} />{badges(r)}</div>
                <p className="mt-1 font-semibold">
                  <Link href={`/employees/${r.employee_id}?day=${r.work_date}#d-${r.work_date}`} className="underline decoration-slate-300">{formatDate(r.work_date)}</Link>
                  {" · "}{fixText(r)}
                </p>
                <p className="text-sm text-slate-600">“{r.reason}”</p>
                {trail(r)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <DutyAttended rows={dutyRows} user={user} name={name} when={when} />
    </div>
  );
}

/** Days that need HR before payroll: missing punches and unconfirmed work on off days, this cycle. */
async function Exceptions({ branchParam, user }: { branchParam?: string; user: CurrentUser }) {
  const branches = (await listBranches()).filter((b) => user.role === "owner" || user.branchIds.length === 0 || user.branchIds.includes(b.id));
  const branchId = await pickBranch(branchParam, branches);
  const supabase = await createClient();
  if (!branchId) return null;
  const cycle = cycleForDate(todayIST());
  const { data: emps } = await supabase.from("employees")
    .select("id, full_name, employee_code, branch_id, date_of_joining, exit_date, weekly_off, shift_template_id, probation_end_date")
    .eq("branch_id", branchId).neq("status", "exited").order("full_name");
  const att = await attendanceForEmployees(emps ?? [], cycle.start, cycle.end);
  const locked = new Set((await Promise.all((emps ?? []).map(async (e) => ((await onlySuperAdmin(user, e.id)) ? e.id : null)))).filter(Boolean));
  const items = (emps ?? []).flatMap((e) => {
    const days = (att.get(e.id)?.days ?? []).filter((d) => !d.pending);
    const noShift = days.find((d) => d.status === "NS"); // one row is enough
    return [...(noShift ? [noShift] : []), ...days.filter((d) => d.status === "MP" || d.workedOnOff)].map((d) => ({ e, d }));
  });
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">Needs a look before payroll <span className="text-slate-400">{items.length}</span></h2>
          <p className="text-sm text-slate-500">{cycleLabel(cycle)}</p>
        </div>
        <form className="flex gap-2">
          <select name="branch" defaultValue={branchId} className="input">
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <button className="btn-secondary">Show</button>
        </form>
      </div>
      {items.length === 0 ? <EmptyState title="Nothing to fix at this branch">Every day so far is settled.</EmptyState> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Person</th><th>Day</th><th>Punches</th><th>What to do</th></tr></thead>
            <tbody>
              {items.map(({ e, d }) => (
                <tr key={`${e.id}${d.date}`}>
                  <td><Link href={`/employees/${e.id}`} className="font-semibold">{e.full_name}</Link><span className="block text-xs text-slate-500">{e.employee_code}</span></td>
                  <td className="whitespace-nowrap">{formatDate(d.date)} <StatusChip status={d.status} /></td>
                  <td className="text-slate-600">{d.punchTimes.map(minutesToTime).join(" · ") || "—"}</td>
                  <td>
                    {locked.has(e.id) ? <span className="text-sm text-slate-500">Only the Super Admin can fix this</span> : <Link href={d.status === "NS" ? `/employees/${e.id}/edit` : `/employees/${e.id}?day=${d.date}#d-${d.date}`} className="text-sm font-semibold text-brand-600">
                      {d.status === "MP" ? "Add the missing punch" : d.status === "NS" ? "Assign a shift" : "Confirm the extra day"} →
                    </Link>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
