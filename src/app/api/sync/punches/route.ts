import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { matchBranch } from "@/lib/import/deviceMatch";
import { storeDirectory, storePunches } from "@/lib/import/store";
import type { ParsedPunch } from "@/lib/import/types";

// Receives punches from a Sync Agent (sync-agent/ in this repository).
// Auth: "Authorization: Bearer <agent token>". Only a SHA-256 hash of the token is stored.
// Body: { punches: [{ enrolmentNo, time: "2026-12-01T06:02:33" (IST wall clock), deviceRef? }],
//         directory?: [{ enrolmentNo, name, department?, deviceRef? }], devices?: [{ deviceRef, name?, shortName?, serial? }],
//         agentVersion?, error?, sourceLatest? (newest punch time in eTimeTrack) }
// Every reported error is also kept in sync_agent_errors, because last_error is cleared by the next good run.
// A new machine goes to the branch its eTimeTrack name clearly points to, otherwise to the agent's branch;
// an admin can move it on Settings > eSSL Sync Agents.
// An empty punches array is a heartbeat.

const body = z.object({
  punches: z.array(z.object({
    enrolmentNo: z.string().trim().min(1).max(32),
    time: z.string().regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/),
    deviceRef: z.string().max(64).optional(),
  })).max(5000),
  directory: z.array(z.object({
    enrolmentNo: z.string().trim().min(1).max(32),
    name: z.string().max(120),
    department: z.string().max(120).optional(),
    deviceRef: z.string().max(64).optional(),
  })).max(5000).optional(),
  devices: z.array(z.object({
    deviceRef: z.string().trim().min(1).max(64),
    name: z.string().max(120).optional(),
    shortName: z.string().max(120).optional(),
    serial: z.string().max(64).optional(),
  })).max(500).optional(),
  agentVersion: z.string().max(32).optional(),
  error: z.string().max(500).optional(),
  /** Newest punch time in eTimeTrack's own tables (IST wall clock), sent by agent 1.4 and later. */
  sourceLatest: z.string().regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/).optional(),
});

const istIso = (wall: string) => new Date(`${wall.replace(" ", "T").slice(0, 16)}:00+05:30`).toISOString();

/** Keeps an error in the history. The same error repeating every few minutes is stored once an hour.
 *  Ignored if the table isn't there yet (migration 20261230000001 not run). */
async function keepError(admin: ReturnType<typeof createAdminClient>, agentId: string, message: string) {
  const text = message.slice(0, 500);
  const { data: last } = await admin.from("sync_agent_errors").select("at, message").eq("agent_id", agentId)
    .order("at", { ascending: false }).limit(1).maybeSingle();
  if (last && last.message === text && Date.now() - new Date(last.at).getTime() < 60 * 60 * 1000) return;
  await admin.from("sync_agent_errors").insert({ agent_id: agentId, message: text });
}

export async function POST(req: NextRequest) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Missing token" }, { status: 401 });

  const admin = createAdminClient();
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const { data: agent } = await admin.from("sync_agents").select("id, branch_id, is_active").eq("token_hash", tokenHash).maybeSingle();
  if (!agent || !agent.is_active) return NextResponse.json({ error: "Unknown or disabled agent" }, { status: 401 });

  let parsed;
  try {
    parsed = body.parse(await req.json());
  } catch (e) {
    await keepError(admin, agent.id, `HRMS refused a batch: ${e instanceof z.ZodError ? e.issues.slice(0, 2).map((i) => `${i.path.join(".")} ${i.message}`).join("; ") : String(e)}`);
    return NextResponse.json({ error: "Bad request", detail: e instanceof z.ZodError ? e.issues.slice(0, 3) : String(e) }, { status: 400 });
  }

  if (parsed.devices?.length) {
    const label = (d: { name?: string; serial?: string }) =>
      [d.name?.trim(), d.serial?.trim() && `SN ${d.serial.trim()}`].filter(Boolean).join(" · ") || null;
    const { data: known } = await admin.from("devices").select("device_ref").eq("agent_id", agent.id);
    const have = new Set((known ?? []).map((d) => d.device_ref));
    const newOnes = parsed.devices.filter((d) => !have.has(d.deviceRef));
    if (newOnes.length) {
      const { data: branches } = await admin.from("branches").select("id, name, brand, code").eq("is_active", true);
      await admin.from("devices").insert(newOnes.map((d) => ({
        agent_id: agent.id,
        device_ref: d.deviceRef,
        branch_id: matchBranch([d.name, d.shortName], branches ?? []) ?? agent.branch_id,
        name: label(d),
      })));
    }
    for (const d of parsed.devices.filter((x) => have.has(x.deviceRef) && label(x))) {
      await admin.from("devices").update({ name: label(d) }).eq("agent_id", agent.id).eq("device_ref", d.deviceRef);
    }
  }

  const { data: devices } = await admin.from("devices").select("device_ref, branch_id").eq("agent_id", agent.id);
  const deviceBranch = new Map((devices ?? []).map((d) => [d.device_ref, d.branch_id as string]));

  const punches: ParsedPunch[] = parsed.punches.map((p) => {
    const [d, t] = p.time.replace(" ", "T").split("T");
    const [hh, mm, ss] = t.split(":").map(Number);
    return { enrolmentNo: p.enrolmentNo, date: d, hh, mm, ss: ss || 0, deviceRef: p.deviceRef };
  });

  let inserted = 0;
  try {
    if (punches.length) {
      inserted = await storePunches(admin, {
        batchId: null,
        source: "agent",
        branchFor: (p) => (p.deviceRef && deviceBranch.get(p.deviceRef)) || agent.branch_id,
        punches,
      });
    }
    if (parsed.directory?.length) {
      // One eTimeTrack PC can hold several branches: file each name under the branch of the machine
      // that person last punched on.
      const byBranch = new Map<string, typeof parsed.directory>();
      for (const d of parsed.directory) {
        const b = (d.deviceRef && deviceBranch.get(d.deviceRef)) || agent.branch_id;
        byBranch.set(b, [...(byBranch.get(b) ?? []), d]);
      }
      for (const [b, people] of byBranch) {
        await storeDirectory(admin, b, people);
      }
    }
  } catch (e) {
    await admin.from("sync_agents").update({ last_seen_at: new Date().toISOString(), last_error: String(e).slice(0, 500) }).eq("id", agent.id);
    await keepError(admin, agent.id, `HRMS couldn't save punches: ${String(e)}`);
    return NextResponse.json({ error: "Couldn't save punches" }, { status: 500 });
  }

  const latest = punches.length
    ? punches.map((p) => `${p.date}T${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}:00+05:30`).sort().at(-1)
    : null;
  await admin.from("sync_agents").update({
    last_seen_at: new Date().toISOString(),
    last_error: parsed.error ?? null,
    ...(latest ? { last_punch_at: new Date(latest).toISOString() } : {}),
  }).eq("id", agent.id);
  if (parsed.error) await keepError(admin, agent.id, parsed.error);
  // Separate, so an HRMS without the new column still records the check-in above.
  if (parsed.sourceLatest) await admin.from("sync_agents").update({ source_latest_at: istIso(parsed.sourceLatest) }).eq("id", agent.id);

  return NextResponse.json({ received: punches.length, inserted, duplicates: punches.length - inserted });
}
