import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { listLookups } from "@/lib/data";
import { hasLetterhead } from "@/lib/offers/docx";
import { OFFER_STATUS } from "@/lib/offers/status";
import { isAdminRole } from "@/lib/roles";
import { LetterView } from "@/components/LetterView";
import { PrintButton } from "@/components/PrintButton";
import { PageHeader, Pill } from "@/components/ui";
import { OfferForm } from "../OfferForm";
import { setOfferStatus } from "../actions";
import { loadOffer } from "./offer";

export const metadata = { title: "Offer letter" };

export default async function OfferPage({ params }: PageProps<"/offers/[id]">) {
  const user = await requireRole("owner", "hr_admin", "accounts");
  const { id } = await params;
  const loaded = await loadOffer(id);
  if (!loaded) notFound();
  const { offer, blocks } = loaded;
  const admin = isAdminRole(user.role);
  const editable = admin && (offer.status === "draft" || offer.status === "sent");
  const b = offer.branches;
  const lookups = editable ? await listLookups() : null;
  const st = OFFER_STATUS[offer.status];

  const statusButton = (status: string, label: string, cls = "btn-secondary") => (
    <form action={setOfferStatus}>
      <input type="hidden" name="id" value={offer.id} />
      <input type="hidden" name="status" value={status} />
      <button className={cls}>{label}</button>
    </form>
  );

  return (
    <div className="space-y-5">
      <div className="print:hidden">
        <PageHeader title={offer.candidate_name} subtitle={<>{offer.designation} · {b?.name} <Pill tone={st.tone}>{st.label}</Pill></>}
          back={{ href: "/offers", label: "Offer letters" }} />
        <div className="flex flex-wrap gap-2">
          {b && hasLetterhead(b.code)
            ? <a href={`/offers/${offer.id}/docx`} className="btn-primary">⬇️ Word on {b.brand} letterhead</a>
            : <span className="text-sm text-amber-700">No Word letterhead for this branch yet.</span>}
          <PrintButton label="🖨️ Print" />
          {admin && offer.status === "draft" && statusButton("sent", "Mark as sent")}
          {admin && (offer.status === "draft" || offer.status === "sent") && !offer.employee_id && (
            <Link href={`/employees/new?offer=${offer.id}`} className="btn-secondary">✅ Accepted: add as employee</Link>
          )}
          {admin && offer.status === "sent" && statusButton("declined", "Declined")}
          {admin && (offer.status === "draft" || offer.status === "sent") && statusButton("withdrawn", "Withdraw")}
          {admin && (offer.status === "declined" || offer.status === "withdrawn") && statusButton("draft", "Reopen")}
          {offer.employee_id && <Link href={`/employees/${offer.employee_id}`} className="btn-secondary">Open employee profile</Link>}
        </div>
      </div>

      <LetterView blocks={blocks} brand={b?.brand ?? ""} entity={b?.legal_entity ?? null} address={[b?.name, b?.address, b?.state].filter(Boolean).join(" · ")} />

      {editable && lookups && (
        <details className="print:hidden">
          <summary className="cursor-pointer text-sm font-semibold text-brand-600">Edit this offer</summary>
          <div className="mt-3">
            <OfferForm values={offer as unknown as Record<string, string>} departments={lookups.departments}
              branches={lookups.branches.filter((x) => user.role === "owner" || user.branchIds.length === 0 || user.branchIds.includes(x.id))}
              designations={[...new Set(lookups.designations.map((d) => d.name))]} />
          </div>
        </details>
      )}
    </div>
  );
}
