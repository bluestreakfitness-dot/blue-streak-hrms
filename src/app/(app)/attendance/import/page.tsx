import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, toIST, todayIST } from "@/lib/attendance/dates";
import { cycleForDate, shiftCycle } from "@/lib/attendance/cycle";
import { listBranches } from "@/lib/data";
import { PageHeader } from "@/components/ui";
import { ImportForm } from "./ImportForm";

export const metadata = { title: "Import attendance" };

export default async function ImportPage() {
  const user = await requireAdmin();
  const branches = (await listBranches()).filter((b) => user.role === "owner" || user.branchIds.length === 0 || user.branchIds.includes(b.id));
  const supabase = await createClient();
  const { data: batches } = await supabase.from("import_batches")
    .select("id, file_name, source, period_from, period_to, rows_read, punches_inserted, punches_duplicate, created_at, branches(name)")
    .order("created_at", { ascending: false }).limit(15);

  const current = cycleForDate(todayIST());
  const cycles = Array.from({ length: 18 }, (_, n) => {
    const c = shiftCycle(current, -n);
    return { value: `${c.year}-${String(c.month).padStart(2, "0")}`, label: `${c.name} (${formatDate(c.start)} to ${formatDate(c.end)})` };
  });

  return (
    <>
      <PageHeader title="Import attendance" back={{ href: "/attendance", label: "Attendance" }}
        subtitle="Back-fill history or fill a gap when a branch's Sync Agent was offline. Uploading the same file twice is safe." />
      <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
        <ImportForm branches={branches} cycles={cycles} />
        <div className="space-y-4">
          <div className="card text-sm text-slate-600">
            <h2 className="mb-2 font-bold text-slate-900">Which files work</h2>
            <ul className="list-disc space-y-1 pl-5">
              <li><b>Monthly Status Report (Four Punch)</b> from eTimeTrack Lite, as .xlsx. The same file you use today.</li>
              <li><b>Work Duration Report (Four Punch)</b> as .xlsx. It has no dates, so pick its salary cycle.</li>
              <li><b>A punch log</b> with one row per punch: an employee code column (EmployeeCode, UserId…) and a LogDate column, or separate Date and Time columns.</li>
              <li>Old .xls files: open in Excel and Save As .xlsx first.</li>
            </ul>
            <p className="mt-2">eSSL's own Present/Late figures are ignored. The HRMS recomputes every day from the punch times and each person's real shift.</p>
          </div>
          <div className="card">
            <h2 className="mb-2 font-bold">Recent imports</h2>
            <ul className="divide-y divide-slate-100 text-sm">
              {(batches ?? []).map((b) => (
                <li key={b.id} className="py-2">
                  <p className="font-semibold">{b.file_name ?? (b.source === "agent" ? "Sync Agent" : b.source)}</p>
                  <p className="text-xs text-slate-500">
                    {(b.branches as unknown as { name: string } | null)?.name} · {formatDate(toIST(b.created_at).date)} · {b.punches_inserted} new, {b.punches_duplicate} already had
                  </p>
                </li>
              ))}
              {(batches ?? []).length === 0 && <li className="py-2 text-slate-500">Nothing imported yet.</li>}
            </ul>
          </div>
        </div>
      </div>
    </>
  );
}
