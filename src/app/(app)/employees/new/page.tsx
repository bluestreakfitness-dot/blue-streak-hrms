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
  const offerId = typeof sp.offer === "string" ? sp.offer : null;
  const { data: offer } = offerId
    ? await supabase.from("offers").select("*").eq("id", offerId).maybeSingle()
    : { data: null };
  const fromOffer = offer ? {
    offer_id: offer.id,
    full_name: offer.candidate_name,
    branch_id: offer.branch_id,
    department_id: offer.department_id,
    mobile: offer.candidate_mobile,
    personal_email: offer.candidate_email,
    address: offer.candidate_address,
    date_of_joining: offer.joining_date,
    probation_months: String(offer.probation_months),
    notice_period_days: String(offer.notice_months * 30),
    monthly_total: String(offer.monthly_salary),
  } : {};
  return (
    <>
      <PageHeader title="Add employee" subtitle={offer ? `From the offer letter for ${offer.candidate_name}` : undefined} back={{ href: "/employees", label: "People" }} />
      <EmployeeForm
        isNew
        values={{
          employee_code: suggested,
          branch_id: typeof sp.branch === "string" ? sp.branch : lookups.branches.length === 1 ? lookups.branches[0].id : "",
          full_name: typeof sp.name === "string" ? sp.name : "",
          enrolment_no: typeof sp.essl === "string" ? sp.essl : "",
          ...fromOffer,
        }}
        branches={lookups.branches}
        departments={lookups.departments}
        designations={lookups.designations}
        shifts={lookups.shifts.map((s) => ({ id: s.id, name: s.name, summary: shiftSummary(s), branch_id: s.branch_id }))}
      />
    </>
  );
}
