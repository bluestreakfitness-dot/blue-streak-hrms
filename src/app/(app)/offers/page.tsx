import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/attendance/dates";
import { isAdminRole } from "@/lib/roles";
import { OFFER_STATUS } from "@/lib/offers/status";
import { EmptyState, PageHeader, Pill } from "@/components/ui";

export const metadata = { title: "Offer letters" };


export default async function OffersPage() {
  const user = await requireRole("owner", "hr_admin", "accounts");
  const supabase = await createClient();
  const { data } = await supabase.from("offers")
    .select("id, candidate_name, designation, monthly_salary, joining_date, status, employee_id, created_at, branches(name)")
    .order("created_at", { ascending: false }).limit(200);
  const rows = (data ?? []) as unknown as { id: string; candidate_name: string; designation: string; monthly_salary: number; joining_date: string; status: keyof typeof OFFER_STATUS; employee_id: string | null; branches: { name: string } | null }[];
  return (
    <>
      <PageHeader title="Offer letters" subtitle="Made on each branch's own letterhead. Download as Word, or print."
        action={isAdminRole(user.role) && <Link href="/offers/new" className="btn-primary">➕ New offer</Link>} />
      {rows.length === 0 ? <EmptyState title="No offer letters yet">Create one and it's laid out on the branch letterhead for you.</EmptyState> : (
        <ul className="space-y-2">
          {rows.map((o) => (
            <li key={o.id}>
              <Link href={`/offers/${o.id}`} className="card flex flex-wrap items-center justify-between gap-2 hover:border-brand-300">
                <span>
                  <b>{o.candidate_name}</b> · {o.designation}
                  <span className="block text-xs text-slate-500">{o.branches?.name} · joins {formatDate(o.joining_date)} · ₹{Number(o.monthly_salary).toLocaleString("en-IN")} a month</span>
                </span>
                <span className="flex items-center gap-2">
                  {o.employee_id && <Pill tone="green">Joined</Pill>}
                  <Pill tone={OFFER_STATUS[o.status].tone}>{OFFER_STATUS[o.status].label}</Pill>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
