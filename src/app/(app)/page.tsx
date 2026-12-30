import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { cycleForDate, cycleLabel } from "@/lib/attendance/cycle";
import { formatDate, hoursSince, minutesToTime, toIST, todayIST } from "@/lib/attendance/dates";
import { employeeAttendance } from "@/lib/data";
import { punchAlerts } from "@/lib/punchAlerts";
import { isAdminRole } from "@/lib/roles";
import { EmptyState, Pill, Stat, StatusChip } from "@/components/ui";
import { Community } from "@/components/Community";
import { PunchWarning } from "@/components/PunchWarning";

export default async function HomePage({ searchParams }: PageProps<"/">) {
  const user = await getCurrentUser();
  const { error } = await searchParams;
  const banner = error === "forbidden" && (
    <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">That page is only for HR and the Owner.</p>
  );
  if (user.role === "employee") {
    if (!user.employeeId) redirect("/login?error=no-access");
    return <>{banner}<EmployeeHome user={user} /></>;
  }
  return <>{banner}<StaffHome user={user} /></>;
}

function greeting() {
  const h = Math.floor(toIST(new Date()).minute / 60);
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

async function StaffHome({ user }: { user: CurrentUser }) {
  const supabase = await createClient();
  const today = todayIST();
  const cycle = cycleForDate(today);
  const [emps, unknown, health, pending, leaveWaiting, fixWaiting, dutyWaiting, punches] = await Promise.all([
    supabase.from("employees").select("branch_id, status").neq("status", "exited"),
    supabase.from("unknown_punches").select("branch_id, punch_count"),
    supabase.from("branch_punch_health").select("branch_id, name, last_punch_at").order("name"),
    user.role === "owner"
      ? supabase.from("salary_versions").select("id", { count: "exact", head: true }).eq("status", "pending")
      : Promise.resolve({ count: 0 }),
    supabase.from("leave_requests").select("id", { count: "exact", head: true })
      .in("status", isAdminRole(user.role) ? ["pending", "recommended"] : ["pending"]),
    supabase.from("attendance_corrections").select("id", { count: "exact", head: true })
      .in("status", isAdminRole(user.role) ? ["pending", "recommended"] : ["pending"]),
    supabase.from("duty_requests").select("id", { count: "exact", head: true })
      .in("status", isAdminRole(user.role) ? ["pending", "referred"] : ["referred"]),
    isAdminRole(user.role) ? punchAlerts() : null,
  ]);
  const silent = new Set(punches?.alerts.flatMap((a) => a.branches.map((b) => b.id)));
  const waitingRequests = user.role === "accounts" ? 0 : (leaveWaiting.count ?? 0) + (fixWaiting.count ?? 0) + (dutyWaiting.count ?? 0);
  const active = emps.data ?? [];
  const byBranch = new Map<string, number>();
  for (const e of active) byBranch.set(e.branch_id, (byBranch.get(e.branch_id) ?? 0) + 1);
  const unknownCodes = unknown.data?.length ?? 0;
  const visibleBranches = (health.data ?? []).filter((b) => user.role === "owner" || byBranch.has(b.branch_id) || user.branchIds.length === 0 || user.branchIds.includes(b.branch_id));

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-600 to-brand-800 p-6 text-white shadow-lg shadow-brand-700/20">
        <div aria-hidden className="absolute -top-10 -right-10 h-40 w-40 rounded-full bg-streak/25 blur-2xl" />
        <p className="text-sm text-brand-100">{greeting()},</p>
        <h1 className="text-2xl font-extrabold tracking-tight">{user.name.split(" ")[0]} 👋</h1>
        <p className="mt-2 text-sm text-brand-100">{cycleLabel(cycle)} · paid {formatDate(cycle.payDate)}</p>
      </section>

      {punches && <PunchWarning {...punches} />}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Stat label="Active people" value={active.length} hint={`${byBranch.size} ${byBranch.size === 1 ? "branch" : "branches"}`} />
        <Link href="/attendance/unknown" className="contents">
          <Stat label="Unlinked eSSL IDs" value={unknownCodes} accent={unknownCodes ? "text-fuchsia-700" : undefined}
            hint={unknownCodes ? "Tap to link them" : "All punches matched"} />
        </Link>
        {user.role === "owner" && (
          <Link href="/approvals" className="contents">
            <Stat label="Salary approvals" value={pending.count ?? 0} accent={pending.count ? "text-amber-600" : undefined} hint="Waiting for you" />
          </Link>
        )}
        {user.role !== "accounts" && (
          <Link href="/requests" className="contents">
            <Stat label="Requests" value={waitingRequests} accent={waitingRequests ? "text-amber-600" : undefined}
              hint={waitingRequests ? "Waiting for an answer" : "All caught up"} />
          </Link>
        )}
        <Stat label="Today" value={formatDate(today).replace(/ \d{4}$/, "")} hint="IST" />
      </div>

      <Community user={user} />

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold">Branches and device health</h2>
          <Link href="/attendance" className="text-sm font-semibold text-brand-600">Today's attendance →</Link>
        </div>
        {visibleBranches.length === 0 ? (
          <EmptyState title="No branches yet">Run the seed file from the README.</EmptyState>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {visibleBranches.map((b) => {
              const last = b.last_punch_at ? new Date(b.last_punch_at) : null;
              const hours = hoursSince(last);
              const tone = silent.has(b.branch_id) ? "red" : hours < 2 ? "green" : hours < 24 ? "amber" : "red";
              return (
                <div key={b.branch_id} className="card">
                  <p className="font-bold">{b.name}</p>
                  <p className="text-sm text-slate-500">{byBranch.get(b.branch_id) ?? 0} people</p>
                  <div className="mt-3">
                    <Pill tone={tone}>
                      {last ? `Last punch ${formatDate(toIST(last).date)} ${minutesToTime(toIST(last).minute)}` : "No punches yet"}
                    </Pill>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {isAdminRole(user.role) && (
        <section className="grid gap-3 sm:grid-cols-3">
          <Link href="/employees/new" className="card font-semibold hover:border-brand-300">➕ Add an employee</Link>
          <Link href="/attendance/import" className="card font-semibold hover:border-brand-300">⬆️ Import an eSSL file</Link>
          <Link href="/settings/shifts" className="card font-semibold hover:border-brand-300">🕒 Set up shifts</Link>
        </section>
      )}
    </div>
  );
}

async function EmployeeHome({ user }: { user: CurrentUser }) {
  const supabase = await createClient();
  const { data: emp } = await supabase.from("employees")
    .select("id, full_name, branch_id, date_of_joining, exit_date, weekly_off, shift_template_id, probation_end_date, branches(name)")
    .eq("id", user.employeeId!).single();
  if (!emp) redirect("/login?error=no-access");
  const today = todayIST();
  const cycle = cycleForDate(today);
  let loaded: Awaited<ReturnType<typeof employeeAttendance>>;
  try {
    loaded = await employeeAttendance(emp, cycle.start, cycle.end);
  } catch (e) {
    // Keep the rest of the home page working and say what failed (usually a database update not yet run).
    return (
      <div className="space-y-5">
        <p role="alert" className="rounded-2xl bg-rose-50 p-4 text-sm text-rose-800">
          Your attendance couldn&apos;t load right now. Please tell HR. Details: {(e as Error).message}
        </p>
        <Community user={user} />
      </div>
    );
  }
  const { days, summary } = loaded;
  const todayRow = days.find((d) => d.date === today);
  const streak = (() => {
    let n = 0;
    for (const d of [...days].reverse()) {
      if (d.pending) continue;
      if (d.status === "WO" || d.status === "PH" || d.status === "NC") continue;
      if (d.status === "P") n++;
      else break;
    }
    return n;
  })();

  return (
    <div className="space-y-5">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-600 to-brand-800 p-6 text-white">
        <div aria-hidden className="absolute -right-8 -bottom-10 h-40 w-40 rounded-full bg-streak/25 blur-2xl" />
        <p className="text-sm text-brand-100">{greeting()},</p>
        <h1 className="text-2xl font-extrabold">{emp.full_name.split(" ")[0]} 👋</h1>
        <div className="mt-4 inline-flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-2 text-lg font-bold backdrop-blur">
          {todayRow?.punchTimes.length
            ? `Punched in ${minutesToTime(todayRow.punchTimes[0])}`
            : "Not punched in yet"}
        </div>
        {streak > 0 && <p className="mt-3 text-sm font-semibold">🔥 {streak}-day on-time streak</p>}
      </section>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Paid days so far" value={summary.paidDays} hint={cycle.name} />
        <Stat label="Late strikes" value={`${summary.lateStrikes}/2`} hint="Free strikes this cycle"
          accent={summary.lateStrikes >= 2 ? "text-rose-600" : undefined} />
        <Stat label="Early strikes" value={`${summary.earlyStrikes}/2`} hint="Free strikes this cycle"
          accent={summary.earlyStrikes >= 2 ? "text-rose-600" : undefined} />
        <Link href="/leave" className="contents">
          <Stat label="Missing punches" value={days.filter((d) => d.status === "MP" && !d.pending).length} hint="Tap to ask for a fix" />
        </Link>
      </div>
      {summary.lateStrikes >= 2 && (
        <p className="rounded-2xl bg-rose-50 p-4 text-sm font-medium text-rose-800">
          Heads up: you've used both free late strikes. From the next one, late minutes are deducted from salary.
        </p>
      )}
      <Community user={user} />
      <div className="card">
        <div className="flex items-center justify-between">
          <h2 className="font-bold">Last few days</h2>
          <Link href={`/employees/${emp.id}`} className="text-sm font-semibold text-brand-600">Full calendar →</Link>
        </div>
        <ul className="mt-3 divide-y divide-slate-100">
          {days.slice(-7).reverse().map((d) => (
            <li key={d.date} className="flex items-center justify-between py-2 text-sm">
              <span>{formatDate(d.date)}</span>
              <span className="flex items-center gap-2 text-slate-500">
                {d.punchTimes.map(minutesToTime).join(" · ")}
                {d.pending ? <span className="text-xs font-semibold text-slate-400">Today</span> : <StatusChip status={d.status} />}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
