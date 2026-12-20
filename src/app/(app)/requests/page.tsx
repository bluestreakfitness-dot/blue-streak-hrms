import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { cycleForDate, cycleLabel } from "@/lib/attendance/cycle";
import { formatDate, minutesToTime, todayIST } from "@/lib/attendance/dates";
import { attendanceForEmployees, listBranches } from "@/lib/data";
import { leaveBalances, leaveDates } from "@/lib/leave/rules";
import { bookedLeave, type CorrectionRow, type LeaveRequestRow } from "@/lib/requests";
import { isAdminRole } from "@/lib/roles";
import { RequestActions } from "@/components/RequestActions";
import { EmptyState, PageHeader, Pill, StatusChip } from "@/components/ui";
import { decideRequest } from "../leave/actions";

export const metadata = { title: "Requests" };

type Emp = { full_name: string; employee_code: string; branch_id: string; weekly_off: number; probation_end_date: string | null; branches: { name: string } | null };

export default async function RequestsPage({ searchParams }: PageProps<"/requests">) {
  const user = await requireRole("owner", "hr_admin", "branch_manager");
  const admin = isAdminRole(user.role);
  const sp = await searchParams;
  const supabase = await createClient();
  const waitingFor = admin ? ["pending", "recommended"] : ["pending"];
  const empCols = "employees(full_name, employee_code, branch_id, weekly_off, probation_end_date, branches(name))";
  const [{ data: leaves }, { data: fixes }] = await Promise.all([
    supabase.from("leave_requests").select(`*, ${empCols}`).in("status", waitingFor).order("from_date"),
    supabase.from("attendance_corrections").select(`*, ${empCols}`).in("status", waitingFor).order("work_date"),
  ]);
  // Branch managers can't act on their own requests.
  const leaveRows = ((leaves ?? []) as (LeaveRequestRow & { employees: Emp })[]).filter((r) => r.employee_id !== user.employeeId || user.role === "owner");
  const fixRows = ((fixes ?? []) as (CorrectionRow & { employees: Emp })[]).filter((r) => r.employee_id !== user.employeeId || user.role === "owner");

  // Leave balance next to each request.
  const today = todayIST();
  const balances = new Map<string, string>();
  await Promise.all([...new Set(leaveRows.map((r) => r.employee_id))].map(async (id) => {
    const e = leaveRows.find((r) => r.employee_id === id)!.employees;
    const booked = await bookedLeave({ id, branch_id: e.branch_id, weekly_off: e.weekly_off, probation_end_date: e.probation_end_date });
    const b = leaveBalances(today, e.probation_end_date, booked.approved, []);
    balances.set(id, b.map((x) => `${x.type} ${x.left} left (${x.usedMonth} this month)`).join(" · "));
  }));

  const actions = (status: string) => admin
    ? [{ decision: "approve" as const, label: "Approve", tone: "primary" as const }, { decision: "reject" as const, label: "Reject" }]
    : status === "pending" ? [{ decision: "recommend" as const, label: "Recommend", tone: "primary" as const }, { decision: "reject" as const, label: "Reject" }] : [];
  const stage = (r: { status: string }) => r.status === "recommended"
    ? <Pill tone="blue">Recommended by manager</Pill>
    : <Pill tone="amber">{admin ? "Manager hasn't seen it yet" : "Waiting for you"}</Pill>;
  const who = (e: Emp, id: string) => (
    <p><Link href={`/employees/${id}`} className="font-bold">{e.full_name}</Link>
      <span className="text-sm text-slate-500"> · {e.employee_code} · {e.branches?.name}</span></p>
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Requests" subtitle={admin
        ? "Leave and attendance fixes. Branch managers recommend; you give the final approval."
        : "Leave and attendance fixes from your branch. Recommend them, and HR gives the final approval."} />

      <section>
        <h2 className="mb-3 text-lg font-bold">Leave <span className="text-slate-400">{leaveRows.length}</span></h2>
        {leaveRows.length === 0 ? <EmptyState title="No leave waiting 🎉" /> : (
          <ul className="space-y-3">
            {leaveRows.map((r) => {
              const n = leaveDates(r.from_date, r.to_date, r.employees.weekly_off).length;
              return (
                <li key={r.id} className="card">
                  <div className="flex flex-wrap items-start justify-between gap-2">{who(r.employees, r.employee_id)}{stage(r)}</div>
                  <p className="mt-1 font-semibold">
                    <StatusChip status={r.leave_type} /> {formatDate(r.from_date)}{r.to_date !== r.from_date && ` to ${formatDate(r.to_date)}`}
                    <span className="font-normal text-slate-500"> · {n} day{n === 1 ? "" : "s"}</span>
                  </p>
                  {r.reason && <p className="text-sm text-slate-600">“{r.reason}”</p>}
                  <p className="mt-1 text-xs text-slate-500">{balances.get(r.employee_id)}</p>
                  <RequestActions action={decideRequest} table="leave" id={r.id} choices={actions(r.status)} />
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
                <div className="flex flex-wrap items-start justify-between gap-2">{who(r.employees, r.employee_id)}{stage(r)}</div>
                <p className="mt-1 font-semibold">
                  <Link href={`/employees/${r.employee_id}?day=${r.work_date}#d-${r.work_date}`} className="underline decoration-slate-300">{formatDate(r.work_date)}</Link>
                  {" · "}{r.kind === "punch" ? `Add a punch at ${r.punch_time?.slice(0, 5)}` : `Mark the day ${r.set_status}`}
                </p>
                <p className="text-sm text-slate-600">“{r.reason}”</p>
                <RequestActions action={decideRequest} table="correction" id={r.id} choices={actions(r.status)} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {admin && <Exceptions branchParam={typeof sp.branch === "string" ? sp.branch : undefined} user={user} />}
    </div>
  );
}

/** Days that need HR before payroll: missing punches and unconfirmed work on off days, this cycle. */
async function Exceptions({ branchParam, user }: { branchParam?: string; user: { role: string; branchIds: string[] } }) {
  const branches = (await listBranches()).filter((b) => user.role === "owner" || user.branchIds.length === 0 || user.branchIds.includes(b.id));
  const supabase = await createClient();
  // Default to the first branch that has staff.
  const { data: staffed } = branchParam ? { data: [] } : await supabase.from("employees").select("branch_id").neq("status", "exited").limit(1000);
  const withStaff = new Set((staffed ?? []).map((e) => e.branch_id as string));
  const branchId = branchParam && branches.some((b) => b.id === branchParam)
    ? branchParam
    : (branches.find((b) => withStaff.has(b.id)) ?? branches[0])?.id;
  if (!branchId) return null;
  const cycle = cycleForDate(todayIST());
  const { data: emps } = await supabase.from("employees")
    .select("id, full_name, employee_code, branch_id, date_of_joining, exit_date, weekly_off, shift_template_id, probation_end_date")
    .eq("branch_id", branchId).neq("status", "exited").order("full_name");
  const att = await attendanceForEmployees(emps ?? [], cycle.start, cycle.end);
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
                    <Link href={d.status === "NS" ? `/employees/${e.id}/edit` : `/employees/${e.id}?day=${d.date}#d-${d.date}`} className="text-sm font-semibold text-brand-600">
                      {d.status === "MP" ? "Add the missing punch" : d.status === "NS" ? "Assign a shift" : "Confirm the extra day"} →
                    </Link>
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
