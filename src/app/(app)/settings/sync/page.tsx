import { headers } from "next/headers";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, hoursSince, minutesToTime, toIST } from "@/lib/attendance/dates";
import { listBranches } from "@/lib/data";
import { PageHeader, Pill } from "@/components/ui";
import { toggleAgent } from "../actions";
import { AgentForm } from "./AgentForm";

export const metadata = { title: "eSSL Sync Agents" };

const when = (iso: string | null) => (iso ? `${formatDate(toIST(iso).date)} ${minutesToTime(toIST(iso).minute)}` : "never");

export default async function SyncPage() {
  await requireAdmin();
  const supabase = await createClient();
  const [{ data: agents }, branches, h] = await Promise.all([
    supabase.from("sync_agents").select("id, name, branch_id, is_active, last_seen_at, last_punch_at, last_error, created_at").order("created_at"),
    listBranches(),
    headers(),
  ]);
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "your-app";
  const proto = h.get("x-forwarded-proto") ?? "https";
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  return (
    <>
      <PageHeader title="eSSL Sync Agents" back={{ href: "/settings", label: "Settings" }}
        subtitle="A small program on the PC that runs eTimeTrack Lite. It reads new punches from its SQL Server database every few minutes and sends them here." />
      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <ul className="space-y-3">
          {(agents ?? []).map((a) => {
            const seenH = hoursSince(a.last_seen_at);
            return (
              <li key={a.id} className="card">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold">{a.name} <span className="font-normal text-slate-500">· {branchName.get(a.branch_id)}</span></p>
                    <p className="text-sm text-slate-500">Last check-in {when(a.last_seen_at)} · last punch {when(a.last_punch_at)}</p>
                    {a.last_error && <p className="mt-1 text-xs text-rose-600">{a.last_error}</p>}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    {!a.is_active ? <Pill tone="red">Off</Pill> : seenH < 0.5 ? <Pill tone="green">Online</Pill> : <Pill tone="amber">Not seen recently</Pill>}
                    <form action={toggleAgent}>
                      <input type="hidden" name="id" value={a.id} />
                      <input type="hidden" name="active" value={String(!a.is_active)} />
                      <button className="text-xs font-semibold text-slate-500">{a.is_active ? "Turn off" : "Turn on"}</button>
                    </form>
                  </div>
                </div>
              </li>
            );
          })}
          {(agents ?? []).length === 0 && (
            <li className="card text-sm text-slate-500">No agents yet. Create one for each PC running eTimeTrack Lite, then follow sync-agent/README.md in the repository to install it.</li>
          )}
        </ul>
        <section className="card">
          <h2 className="mb-3 font-bold">Add an agent</h2>
          <AgentForm branches={branches} serverUrl={`${proto}://${host}`} />
        </section>
      </div>
    </>
  );
}
