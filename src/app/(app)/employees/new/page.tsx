import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listLookups, shiftSummary } from "@/lib/data";
import { PageHeader } from "@/components/ui";
import { EmployeeForm } from "../EmployeeForm";

export const metadata = { title: "Add employee" };

export default async function NewEmployeePage({ searchParams }: PageProps<"/employees/new">) {
  await requireAdmin();
  const sp = await searchParams;
  const lookups = await listLookups();
  const supabase = await createClient();
  const { count } = await supabase.from("employees").select("id", { count: "exact", head: true });
  const suggested = `BSF${String((count ?? 0) + 1).padStart(4, "0")}`;
  return (
    <>
      <PageHeader title="Add employee" back={{ href: "/employees", label: "People" }} />
      <EmployeeForm
        isNew
        values={{
          employee_code: suggested,
          branch_id: typeof sp.branch === "string" ? sp.branch : lookups.branches.length === 1 ? lookups.branches[0].id : "",
          full_name: typeof sp.name === "string" ? sp.name : "",
          enrolment_no: typeof sp.essl === "string" ? sp.essl : "",
        }}
        branches={lookups.branches}
        departments={lookups.departments}
        designations={lookups.designations}
        shifts={lookups.shifts.map((s) => ({ id: s.id, name: s.name, summary: shiftSummary(s), branch_id: s.branch_id }))}
      />
    </>
  );
}
