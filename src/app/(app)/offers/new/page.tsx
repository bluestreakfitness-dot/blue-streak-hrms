import { requireAdmin } from "@/lib/auth";
import { todayIST } from "@/lib/attendance/dates";
import { listLookups } from "@/lib/data";
import { PageHeader } from "@/components/ui";
import { OfferForm } from "../OfferForm";

export const metadata = { title: "New offer letter" };

export default async function NewOfferPage() {
  const user = await requireAdmin();
  const { branches, departments, designations } = await listLookups();
  const mine = branches.filter((b) => b.is_active && (user.role === "owner" || user.branchIds.length === 0 || user.branchIds.includes(b.id)));
  return (
    <>
      <PageHeader title="New offer letter" back={{ href: "/offers", label: "Offer letters" }} />
      <OfferForm values={{ letter_date: todayIST() }} branches={mine} departments={departments}
        designations={[...new Set(designations.map((d) => d.name))]} />
    </>
  );
}
