import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, todayIST } from "@/lib/attendance/dates";
import { listBranches } from "@/lib/data";
import { ActionForm } from "@/components/ActionForm";
import { Field, PageHeader, Pill } from "@/components/ui";
import { addHoliday } from "../actions";

export const metadata = { title: "Branches and holidays" };

export default async function BranchesPage() {
  const user = await requireAdmin();
  const supabase = await createClient();
  const [branches, { data: holidays }] = await Promise.all([
    listBranches(),
    supabase.from("holidays").select("id, branch_id, holiday_date, name").gte("holiday_date", todayIST()).order("holiday_date"),
  ]);
  const upcoming = new Map<string, { date: string; name: string; count: number }>();
  for (const h of holidays ?? []) {
    const k = `${h.holiday_date}|${h.name}`;
    const cur = upcoming.get(k) ?? { date: h.holiday_date, name: h.name, count: 0 };
    cur.count++;
    upcoming.set(k, cur);
  }
  return (
    <>
      <PageHeader title="Branches and holidays" back={{ href: "/settings", label: "Settings" }}
        action={user.role === "owner" && <Link href="/settings/branches/new" className="btn-primary">➕ Add branch</Link>} />
      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <ul className="grid gap-3 sm:grid-cols-2">
          {branches.map((b) => (
            <li key={b.id}>
              <Link href={`/settings/branches/${b.id}`} className="card block hover:border-brand-300">
                <p className="font-bold">{b.name}</p>
                <p className="text-sm text-slate-500">{b.brand} · {b.state} · {b.kind === "sports_complex" ? "Sports complex" : "Fitness club"}</p>
                <div className="mt-2 flex gap-2"><Pill tone="blue">{b.code}</Pill>{!b.is_active && <Pill tone="red">Inactive</Pill>}</div>
              </Link>
            </li>
          ))}
        </ul>
        <div className="space-y-4">
          <section className="card">
            <h2 className="mb-3 font-bold">Add a public holiday</h2>
            <ActionForm action={addHoliday} submit="Add holiday">
              <Field label="Name"><input name="name" className="input" placeholder="Holi" required /></Field>
              <Field label="Date"><input type="date" name="holiday_date" className="input" required /></Field>
              <fieldset>
                <legend className="label">Branches</legend>
                <div className="grid gap-1">
                  {branches.map((b) => (
                    <label key={b.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="branch_ids" value={b.id} className="h-4 w-4 accent-brand-600" /> {b.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            </ActionForm>
          </section>
          <section className="card">
            <h2 className="mb-2 font-bold">Coming up</h2>
            <ul className="divide-y divide-slate-100 text-sm">
              {[...upcoming.values()].map((h) => (
                <li key={h.date + h.name} className="flex justify-between py-2">
                  <span>{h.name}</span><span className="text-slate-500">{formatDate(h.date)} · {h.count} branch{h.count > 1 ? "es" : ""}</span>
                </li>
              ))}
              {upcoming.size === 0 && <li className="py-2 text-slate-500">No holidays added yet.</li>}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}
