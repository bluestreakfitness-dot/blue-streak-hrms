import { formatDate } from "@/lib/attendance/dates";
import { inr, rupeesInWords } from "@/lib/payroll/compute";
import type { Slip } from "@/lib/payroll/data";

/** A salary slip, laid out to print on one A4 page. */
export function SlipView({ slip, draft = false }: { slip: Slip; draft?: boolean }) {
  const { result: r, employee: e, branch: b, cycle: c } = slip;
  const att: [string, string | number][] = r.classes
    ? [["Classes scheduled", r.classes.scheduled], ["Classes taken", r.classes.taken], ["Late strikes", r.strikes.late], ["Early strikes", r.strikes.early]]
    : [
      ["Working days", r.workingDays],
      ["Paid days", r.paidDays],
      ["Present", r.counts.present],
      ["Half days", r.counts.halfDays],
      ["Sick leave", r.counts.sl],
      ["Casual leave", r.counts.cl],
      ["Unpaid leave", r.counts.ul],
      ["Absent", r.counts.absent],
      ["Holidays", r.counts.holidays],
      ["Extra days worked", r.extraDays],
      ["Late / early strikes", `${r.strikes.late} / ${r.strikes.early}`],
      ["Per day", inr(r.perDay)],
    ];
  return (
    <article className="relative mx-auto max-w-3xl overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none sm:p-8">
      {draft && (
        <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="-rotate-12 text-7xl font-black tracking-widest text-slate-100 sm:text-8xl">DRAFT</span>
        </div>
      )}
      <div className="relative">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b-4 border-brand-600 pb-4">
          <div>
            <p className="text-2xl font-black tracking-tight text-brand-700">{b?.brand ?? "Blue Streak"}</p>
            <p className="text-sm font-semibold">{b?.legal_entity ?? b?.name}</p>
            <p className="text-xs text-slate-500">{[b?.name, b?.address, b?.state].filter(Boolean).join(" · ")}</p>
          </div>
          <div className="text-right">
            <p className="text-lg font-extrabold">Salary slip</p>
            <p className="text-sm font-semibold">{c.name}</p>
            <p className="text-xs text-slate-500">{formatDate(c.start)} to {formatDate(c.end)} · paid {formatDate(c.payDate)}</p>
          </div>
        </header>

        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          <Info k="Name" v={e.full_name} />
          <Info k="Employee ID" v={e.employee_code} />
          <Info k="Designation" v={[e.designation, e.department].filter(Boolean).join(", ") || "—"} />
          <Info k="Date of joining" v={formatDate(e.date_of_joining)} />
          <Info k="Bank account" v={e.bank ?? "—"} />
          <Info k="PAN" v={e.pan ?? "—"} />
          {e.exit_date && e.exit_date <= c.end && <Info k="Last working day" v={formatDate(e.exit_date)} />}
        </dl>

        <h3 className="mt-5 text-xs font-bold tracking-wide text-slate-500 uppercase">Attendance</h3>
        <dl className="mt-2 grid grid-cols-3 gap-1.5 text-center sm:grid-cols-6">
          {att.map(([k, v]) => (
            <div key={k} className="rounded-lg bg-slate-50 p-1.5 print:border print:border-slate-200 print:bg-white">
              <dt className="text-[10px] font-semibold text-slate-500">{k}</dt>
              <dd className="text-sm font-extrabold">{v}</dd>
            </div>
          ))}
        </dl>

        <div className="mt-5 grid gap-4 sm:grid-cols-2 print:grid-cols-2">
          <Lines title="Earnings" lines={r.earnings} total={r.gross} />
          <Lines title="Deductions" lines={r.deductions} total={r.totalDeductions} />
        </div>

        <div className="mt-5 flex flex-wrap items-end justify-between gap-2 rounded-2xl bg-brand-50 p-4 print:border print:border-slate-300 print:bg-white">
          <div>
            <p className="text-xs font-bold tracking-wide text-brand-700 uppercase">Net pay</p>
            <p className="text-xs text-slate-600">{rupeesInWords(r.net)}</p>
          </div>
          <p className="text-3xl font-black tracking-tight text-brand-700">{inr(r.net)}</p>
        </div>
        <p className="mt-4 text-center text-[11px] text-slate-400">Computer-generated slip from the Blue Streak HRMS. No signature needed.</p>
      </div>
    </article>
  );
}

function Info({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold text-slate-500">{k}</dt>
      <dd className="font-semibold">{v}</dd>
    </div>
  );
}

function Lines({ title, lines, total }: { title: string; lines: { label: string; amount: number; detail?: string }[]; total: number }) {
  return (
    <section>
      <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">{title}</h3>
      <table className="mt-2 w-full text-sm">
        <tbody>
          {lines.length === 0 && <tr><td className="py-1 text-slate-400">None</td><td /></tr>}
          {lines.map((l, i) => (
            <tr key={i} className="border-b border-slate-100">
              <td className="py-1.5">{l.label}{l.detail && <span className="block text-[11px] text-slate-500">{l.detail}</span>}</td>
              <td className="py-1.5 text-right font-semibold whitespace-nowrap">{inr(l.amount)}</td>
            </tr>
          ))}
          <tr><td className="pt-2 font-bold">Total</td><td className="pt-2 text-right font-extrabold">{inr(total)}</td></tr>
        </tbody>
      </table>
    </section>
  );
}
