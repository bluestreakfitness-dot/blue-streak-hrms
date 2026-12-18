import { requireAdmin } from "@/lib/auth";
import { listLookups } from "@/lib/data";
import { ActionForm } from "@/components/ActionForm";
import { PageHeader } from "@/components/ui";
import { addLookup } from "../actions";

export const metadata = { title: "Departments and designations" };

export default async function ListsPage() {
  await requireAdmin();
  const { departments, designations } = await listLookups();
  return (
    <>
      <PageHeader title="Departments and designations" back={{ href: "/settings", label: "Settings" }} />
      <div className="grid gap-5 md:grid-cols-2">
        <section className="card">
          <h2 className="font-bold">Departments</h2>
          <div className="my-3 flex flex-wrap gap-2">{departments.map((d) => <span key={d.id} className="rounded-full bg-slate-100 px-3 py-1 text-sm">{d.name}</span>)}</div>
          <ActionForm action={addLookup} submit="Add" submitClass="btn-secondary" className="flex flex-wrap gap-2">
            <input type="hidden" name="table" value="departments" />
            <input name="name" className="input flex-1" placeholder="New department" />
          </ActionForm>
        </section>
        <section className="card">
          <h2 className="font-bold">Designations</h2>
          <div className="my-3 flex flex-wrap gap-2">{designations.map((d) => <span key={d.id} className="rounded-full bg-slate-100 px-3 py-1 text-sm">{d.name}</span>)}</div>
          <ActionForm action={addLookup} submit="Add" submitClass="btn-secondary" className="flex flex-wrap gap-2">
            <input type="hidden" name="table" value="designations" />
            <input name="name" className="input flex-1" placeholder="e.g. Sales Executive" />
            <select name="department_id" className="input w-auto">
              <option value="">Department</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </ActionForm>
        </section>
      </div>
    </>
  );
}
