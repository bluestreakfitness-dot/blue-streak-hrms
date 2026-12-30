import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { addDays, formatDate, minutesToTime, todayIST, toIST, weekday } from "@/lib/attendance/dates";
import { evaluateClassDay, evaluateDay, STATUS_LABELS, type DayStatus, type ShiftTemplate } from "@/lib/attendance/engine";
import { dayAdjustments, instructorClasses, istRange, listBranches, pickBranch } from "@/lib/data";
import { adjustDay } from "@/lib/attendance/compute";
import { isPaidLeaveDay } from "@/lib/leave/rules";
import { isAdminRole } from "@/lib/roles";
import { DutyNotes } from "@/components/DutyNote";
import { EmptyState, PageHeader, StatusChip } from "@/components/ui";

export const metadata = { title: "Attendance" };

export default async function AttendancePage({ searchParams }: PageProps<"/attendance">) {
  const user = await requireRole("owner", "hr_admin", "branch_manager", "accounts");
  const sp = await searchParams;
  const branches = await listBranches();
  const visible = user.role === "owner" || user.branchIds.length === 0
    ? branches
    : branches.filter((b) => user.branchIds.includes(b.id));
  const branchId = await pickBranch(sp.branch, visible);
  const today = todayIST();
  const date = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : today;

  if (!branchId) return <EmptyState title="No branches you can see" />;

  const supabase = await createClient();
  const range = istRange(date, date);
  const [{ data: emps }, { data: punches }, { data: hol }] = await Promise.all([
    supabase.from("employees")
      .select("id, full_name, employee_code, weekly_off, date_of_joining, exit_date, probation_end_date, shift_template_id, shift_templates(*)")
      .eq("branch_id", branchId).neq("status", "exited").order("full_name"),
    supabase.from("employee_punches").select("employee_id, punched_at").eq("branch_id", branchId)
      .gte("punched_at", range.gte).lt("punched_at", range.lt).limit(10000),
    supabase.from("holidays").select("name").eq("branch_id", branchId).eq("holiday_date", date).maybeSingle(),
  ]);

  const ids = (emps ?? []).map((e) => e.id);
  const [classesByEmp, adj] = await Promise.all([instructorClasses(ids), dayAdjustments(ids, date, date)]);
  const byEmp = new Map<string, number[]>();
  for (const p of punches ?? []) {
    const list = byEmp.get(p.employee_id) ?? [];
    list.push(toIST(p.punched_at).minute);
    byEmp.set(p.employee_id, list);
  }
  const rows = (emps ?? [])
    .filter((e) => e.date_of_joining <= date && (!e.exit_date || e.exit_date >= date))
    .map((e) => {
      const ps = (byEmp.get(e.id) ?? []).sort((a, b) => a - b);
      const classes = classesByEmp.get(e.id);
      const raw = classes
        ? evaluateClassDay({ date, punches: ps, classes: classes.filter((c) => c.days.includes(weekday(date))) })
        : evaluateDay({
          date,
          punches: ps,
          shift: (e.shift_templates as unknown as ShiftTemplate | null) ?? null,
          isWeeklyOff: weekday(date) === e.weekly_off,
          isHoliday: Boolean(hol),
        });
      const leave = adj.leaves.get(e.id)?.get(date);
      const r = adjustDay(raw, adj.overrides.get(e.id)?.get(date),
        leave ? { type: leave, paid: isPaidLeaveDay(date, e.probation_end_date) } : undefined);
      const pending = date === today && !r.corrected && (r.status === "A" || r.status === "MP");
      return { e, ps, r, pending };
    });
  const counts = new Map<DayStatus, number>();
  for (const x of rows) if (!x.pending) counts.set(x.r.status, (counts.get(x.r.status) ?? 0) + 1);

  return (
    <>
      <PageHeader
        title="Attendance"
        subtitle={`${formatDate(date)}${hol ? ` · ${hol.name}` : ""}`}
        action={isAdminRole(user.role) && (
          <div className="flex gap-2">
            <Link href="/attendance/unknown" className="btn-secondary">Unlinked IDs</Link>
            <Link href="/attendance/import" className="btn-primary">⬆️ Import</Link>
          </div>
        )}
      />
      <form className="mb-4 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <select name="branch" defaultValue={branchId} className="input">
          {visible.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <input type="date" name="date" defaultValue={date} max={today} className="input" />
        <button className="btn-secondary">Show</button>
      </form>
      <div className="mb-4 flex items-center gap-2">
        <Link className="btn-secondary px-3" href={`?branch=${branchId}&date=${addDays(date, -1)}`}>‹ Previous day</Link>
        {date < today && <Link className="btn-secondary px-3" href={`?branch=${branchId}&date=${addDays(date, 1)}`}>Next day ›</Link>}
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {[...counts.entries()].map(([s, n]) => (
          <span key={s} className="flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-sm shadow-sm ring-1 ring-slate-200">
            <StatusChip status={s} /> {STATUS_LABELS[s]} <b>{n}</b>
          </span>
        ))}
      </div>

      {rows.length === 0 ? (
        <EmptyState title="No staff at this branch on this date" />
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Punches</th><th>Status</th><th className="hidden sm:table-cell">Why</th></tr></thead>
            <tbody>
              {rows.map(({ e, ps, r, pending }) => (
                <tr key={e.id}>
                  <td><Link href={`/employees/${e.id}`} className="font-semibold">{e.full_name}</Link>
                    <span className="block text-xs text-slate-500">{e.employee_code}</span>
                    <DutyNotes rows={adj.duty.get(e.id) ?? []} /></td>
                  <td className="text-slate-600">{ps.map(minutesToTime).join(" · ") || "—"}</td>
                  <td>{pending ? <span className="text-xs font-semibold text-slate-400">In progress</span> : <StatusChip status={r.status} />}</td>
                  <td className="hidden text-xs text-slate-500 sm:table-cell">{r.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
