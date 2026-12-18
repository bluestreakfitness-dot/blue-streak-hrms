import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listLookups, shiftSummary } from "@/lib/data";
import { PageHeader } from "@/components/ui";
import { EmployeeForm } from "../../EmployeeForm";

export const metadata = { title: "Edit employee" };

export default async function EditEmployeePage({ params }: PageProps<"/employees/[id]/edit">) {
  await requireAdmin();
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: emp }, { data: priv }, lookups] = await Promise.all([
    supabase.from("employees").select("*").eq("id", id).maybeSingle(),
    supabase.from("employee_private").select("*").eq("employee_id", id).maybeSingle(),
    listLookups(),
  ]);
  if (!emp) notFound();
  return (
    <>
      <PageHeader title={`Edit ${emp.full_name}`} back={{ href: `/employees/${id}`, label: "Profile" }} />
      <EmployeeForm
        isNew={false}
        values={{ ...emp, ...(priv ?? {}) }}
        branches={lookups.branches}
        departments={lookups.departments}
        designations={lookups.designations}
        shifts={lookups.shifts.map((s) => ({ id: s.id, name: s.name, summary: shiftSummary(s), branch_id: s.branch_id }))}
      />
    </>
  );
}
