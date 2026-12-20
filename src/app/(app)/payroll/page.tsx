import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { cycleLabel, shiftCycle } from "@/lib/attendance/cycle";
import { formatDate, todayIST } from "@/lib/attendance/dates";
import { listBranches, pickBranch } from "@/lib/data";
import { inr, r2 } from "@/lib/payroll/compute";
import { branchPayroll, cycleKey, parseCycle, savedSlips } from "@/lib/payroll/data";
import { ActionForm } from "@/components/ActionForm";
import { EmptyState, PageHeader, Pill } from "@/components/ui";
import { payrollStep } from "./actions";

export const metadata = { title: "Payroll" };

const STATUS = {
  draft: { label: "Draft", tone: "slate", text: "HR or Accounts checks it, adds any additions or deductions, then sends it to the Owner." },
  submitted: { label: "Waiting for Owner", tone: "amber", text: "Sent for approval. The Owner approves and locks it, or sends it back." },
  locked: { label: "Locked", tone: "blue", text: "Approved. Salary slips are visible to staff. Mark it paid once the transfer is done." },
  paid: { label: "Paid", tone: "green", text: "Paid. Only the Owner can unlock it, with a reason." },
} as const;

export default async function PayrollPage({ searchParams }: PageProps<"/payroll">) {
  const user = await requireRole("owner", "hr_admin", "accounts");
  const sp = await searchParams;
  const branches = (await listBranches()).filter((b) => user.role === "owner" || user.branchIds.length === 0 || user.branchIds.includes(b.id));
  const branchId = await pickBranch(sp.branch, branches);
  if (!branchId) return <EmptyState title="No branches you can see" />;
  const cycle = parseCycle(sp.cycle);
  const ck = cycleKey(cycle);
  const { run, rows } = await branchPayroll(branchId, cycle);
  const status = run?.status ?? "draft";
  const saved = run && (status === "locked" || status === "paid") ? await savedSlips(run.id) : null;
  const closed = cycle.end < todayIST();

  const view = rows.map((r) => {
    const s = saved?.get(r.slip.employee.id);
    return { live: r.slip, shown: s?.slip ?? r.slip, lineId: s?.id ?? null, changed: Boolean(s && s.net !== r.slip.result.net) };
  });
  const totals = view.reduce((t, v) => ({
    gross: t.gross + v.shown.result.gross,
    ded: t.ded + v.shown.result.totalDeductions,
    net: t.net + v.shown.result.net,
  }), { gross: 0, ded: 0, net: 0 });
  const held = view.filter((v) => v.shown.result.held.length).length;
  const q = (c: typeof cycle) => `?branch=${branchId}&cycle=${cycleKey(c)}`;

  return (
    <div className="space-y-5">
      <PageHeader title="Payroll" subtitle={cycleLabel(cycle)}
        action={rows.length > 0 && <a href={`/payroll/export${q(cycle)}`} className="btn-secondary">⬇️ Excel</a>} />

      <form className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <input type="hidden" name="cycle" value={ck} />
        <select name="branch" defaultValue={branchId} className="input">
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <button className="btn-secondary">Show</button>
      </form>
      <div className="flex items-center justify-between gap-2">
        <Link href={q(shiftCycle(cycle, -1))} className="btn-secondary px-3">‹ {shiftCycle(cycle, -1).name}</Link>
        <p className="text-center font-bold">{cycle.name} Salary</p>
        <Link href={q(shiftCycle(cycle, 1))} className="btn-secondary px-3">{shiftCycle(cycle, 1).name} ›</Link>
      </div>

      <section className="card space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={STATUS[status].tone}>{STATUS[status].label}</Pill>
          {run?.locked_at && <span className="text-xs text-slate-500">Locked {formatDate(run.locked_at.slice(0, 10))}</span>}
          {run?.paid_at && <span className="text-xs text-slate-500">· Paid {formatDate(run.paid_at.slice(0, 10))}</span>}
        </div>
        <p className="text-sm text-slate-600">{closed || status !== "draft" ? STATUS[status].text : `This cycle closes on ${formatDate(cycle.end)}. Until then the figures are pay so far.`}</p>
        {run?.note && <p className="text-sm text-slate-500">Note: {run.note}</p>}
        <div className="flex flex-wrap gap-2">
          {status === "draft" && closed && user.role !== "owner" && <Step branchId={branchId} cycle={ck} step="submit" label="Send to Owner for approval" />}
          {(status === "draft" || status === "submitted") && closed && user.role === "owner" && <Step branchId={branchId} cycle={ck} step="lock" label="Approve and lock" primary />}
          {status === "submitted" && <Step branchId={branchId} cycle={ck} step="sendback" label="Send back to draft" />}
          {status === "locked" && <Step branchId={branchId} cycle={ck} step="paid" label="Mark as paid" primary />}
          {(status === "locked" || status === "paid") && user.role === "owner" && <Step branchId={branchId} cycle={ck} step="unlock" label="Unlock" note />}
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile k="People" v={rows.length} />
        <Tile k="Gross" v={inr(r2(totals.gross))} />
        <Tile k="Deductions" v={inr(r2(totals.ded))} />
        <Tile k="Net to pay" v={inr(totals.net)} accent />
      </div>
      {held > 0 && !saved && (
        <p className="rounded-2xl bg-fuchsia-50 p-4 text-sm text-fuchsia-800">
          {held} {held === 1 ? "person is" : "people are"} on hold (missing punches, no salary or no shift). Fix them on <Link href={`/requests?branch=${branchId}`} className="font-semibold underline">Requests</Link> or their profile before locking.
        </p>
      )}

      {rows.length === 0 ? <EmptyState title="Nobody worked at this branch in this cycle" /> : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Person</th><th className="text-right">Paid days</th><th className="hidden text-right md:table-cell">Per day</th>
                <th className="hidden text-right sm:table-cell">Earnings</th><th className="hidden text-right sm:table-cell">Deductions</th><th className="text-right">Net</th></tr>
            </thead>
            <tbody>
              {view.map(({ shown, lineId, changed }) => {
                const r = shown.result;
                const href = lineId ? `/payroll/slip/${lineId}` : `/payroll/${shown.employee.id}?cycle=${ck}`;
                return (
                  <tr key={shown.employee.id}>
                    <td>
                      <Link href={href} className="font-semibold">{shown.employee.full_name}</Link>
                      <span className="block text-xs text-slate-500">{shown.employee.employee_code}</span>
                      {r.held.map((h) => <span key={h} className="mt-1 mr-1 inline-block"><Pill tone="red">{h}</Pill></span>)}
                      {!saved && r.warnings.filter((w) => !w.startsWith("The cycle")).map((w) => <span key={w} className="mt-1 block text-xs text-amber-700">{w}</span>)}
                      {changed && <span className="mt-1 block text-xs text-amber-700">Attendance changed after locking. Unlock to update, or settle it next cycle.</span>}
                    </td>
                    <td className="text-right">{r.classes ? `${r.classes.taken} classes` : r.paidDays}{r.extraDays > 0 && <span className="block text-xs text-emerald-700">+{r.extraDays} extra</span>}</td>
                    <td className="hidden text-right md:table-cell">{r.classes ? "—" : inr(r.perDay)}</td>
                    <td className="hidden text-right sm:table-cell">{inr(r.gross)}</td>
                    <td className="hidden text-right sm:table-cell">{r.totalDeductions ? inr(r.totalDeductions) : "—"}</td>
                    <td className="text-right font-bold">{inr(r.net)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-500">Tap a name for the full breakdown{saved ? " and the saved slip" : ", and to add advances, fines, incentives or arrears"}.</p>
    </div>
  );
}

function Tile({ k, v, accent }: { k: string; v: React.ReactNode; accent?: boolean }) {
  return (
    <div className={`card ${accent ? "bg-gradient-to-br from-brand-50 to-white" : ""}`}>
      <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{k}</p>
      <p className={`mt-1 text-2xl font-extrabold tracking-tight ${accent ? "text-brand-700" : ""}`}>{v}</p>
    </div>
  );
}

function Step({ branchId, cycle, step, label, primary, note }: { branchId: string; cycle: string; step: string; label: string; primary?: boolean; note?: boolean }) {
  return (
    <ActionForm action={payrollStep} submit={label} submitClass={primary ? "btn-primary" : "btn-secondary"} className="flex flex-wrap items-start gap-2" pendingText="Working…">
      <input type="hidden" name="branch_id" value={branchId} />
      <input type="hidden" name="cycle" value={cycle} />
      <input type="hidden" name="step" value={step} />
      {note && <input name="note" placeholder="Why unlock?" className="input w-56" required />}
    </ActionForm>
  );
}
