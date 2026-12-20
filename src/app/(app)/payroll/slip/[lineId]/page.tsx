import Link from "next/link";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { cycleKey, type Slip } from "@/lib/payroll/data";
import { seesPay } from "@/lib/roles";
import { PrintButton } from "@/components/PrintButton";
import { SlipView } from "@/components/SlipView";

export const metadata = { title: "Salary slip" };

export default async function SlipPage({ params }: PageProps<"/payroll/slip/[lineId]">) {
  const user = await getCurrentUser();
  const { lineId } = await params;
  const supabase = await createClient();
  // Row level security: pay viewers of the branch, or the employee once the payroll is locked.
  const { data } = await supabase.from("payroll_lines").select("id, employee_id, slip").eq("id", lineId).maybeSingle();
  if (!data) notFound();
  const slip = data.slip as Slip;
  const back = seesPay(user.role) && data.employee_id !== user.employeeId
    ? { href: `/payroll/${data.employee_id}?cycle=${cycleKey(slip.cycle)}`, label: "Pay breakdown" }
    : { href: "/salary", label: "My salary" };
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <Link href={back.href} className="text-sm font-medium text-brand-600">← {back.label}</Link>
        <PrintButton />
      </div>
      <SlipView slip={slip} />
    </div>
  );
}
