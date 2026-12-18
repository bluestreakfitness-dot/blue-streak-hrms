import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/attendance/dates";
import { ActionForm } from "@/components/ActionForm";
import { Field, PageHeader } from "@/components/ui";
import { deleteHoliday, saveBranch } from "../../actions";

export const metadata = { title: "Branch" };

export default async function BranchPage({ params }: PageProps<"/settings/branches/[id]">) {
  const user = await requireAdmin();
  const { id } = await params;
  const isNew = id === "new";
  const supabase = await createClient();
  const [{ data: b }, { data: holidays }] = isNew
    ? [{ data: null }, { data: [] }]
    : await Promise.all([
        supabase.from("branches").select("*").eq("id", id).maybeSingle(),
        supabase.from("holidays").select("*").eq("branch_id", id).order("holiday_date", { ascending: false }),
      ]);
  if (!isNew && !b) notFound();
  const owner = user.role === "owner";
  const v = (k: string) => (b?.[k] ?? "") as string;

  return (
    <>
      <PageHeader title={isNew ? "Add branch" : b!.name} back={{ href: "/settings/branches", label: "Branches" }}
        subtitle={owner ? "These details print on offer letters and slips." : "Only the Owner can change branch details."} />
      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <section className="card">
          <ActionForm action={saveBranch} submit="Save branch" className="grid gap-3 sm:grid-cols-2">
            {!isNew && <input type="hidden" name="id" value={id} />}
            <fieldset disabled={!owner} className="contents">
              <Field label="Name"><input name="name" className="input" defaultValue={v("name")} required /></Field>
              <Field label="Short code"><input name="code" className="input" defaultValue={v("code")} required /></Field>
              <Field label="Brand"><input name="brand" className="input" defaultValue={v("brand")} required /></Field>
              <Field label="Type">
                <select name="kind" className="input" defaultValue={v("kind") || "fitness_club"}>
                  <option value="fitness_club">Fitness club</option><option value="sports_complex">Sports complex</option>
                </select>
              </Field>
              <Field label="State"><input name="state" className="input" defaultValue={v("state")} required /></Field>
              <Field label="Legal entity"><input name="legal_entity" className="input" defaultValue={v("legal_entity")} /></Field>
              <Field label="GSTIN"><input name="gstin" className="input" defaultValue={v("gstin")} /></Field>
              <Field label="CIN"><input name="cin" className="input" defaultValue={v("cin")} /></Field>
              <Field label="Phone"><input name="phone" className="input" defaultValue={v("phone")} /></Field>
              <Field label="Email"><input name="email" className="input" defaultValue={v("email")} /></Field>
              <Field label="Opens at"><input type="time" name="opens_at" className="input" defaultValue={v("opens_at").slice(0, 5)} /></Field>
              <Field label="Closes at"><input type="time" name="closes_at" className="input" defaultValue={v("closes_at").slice(0, 5)} /></Field>
              <div className="sm:col-span-2"><Field label="Address"><textarea name="address" className="input" rows={2} defaultValue={v("address")} /></Field></div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="is_active" defaultChecked={isNew || Boolean(b?.is_active)} className="h-4 w-4 accent-brand-600" /> Active</label>
            </fieldset>
          </ActionForm>
        </section>
        {!isNew && (
          <section className="card">
            <h2 className="mb-2 font-bold">Holidays</h2>
            <ul className="divide-y divide-slate-100 text-sm">
              {(holidays ?? []).map((h) => (
                <li key={h.id} className="flex items-center justify-between py-2">
                  <span>{h.name}<span className="block text-xs text-slate-500">{formatDate(h.holiday_date)}</span></span>
                  <form action={deleteHoliday}><input type="hidden" name="id" value={h.id} /><button className="text-xs font-semibold text-rose-600">Remove</button></form>
                </li>
              ))}
              {(holidays ?? []).length === 0 && <li className="py-2 text-slate-500">None yet. Add them on the Branches page.</li>}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}
