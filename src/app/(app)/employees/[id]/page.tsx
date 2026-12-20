import Link from "next/link";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { cycleByName, cycleForDate, cycleLabel, shiftCycle, workingDays } from "@/lib/attendance/cycle";
import { daysBetweenInclusive, formatDate, minutesToTime, todayIST, weekday } from "@/lib/attendance/dates";
import { STATUS_LABELS, fmtDur, type DayStatus } from "@/lib/attendance/engine";
import { employeeAttendance, listBranches, shiftSummary } from "@/lib/data";
import { isAdminRole, seesPay } from "@/lib/roles";
import { Avatar } from "@/components/Avatar";
import { ActionForm } from "@/components/ActionForm";
import { Field, PageHeader, Pill, StatusChip, STATUS_STYLE } from "@/components/ui";
import { addClass, addEsslId, markExit, removeClass, removeEsslId, requestSalary, setLoginPassword } from "../actions";

const LEGEND: DayStatus[] = ["P", "PL", "LE", "HD", "A", "MP", "WO", "PH"];
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export default async function EmployeePage({ params, searchParams }: PageProps<"/employees/[id]">) {
  const user = await getCurrentUser();
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: emp } = await supabase.from("employees")
    .select("*, branches(name, brand), departments(name), designations(name), reporting:reporting_manager_id(full_name)")
    .eq("id", id).maybeSingle();
  if (!emp) notFound();

  const isSelf = emp.id === user.employeeId;
  const admin = isAdminRole(user.role);
  const pay = seesPay(user.role) || isSelf;

  const today = todayIST();
  const cycleParam = typeof sp.cycle === "string" && /^\d{4}-\d{2}$/.test(sp.cycle) ? sp.cycle : null;
  const cycle = cycleParam ? cycleByName(Number(cycleParam.slice(0, 4)), Number(cycleParam.slice(5))) : cycleForDate(today);
  const cycleKey = (c: { year: number; month: number }) => `${c.year}-${String(c.month).padStart(2, "0")}`;

  const [{ days, summary, shift, classes }, essl, salaries, priv, branches] = await Promise.all([
    employeeAttendance(emp, cycle.start, cycle.end),
    supabase.from("employee_essl_ids").select("id, enrolment_no, branch_id, branches(name)").eq("employee_id", id),
    pay ? supabase.from("salary_versions").select("*").eq("employee_id", id).order("effective_from", { ascending: false }) : Promise.resolve({ data: [] }),
    pay ? supabase.from("employee_private").select("*").eq("employee_id", id).maybeSingle() : Promise.resolve({ data: null }),
    listBranches(),
  ]);
  const perClass = Boolean(classes?.length);
  const isInstructor = emp.employment_type === "instructor";
  const byDate = new Map(days.map((d) => [d.date, d]));
  const todayRow = byDate.get(today);
  const wd = workingDays(cycle, emp.weekly_off);
  const salaryRows = (salaries.data ?? []) as { id: string; effective_from: string; monthly_total: number | null; status: string; reason: string | null }[];
  const current = salaryRows.find((s) => s.status === "approved" && s.effective_from <= cycle.end);
  const perDay = current?.monthly_total ? current.monthly_total / wd : null;
  const onProbation = emp.probation_end_date > today;

  // Calendar grid: pad to start on Monday.
  const allDates = daysBetweenInclusive(cycle.start, cycle.end);
  const lead = (weekday(cycle.start) + 6) % 7;

  return (
    <div className="space-y-5">
      {!isSelf && user.role !== "employee" && <PageHeader title="" back={{ href: "/employees", label: "People" }} />}

      <section className="card flex flex-col gap-4 sm:flex-row sm:items-center">
        <Avatar name={emp.full_name} size="h-16 w-16 text-xl" />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-extrabold tracking-tight">{emp.full_name}</h1>
          <p className="text-sm text-slate-500">
            {emp.designations?.name ?? "—"} · {emp.departments?.name ?? "—"} · {emp.branches?.name}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Pill tone="blue">{emp.employee_code}</Pill>
            {emp.status === "active" ? <Pill tone="green">Active</Pill> : emp.status === "on_notice" ? <Pill tone="amber">On notice</Pill> : <Pill tone="red">Exited</Pill>}
            {onProbation && <Pill tone="amber">Probation till {formatDate(emp.probation_end_date)}</Pill>}
            {emp.employment_type === "instructor" && <Pill>Group class instructor</Pill>}
          </div>
        </div>
        <div className="flex flex-col items-start gap-2 sm:items-end">
          <span className="rounded-2xl bg-brand-50 px-4 py-2 text-sm font-bold text-brand-700">
            {todayRow?.punchTimes.length ? `Punched in ${minutesToTime(todayRow.punchTimes[0])}` : "No punch today"}
          </span>
          {admin && <Link href={`/employees/${id}/edit`} className="btn-secondary">Edit profile</Link>}
        </div>
      </section>

      {/* Salary cycle calendar */}
      <section className="card">
        <div className="flex items-center justify-between gap-2">
          <Link href={`?cycle=${cycleKey(shiftCycle(cycle, -1))}`} className="btn-secondary px-3" aria-label="Previous cycle">‹</Link>
          <div className="text-center">
            <h2 className="font-bold">{cycle.name} Salary</h2>
            <p className="text-xs text-slate-500">{cycleLabel(cycle).split("· ")[1]}</p>
          </div>
          <Link href={`?cycle=${cycleKey(shiftCycle(cycle, 1))}`} className="btn-secondary px-3" aria-label="Next cycle">›</Link>
        </div>

        <div className="mx-auto mt-4 grid max-w-md grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-400">
          {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <div key={i}>{d}</div>)}
          {Array.from({ length: lead }).map((_, i) => <div key={`l${i}`} />)}
          {allDates.map((d) => {
            const r = byDate.get(d);
            return (
              <a key={d} href={r ? `#d-${d}` : undefined}
                className={`flex aspect-square flex-col items-center justify-center rounded-xl text-xs ring-1 ${
                  r && !r.pending ? STATUS_STYLE[r.status] : r ? "bg-white text-slate-600 ring-slate-200" : "bg-white text-slate-300 ring-slate-100"
                } ${d === today ? "outline-2 outline-offset-1 outline-brand-500" : ""}`}>
                <span className="font-bold">{Number(d.slice(8))}</span>
                {r && <span className="text-[10px] font-bold">{r.pending ? "today" : r.status}</span>}
              </a>
            );
          })}
        </div>
        <div className="mx-auto mt-3 flex max-w-xl flex-wrap justify-center gap-1.5">
          {(perClass ? [...LEGEND.filter((s) => s !== "WO" && s !== "PH"), "NC" as DayStatus] : LEGEND).map((s) => (
            <span key={s} className="flex items-center gap-1 text-[11px] text-slate-500"><StatusChip status={s} />{STATUS_LABELS[s]}</span>
          ))}
        </div>

        <dl className="mt-4 grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
          {(perClass ? [
            ["Classes scheduled", summary.classesScheduled],
            ["Classes taken", summary.classesTaken],
            ["Missed", summary.classesScheduled - summary.classesTaken],
            ["Missing punch", summary.counts.MP],
            ["Late strikes", summary.lateStrikes],
            ["Early strikes", summary.earlyStrikes],
            ["Minutes to deduct", summary.deductibleMinutes],
            ...(pay ? [["Class pay so far", inr(summary.classPay)]] : []),
          ] : [
            ["Working days", wd],
            ["Paid days", summary.paidDays],
            ["P", summary.counts.P + summary.counts.PL + summary.counts.LE],
            ["HD", summary.counts.HD],
            ["A", summary.counts.A],
            ["Missing", summary.counts.MP],
            ["Late strikes", summary.lateStrikes],
            ["Early strikes", summary.earlyStrikes],
            ["Minutes to deduct", summary.deductibleMinutes],
            ["Worked on off day", summary.workedOnOff],
            ...(pay && perDay ? [["Per day", inr(Math.round(perDay * 100) / 100)], ["Earned so far", inr(Math.round(perDay * summary.paidDays))]] : []),
          ]).map(([k, v]) => (
            <div key={String(k)} className="rounded-xl bg-slate-50 p-2">
              <dt className="text-[11px] font-semibold text-slate-500">{k}</dt>
              <dd className="text-lg font-extrabold">{v}</dd>
            </div>
          ))}
        </dl>
        {!shift && !perClass && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">No shift assigned, so days can't be judged yet.{admin && <> <Link href={`/employees/${id}/edit`} className="font-semibold underline">Assign a shift</Link>.</>}</p>}
        {pay && perClass && <p className="mt-2 text-xs text-slate-500">Class pay so far = classes taken × each class&apos;s rate, before strike deductions. Payroll comes in the next phase.</p>}
        {pay && perDay && !perClass && <p className="mt-2 text-xs text-slate-500">Earned so far is an estimate before strike deductions, leave and adjustments. Payroll comes in the next phase.</p>}

        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-semibold text-brand-600">Day by day punches</summary>
          <ul className="mt-2 divide-y divide-slate-100">
            {[...days].reverse().map((d) => (
              <li key={d.date} id={`d-${d.date}`} className="flex items-start justify-between gap-3 py-2 text-sm">
                <div>
                  <p className="font-semibold">{formatDate(d.date)}</p>
                  <p className="text-xs text-slate-500">{d.reason}{d.insideMin > 0 && !d.reason.includes("inside") && ` · ${fmtDur(d.insideMin)} inside ${d.classes ? "classes" : "shift"}`}</p>
                </div>
                <div className="flex items-center gap-2 text-right text-xs text-slate-600">
                  <span>{d.punchTimes.map(minutesToTime).join(" · ") || "—"}</span>
                  {d.pending ? <span className="font-semibold text-slate-400">Today</span> : <StatusChip status={d.status} />}
                </div>
              </li>
            ))}
          </ul>
        </details>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card">
          <h2 className="font-bold">Job</h2>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <Info k="Joined" v={formatDate(emp.date_of_joining)} />
            <Info k="Probation ends" v={formatDate(emp.probation_end_date)} />
            <Info k="Shift" v={perClass ? "Paid per class (see Classes)" : shift ? `${shift.name} (${shiftSummary(shift)})` : "—"} />
            <Info k="Weekly off" v={["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][emp.weekly_off]} />
            <Info k="Notice period" v={`${emp.notice_period_days} days`} />
            <Info k="Reports to" v={emp.reporting?.full_name ?? "—"} />
            <Info k="Mobile" v={emp.mobile ?? "—"} />
            <Info k="Date of birth" v={emp.date_of_birth ? formatDate(emp.date_of_birth) : "—"} />
            {emp.exit_date && <Info k="Last working day" v={formatDate(emp.exit_date)} />}
            {pay && priv.data && <>
              <Info k="Bank" v={priv.data.bank_account_no ? `••••${String(priv.data.bank_account_no).slice(-4)} · ${priv.data.bank_ifsc ?? ""}` : "—"} />
              <Info k="Aadhaar" v={priv.data.aadhaar_last4 ? `XXXX XXXX ${priv.data.aadhaar_last4}` : "—"} />
            </>}
          </dl>
        </section>

        <section className="card">
          <h2 className="font-bold">eSSL biometric IDs</h2>
          <p className="text-xs text-slate-500">Punches with these IDs count as this person's attendance.</p>
          <ul className="mt-3 space-y-2">
            {(essl.data ?? []).map((e) => (
              <li key={e.id} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm">
                <span><b>{e.enrolment_no}</b> at {(e.branches as unknown as { name: string } | null)?.name}</span>
                {admin && (
                  <form action={removeEsslId}>
                    <input type="hidden" name="id" value={e.id} />
                    <input type="hidden" name="employee_id" value={id} />
                    <button className="text-xs font-semibold text-rose-600">Remove</button>
                  </form>
                )}
              </li>
            ))}
            {(essl.data ?? []).length === 0 && <li className="text-sm text-amber-700">Not linked yet, so no punches are counted.</li>}
          </ul>
          {admin && (
            <ActionForm action={addEsslId} submit="Link ID" submitClass="btn-secondary" className="mt-3 flex flex-wrap items-end gap-2">
              <input type="hidden" name="employee_id" value={id} />
              <input type="hidden" name="branch_id" value={emp.branch_id} />
              <input name="enrolment_no" placeholder={`eSSL ID at ${emp.branches?.name}`} className="input flex-1" inputMode="numeric" />
            </ActionForm>
          )}
        </section>

        {isInstructor && (pay || admin) && (
          <section className="card">
            <h2 className="font-bold">Classes</h2>
            <p className="text-xs text-slate-500">
              For instructors paid per class. Each class taken earns its rate; late past 15 min or leaving 10 min early is a strike.
              Leave empty for a salaried instructor and give them a shift with Class sessions ticked instead.
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              {(classes ?? []).map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
                  <span>
                    <b>{c.name}</b> {c.start}–{c.end}{pay && <> · {inr(c.rate)} a class</>}
                    <span className="block text-xs text-slate-500">{c.days.length === 7 ? "Every day" : c.days.map((d) => WD[d]).join(", ")}</span>
                  </span>
                  {admin && (
                    <form action={removeClass}>
                      <input type="hidden" name="id" value={c.id} />
                      <input type="hidden" name="employee_id" value={id} />
                      <button className="text-xs font-semibold text-rose-600">Remove</button>
                    </form>
                  )}
                </li>
              ))}
              {!perClass && <li className="text-slate-500">No classes yet.</li>}
            </ul>
            {admin && (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-semibold text-brand-600">Add a class</summary>
                <ActionForm action={addClass} submit="Add class" className="mt-3 grid gap-3 sm:grid-cols-2">
                  <input type="hidden" name="employee_id" value={id} />
                  <Field label="Class"><input name="name" placeholder="Morning yoga" className="input" required /></Field>
                  <Field label="Branch">
                    <select name="branch_id" className="input" defaultValue={emp.branch_id} required>
                      {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </Field>
                  <Field label="Starts"><input type="time" name="start_time" className="input" required /></Field>
                  <Field label="Ends"><input type="time" name="end_time" className="input" required /></Field>
                  <Field label="Rate per class (₹)"><input type="number" name="rate" min={0} className="input" required /></Field>
                  <fieldset className="sm:col-span-2">
                    <legend className="label">Runs on</legend>
                    <div className="flex flex-wrap gap-3 text-sm">
                      {WD.map((d, i) => (
                        <label key={d} className="flex items-center gap-1"><input type="checkbox" name="days" value={i} defaultChecked={i !== 0} />{d}</label>
                      ))}
                    </div>
                  </fieldset>
                </ActionForm>
              </details>
            )}
          </section>
        )}

        {pay && (
          <section className="card">
            <h2 className="font-bold">Salary</h2>
            <p className="text-xs text-slate-500">Changes need the Owner's approval and start from the open cycle or later.</p>
            <ul className="mt-3 space-y-2 text-sm">
              {salaryRows.map((s) => (
                <li key={s.id} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                  <span><b>{s.monthly_total ? inr(Number(s.monthly_total)) : "Structured"}</b> a month from {formatDate(s.effective_from)}
                    {s.reason && <span className="block text-xs text-slate-500">{s.reason}</span>}</span>
                  <Pill tone={s.status === "approved" ? "green" : s.status === "pending" ? "amber" : "red"}>{s.status}</Pill>
                </li>
              ))}
              {salaryRows.length === 0 && <li className="text-slate-500">No salary recorded yet.</li>}
            </ul>
            {admin && (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-semibold text-brand-600">Revise salary</summary>
                <ActionForm action={requestSalary} submit={user.role === "owner" ? "Save salary" : "Send for approval"} className="mt-3 grid gap-3 sm:grid-cols-2">
                  <input type="hidden" name="employee_id" value={id} />
                  <Field label="New total monthly salary (₹)"><input name="monthly_total" type="number" min={1} className="input" required /></Field>
                  <Field label="Effective from" hint={`Earliest: ${formatDate(cycleForDate(today).start)}`}>
                    <input name="effective_from" type="date" min={cycleForDate(today).start} defaultValue={cycleForDate(today).start} className="input" required />
                  </Field>
                  <Field label="Reason"><input name="reason" placeholder="Appraisal, promotion, correction" className="input" /></Field>
                </ActionForm>
              </details>
            )}
          </section>
        )}

        {admin && (
          <section className="card space-y-4">
            <div>
              <h2 className="font-bold">App login</h2>
              <p className="text-sm text-slate-500">
                {emp.user_id && (emp.status === "exited" || (emp.exit_date && emp.exit_date < today))
                  ? <>Login closed: last working day was {formatDate(emp.exit_date ?? today)}.</>
                  : emp.user_id
                    ? <>Signs in with employee ID <b>{emp.employee_code}</b>{emp.exit_date && <> until {formatDate(emp.exit_date)}</>}.</>
                    : "No login yet. Set a password to create one."}
              </p>
              {!(emp.status === "exited" || (emp.exit_date && emp.exit_date < today)) && <ActionForm action={setLoginPassword} submit={emp.user_id ? "Reset password" : "Create login"} submitClass="btn-secondary" className="mt-3 flex flex-wrap items-end gap-2">
                <input type="hidden" name="employee_id" value={id} />
                <input name="password" type="text" minLength={8} placeholder="New password (8+ characters)" className="input flex-1" autoComplete="off" required />
              </ActionForm>}
            </div>
            {emp.status !== "exited" && (
              <details>
                <summary className="cursor-pointer text-sm font-semibold text-rose-600">Mark as leaving</summary>
                <ActionForm action={markExit} submit="Save last working day" submitClass="btn-danger" className="mt-3 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="employee_id" value={id} />
                  <input name="exit_date" type="date" className="input flex-1" required />
                </ActionForm>
              </details>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function Info({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold text-slate-500">{k}</dt>
      <dd className="font-medium">{v}</dd>
    </div>
  );
}
