import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, minutesToTime, toIST } from "@/lib/attendance/dates";
import { PageHeader, Pill } from "@/components/ui";

export const metadata = { title: "Read receipts" };

type Receipt = { employee_id: string; full_name: string; employee_code: string; branch: string; read_at: string | null; acknowledged_at: string | null };

export default async function ReceiptsPage({ params }: PageProps<"/notices/[id]">) {
  await requireAdmin();
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: notice }, { data }] = await Promise.all([
    supabase.from("notices").select("title, must_ack").eq("id", id).maybeSingle(),
    supabase.rpc("notice_receipts", { p_notice: id }),
  ]);
  if (!notice) notFound();
  const rows = (data ?? []) as Receipt[];
  const done = rows.filter((r) => (notice.must_ack ? r.acknowledged_at : r.read_at));
  const when = (t: string) => `${formatDate(toIST(t).date)} ${minutesToTime(toIST(t).minute)}`;
  return (
    <>
      <PageHeader title={notice.title} subtitle={`${done.length} of ${rows.length} staff with a login have ${notice.must_ack ? "confirmed" : "read"} it`}
        back={{ href: "/notices", label: "Notice board" }} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>Person</th><th>Branch</th><th>Read</th>{notice.must_ack && <th>Confirmed</th>}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.employee_id}>
                <td className="font-semibold">{r.full_name}<span className="block text-xs font-normal text-slate-500">{r.employee_code}</span></td>
                <td>{r.branch}</td>
                <td>{r.read_at ? when(r.read_at) : <Pill tone="amber">Not yet</Pill>}</td>
                {notice.must_ack && <td>{r.acknowledged_at ? when(r.acknowledged_at) : <Pill tone="red">Not yet</Pill>}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
