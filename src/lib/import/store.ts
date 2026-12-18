import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fromIST } from "../attendance/dates";
import { normEnrolment, type ParsedEmployee, type ParsedPunch } from "./types";

type Source = "agent" | "upload_raw" | "upload_four_punch" | "manual";

/** Saves punches in chunks, skipping ones already stored. Returns how many were new. */
export async function storePunches(
  supabase: SupabaseClient,
  opts: { batchId: string | null; source: Source; branchFor: (p: ParsedPunch) => string; punches: ParsedPunch[] },
): Promise<number> {
  const rows = opts.punches.map((p) => ({
    branch_id: opts.branchFor(p),
    enrolment_no: normEnrolment(p.enrolmentNo),
    punched_at: fromIST(p.date, p.hh, p.mm, p.ss).toISOString(),
    device_ref: p.deviceRef ?? "",
    source: opts.source,
  }));
  let inserted = 0;
  for (let i = 0; i < rows.length; i += 1000) {
    const { data, error } = await supabase.rpc("insert_punches", { p_batch: opts.batchId, p_rows: rows.slice(i, i + 1000) });
    if (error) throw new Error(error.message);
    inserted += Number(data ?? 0);
  }
  return inserted;
}

export async function storeDirectory(supabase: SupabaseClient, branchId: string, people: ParsedEmployee[]) {
  const rows = people.filter((p) => p.name).map((p) => ({
    branch_id: branchId,
    enrolment_no: normEnrolment(p.enrolmentNo),
    name: p.name,
    department: p.department ?? null,
    updated_at: new Date().toISOString(),
  }));
  if (rows.length) await supabase.from("essl_directory").upsert(rows);
}
