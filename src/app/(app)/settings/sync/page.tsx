import { headers } from "next/headers";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, hoursSince, minutesToTime, toIST } from "@/lib/attendance/dates";
import { listBranches } from "@/lib/data";
import { punchAlerts } from "@/lib/punchAlerts";
import { PunchWarning } from "@/components/PunchWarning";
import { PageHeader, Pill } from "@/components/ui";
import { setDeviceBranch, toggleAgent } from "../actions";
import { AgentForm } from "./AgentForm";

export const metadata = { title: "eSSL Sync Agents" };

const when = (iso: string | null) => (iso ? `${formatDate(toIST(iso).date)} ${minutesToTime(toIST(iso).minute)}` : "never");

const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 3600 * 1000).toISOString();

export default async function SyncPage() {
  await requireAdmin();
  const supabase = await createClient();
  const [{ data: agents }, { data: devices }, branches, h, punches, { data: latestSource }, { data: errors }] = await Promise.all([
    supabase.from("sync_agents").select("id, name, branch_id, is_active, last_seen_at, last_punch_at, last_error, created_at").order("created_at"),
    supabase.from("devices").select("id, agent_id, device_ref, branch_id, name").order("device_ref"),
    listBranches(),
    headers(),
    punchAlerts(),
    // Both need migration 20261230000001; until it runs they come back empty and the page works as before.
    supabase.from("sync_agents").select("id, source_latest_at"),
    supabase.from("sync_agent_errors").select("id, agent_id, at, message")
      .gte("at", daysAgo(14)).order("at", { ascending: false }).limit(200),
  ]);
  const sourceLatest = new Map((latestSource ?? []).map((x) => [x.id as string, x.source_latest_at as string | null]));
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "your-app";
  const proto = h.get("x-forwarded-proto") ?? "https";
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  return (
    <>
      <PageHeader title="eSSL Sync Agents" back={{ href: "/settings", label: "Settings" }}
        subtitle="A small program on the PC that runs eTimeTrack Lite. It reads new punches from its SQL Server database every few minutes and sends them here." />
      <div className="mb-5 empty:hidden"><PunchWarning {...punches} /></div>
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
                    {sourceLatest.get(a.id) && (
                      <p className="text-sm text-slate-500">Newest punch in eTimeTrack {when(sourceLatest.get(a.id)!)}</p>
                    )}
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
                <ErrorHistory errors={(errors ?? []).filter((e) => e.agent_id === a.id)} />
                {(devices ?? []).some((d) => d.agent_id === a.id) && (
                  <div className="mt-3 border-t border-slate-100 pt-3">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Machines on this PC</p>
                    <ul className="space-y-2">
                      {(devices ?? []).filter((d) => d.agent_id === a.id).map((d) => (
                        <li key={d.id}>
                          <form action={setDeviceBranch} className="flex flex-wrap items-center gap-2 text-sm">
                            <input type="hidden" name="id" value={d.id} />
                            <span className="min-w-0 flex-1">
                              <span className="font-semibold">Machine {d.device_ref}</span>
                              {d.name && <span className="text-slate-500"> · {d.name}</span>}
                            </span>
                            <select name="branch_id" defaultValue={d.branch_id} className="input w-auto py-1 text-sm" aria-label={`Branch for machine ${d.device_ref}`}>
                              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                            </select>
                            <button className="text-xs font-semibold text-brand-600">Save</button>
                          </form>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-xs text-slate-400">Punches from each machine count for the branch picked here. Changing it also moves punches already received from that machine.</p>
                  </div>
                )}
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

/** Errors of the past two weeks, kept even after the agent recovers, newest first. */
function ErrorHistory({ errors }: { errors: { id: number; at: string; message: string }[] }) {
  return (
    <details className="mt-3 border-t border-slate-100 pt-3 text-sm">
      <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-slate-400">
        Errors in the last 14 days ({errors.length})
      </summary>
      {errors.length === 0 ? (
        <p className="mt-2 text-slate-500">None.</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {errors.slice(0, 50).map((e) => (
            <li key={e.id}><span className="text-slate-500">{when(e.at)}</span> · <span className="text-rose-600">{e.message}</span></li>
          ))}
        </ul>
      )}
    </details>
  );
}
