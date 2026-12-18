import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/attendance/dates";
import { EmptyState, PageHeader } from "@/components/ui";
import { decideSalary } from "../employees/actions";

export const metadata = { title: "Salary approvals" };

export default async function ApprovalsPage() {
  await requireRole("owner");
  const supabase = await createClient();
  const { data } = await supabase.from("salary_versions")
    .select("id, employee_id, effective_from, monthly_total, reason, created_at, employees(full_name, employee_code, branches(name))")
    .eq("status", "pending").order("created_at");
  const rows = data ?? [];
  const ids = [...new Set(rows.map((r) => r.employee_id))];
  const { data: approved } = ids.length
    ? await supabase.from("salary_versions").select("employee_id, effective_from, monthly_total").eq("status", "approved").in("employee_id", ids).order("effective_from", { ascending: false })
    : { data: [] };
  const currentOf = (empId: string) => (approved ?? []).find((a) => a.employee_id === empId);
  const inr = (n: number) => `₹${Number(n).toLocaleString("en-IN")}`;

  return (
    <>
      <PageHeader title="Salary approvals" subtitle="HR's salary changes wait here. Nothing changes until you approve." />
      {rows.length === 0 ? <EmptyState title="Nothing waiting 🎉" /> : (
        <ul className="space-y-3">
          {rows.map((r) => {
            const e = r.employees as unknown as { full_name: string; employee_code: string; branches: { name: string } | null };
            const cur = currentOf(r.employee_id);
            const diff = cur?.monthly_total ? Number(r.monthly_total) - Number(cur.monthly_total) : null;
            return (
              <li key={r.id} className="card">
                <Link href={`/employees/${r.employee_id}`} className="font-bold">{e.full_name}</Link>
                <span className="text-sm text-slate-500"> · {e.employee_code} · {e.branches?.name}</span>
                <div className="mt-3 grid grid-cols-2 gap-2 text-center text-sm">
                  <div className="rounded-xl bg-slate-50 p-2"><p className="text-xs text-slate-500">Current</p><p className="text-lg font-bold">{cur?.monthly_total ? inr(cur.monthly_total) : "—"}</p></div>
                  <div className="rounded-xl bg-brand-50 p-2"><p className="text-xs text-slate-500">New from {formatDate(r.effective_from)}</p><p className="text-lg font-bold text-brand-700">{inr(r.monthly_total)}</p></div>
                </div>
                {diff !== null && cur?.monthly_total && (
                  <p className="mt-2 text-sm font-semibold">{diff >= 0 ? "+" : "−"}{inr(Math.abs(diff))} a month ({((diff / Number(cur.monthly_total)) * 100).toFixed(1)}%)</p>
                )}
                {r.reason && <p className="mt-1 text-sm text-slate-500">Reason: {r.reason}</p>}
                <form action={decideSalary} className="mt-3 flex flex-wrap gap-2">
                  <input type="hidden" name="id" value={r.id} />
                  <input name="note" placeholder="Comment (optional)" className="input flex-1" />
                  <button name="decision" value="approve" className="btn-primary">Approve</button>
                  <button name="decision" value="reject" className="btn-secondary">Reject</button>
                </form>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
