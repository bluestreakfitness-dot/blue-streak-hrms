import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listBranches, shiftSummary, type Shift } from "@/lib/data";
import { PageHeader, Pill } from "@/components/ui";
import { toggleShift } from "../actions";
import { ShiftForm } from "./ShiftForm";

export const metadata = { title: "Shifts" };

export default async function ShiftsPage() {
  await requireAdmin();
  const supabase = await createClient();
  const [{ data }, branches] = await Promise.all([
    supabase.from("shift_templates").select("*").order("is_active", { ascending: false }).order("name"),
    listBranches(),
  ]);
  const shifts = (data ?? []) as Shift[];
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  return (
    <>
      <PageHeader title="Shifts" back={{ href: "/settings", label: "Settings" }}
        subtitle="Late from start + grace, early from end − grace. Only time inside the shift counts toward a full day." />
      <section className="card mb-5">
        <h2 className="mb-3 font-bold">Add a shift</h2>
        <ShiftForm branches={branches} />
      </section>
      <ul className="space-y-3">
        {shifts.map((s) => (
          <li key={s.id} className="card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold">{s.name} {!s.is_active && <Pill tone="red">Off</Pill>}</p>
                <p className="text-sm text-slate-500">
                  {shiftSummary(s)} · {s.kind === "split" ? "Split" : "Straight"} · {s.branch_id ? branchName.get(s.branch_id) : "All branches"}
                  {" · "}grace {s.late_grace_min}/{s.early_grace_min} min · full day {(s.full_day_min ?? 360) / 60} h
                </p>
              </div>
              <form action={toggleShift}>
                <input type="hidden" name="id" value={s.id} />
                <input type="hidden" name="active" value={String(!s.is_active)} />
                <button className="text-sm font-semibold text-slate-500">{s.is_active ? "Turn off" : "Turn on"}</button>
              </form>
            </div>
            <details className="mt-2">
              <summary className="cursor-pointer text-sm font-semibold text-brand-600">Edit</summary>
              <div className="mt-3"><ShiftForm values={s} branches={branches} /></div>
            </details>
          </li>
        ))}
      </ul>
    </>
  );
}
