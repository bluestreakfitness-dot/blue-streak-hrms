import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { cycleForDate } from "@/lib/attendance/cycle";
import { formatDate, todayIST } from "@/lib/attendance/dates";
import { inr } from "@/lib/payroll/compute";
import type { Slip } from "@/lib/payroll/data";
import { EmptyState, PageHeader } from "@/components/ui";

export const metadata = { title: "My salary" };

export default async function SalaryPage() {
  const user = await getCurrentUser();
  if (!user.employeeId) redirect("/");
  const supabase = await createClient();
  const [{ data: lines }, { data: current }] = await Promise.all([
    supabase.from("payroll_lines").select("id, net, slip").eq("employee_id", user.employeeId).order("created_at", { ascending: false }).limit(36),
    supabase.from("salary_versions").select("monthly_total, effective_from").eq("employee_id", user.employeeId).eq("status", "approved")
      .lte("effective_from", todayIST()).order("effective_from", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const slips = ((lines ?? []) as { id: string; net: number; slip: Slip }[])
    .sort((a, b) => (b.slip.cycle.year * 12 + b.slip.cycle.month) - (a.slip.cycle.year * 12 + a.slip.cycle.month));
  const year = cycleForDate(todayIST()).year;
  const thisYear = slips.filter((s) => s.slip.cycle.year === year).reduce((t, s) => t + Number(s.net), 0);

  return (
    <div className="space-y-5">
      <PageHeader title="My salary" subtitle="Slips appear here once the Owner approves each month's payroll." />
      <div className="grid grid-cols-2 gap-3">
        <div className="card">
          <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Monthly salary</p>
          <p className="mt-1 text-2xl font-extrabold">{current?.monthly_total ? inr(Number(current.monthly_total)) : "—"}</p>
          {current && <p className="text-xs text-slate-500">since {formatDate(current.effective_from)}</p>}
        </div>
        <div className="card">
          <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Paid in {year}</p>
          <p className="mt-1 text-2xl font-extrabold">{inr(thisYear)}</p>
          <p className="text-xs text-slate-500">{slips.filter((s) => s.slip.cycle.year === year).length} slips</p>
        </div>
      </div>
      {slips.length === 0 ? <EmptyState title="No slips yet">Your first slip shows here after payroll is approved.</EmptyState> : (
        <ul className="space-y-2">
          {slips.map((s) => (
            <li key={s.id}>
              <Link href={`/payroll/slip/${s.id}`} className="card flex items-center justify-between hover:border-brand-300">
                <span>
                  <b>{s.slip.cycle.name}</b>
                  <span className="block text-xs text-slate-500">{s.slip.result.paidDays} paid days · paid {formatDate(s.slip.cycle.payDate)}</span>
                </span>
                <span className="text-lg font-extrabold text-brand-700">{inr(Number(s.net))} ›</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
