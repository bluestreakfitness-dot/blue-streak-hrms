import "server-only";
import { createClient } from "./supabase/server";
import { fetchAll, istRange } from "./data";
import { addDays, hoursSince, toIST } from "./attendance/dates";
import { findSilences, historyWindow, HISTORY_DAYS, openingHours, type SilenceAlert, type WatchedBranch } from "./attendance/silence";

export type PunchAlerts = {
  alerts: SilenceAlert[];
  /** Last check-in of the attendance PC, when it has not been seen for half an hour or more. */
  pcOfflineSince: string | null;
  failed: boolean;
};

/** Branches whose machine has gone quiet for longer than usual. Branches that never sent a punch are left out. */
export async function punchAlerts(now = new Date()): Promise<PunchAlerts> {
  try {
    return await load(now);
  } catch (e) {
    console.error("Couldn't check for silent machines:", (e as Error).message);
    return { alerts: [], pcOfflineSince: null, failed: true };
  }
}

async function load(now: Date): Promise<PunchAlerts> {
  const supabase = await createClient();
  const nowIso = now.toISOString();
  const [branches, agents] = await Promise.all([
    supabase.from("branches").select("id, name, opens_at, closes_at").eq("is_active", true).order("name"),
    supabase.from("sync_agents").select("last_seen_at").eq("is_active", true),
  ]);
  if (branches.error) throw new Error(branches.error.message);
  if (agents.error) throw new Error(agents.error.message);

  // Only punches from the Sync Agent count (a file import or HR's fix says nothing about the machine), and
  // none from the future (a machine with a wrong clock would hide the silence).
  const latest = await Promise.all((branches.data ?? []).map(async (b) => {
    const { data, error } = await supabase.from("raw_punches").select("punched_at").eq("branch_id", b.id)
      .eq("source", "agent").lte("punched_at", nowIso).order("punched_at", { ascending: false }).limit(1);
    if (error) throw new Error(error.message);
    return { ...b, lastPunchAt: data[0]?.punched_at as string | undefined };
  }));
  const linked = latest.filter((b) => b.lastPunchAt);
  if (linked.length === 0) return { alerts: [], pcOfflineSince: null, failed: false };

  // Holidays are needed for the silent days and for the weeks used to learn what is usual.
  const oldest = linked.map((b) => toIST(b.lastPunchAt!).date).sort()[0];
  const { data: holidays, error } = await supabase.from("holidays").select("branch_id, holiday_date")
    .in("branch_id", linked.map((b) => b.id)).gte("holiday_date", addDays(oldest, -HISTORY_DAYS)).lte("holiday_date", toIST(now).date);
  if (error) throw new Error(error.message);
  const watched: WatchedBranch[] = linked.map((b) => ({
    id: b.id,
    name: b.name,
    lastPunchAt: b.lastPunchAt!,
    hours: openingHours(b.opens_at, b.closes_at, holidays.filter((h) => h.branch_id === b.id).map((h) => h.holiday_date)),
  }));

  const alerts = await findSilences(watched, now, async (ids, lastPunchAt) => {
    const { from, to } = historyWindow(lastPunchAt);
    const range = istRange(from, to);
    const rows = await fetchAll<{ punched_at: string }>((a, b) =>
      supabase.from("raw_punches").select("punched_at").in("branch_id", ids).eq("source", "agent")
        .gte("punched_at", range.gte).lt("punched_at", range.lt).order("id").range(a, b));
    return rows.map((r) => r.punched_at);
  });

  const lastSeen = (agents.data ?? []).map((a) => a.last_seen_at as string | null).filter((x) => x !== null)
    .map((x) => new Date(x).toISOString()).sort().at(-1) ?? null;
  return { alerts, pcOfflineSince: lastSeen && hoursSince(lastSeen, now) >= 0.5 ? lastSeen : null, failed: false };
}
