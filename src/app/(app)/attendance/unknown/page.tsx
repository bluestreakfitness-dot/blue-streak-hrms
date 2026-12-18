import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, toIST } from "@/lib/attendance/dates";
import { listBranches } from "@/lib/data";
import { ActionForm } from "@/components/ActionForm";
import { EmptyState, PageHeader } from "@/components/ui";
import { linkUnknown } from "./actions";

export const metadata = { title: "Unlinked eSSL IDs" };

export default async function UnknownPage() {
  await requireAdmin();
  const supabase = await createClient();
  const [{ data: unknown }, { data: emps }, branches] = await Promise.all([
    supabase.from("unknown_punches").select("*").order("last_punch", { ascending: false }),
    supabase.from("employees").select("id, full_name, employee_code, branch_id").neq("status", "exited").order("full_name"),
    listBranches(),
  ]);
  const branchName = new Map(branches.map((b) => [b.id, b.name]));

  return (
    <>
      <PageHeader title="Unlinked eSSL IDs" back={{ href: "/attendance", label: "Attendance" }}
        subtitle="Punches from biometric IDs that aren't linked to anyone. Link each to an employee, or add them as a new employee." />
      {(unknown ?? []).length === 0 ? (
        <EmptyState title="All caught up 🎉">Every punch belongs to someone.</EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {(unknown ?? []).map((u) => {
            const params = new URLSearchParams({ branch: u.branch_id, name: u.essl_name ?? "", essl: u.enrolment_no });
            return (
              <li key={`${u.branch_id}-${u.enrolment_no}`} className="card">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-lg font-extrabold">ID {u.enrolment_no}{u.essl_name && <span className="font-semibold text-slate-500"> · {u.essl_name}</span>}</p>
                    <p className="text-sm text-slate-500">{branchName.get(u.branch_id)}{u.essl_department && ` · ${u.essl_department}`}</p>
                    <p className="text-xs text-slate-500">
                      {u.punch_count} punches, {formatDate(toIST(u.first_punch).date)} to {formatDate(toIST(u.last_punch).date)}
                    </p>
                  </div>
                </div>
                <ActionForm action={linkUnknown} submit="Link" submitClass="btn-secondary" className="mt-3 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="branch_id" value={u.branch_id} />
                  <input type="hidden" name="enrolment_no" value={u.enrolment_no} />
                  <select name="employee_id" className="input flex-1" defaultValue="">
                    <option value="">Who is this?</option>
                    {(emps ?? []).filter((e) => e.branch_id === u.branch_id).map((e) => (
                      <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>
                    ))}
                    <optgroup label="Other branches">
                      {(emps ?? []).filter((e) => e.branch_id !== u.branch_id).map((e) => (
                        <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>
                      ))}
                    </optgroup>
                  </select>
                </ActionForm>
                <Link href={`/employees/new?${params}`} className="mt-2 inline-block text-sm font-semibold text-brand-600">
                  ➕ Add as a new employee
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
