"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { parseAttendanceFile } from "@/lib/import/readFile";
import { storeDirectory, storePunches } from "@/lib/import/store";
import { normEnrolment } from "@/lib/import/types";
import { cycleByName } from "@/lib/attendance/cycle";

export type ImportState = {
  error?: string;
  result?: {
    fileName: string;
    format: string;
    period: string;
    people: number;
    punchesRead: number;
    inserted: number;
    duplicates: number;
    unknownCodes: { code: string; name: string }[];
    warnings: string[];
  };
} | null;

export async function importAttendance(_: ImportState, form: FormData): Promise<ImportState> {
  const user = await requireAdmin();
  const file = form.get("file");
  const branchId = String(form.get("branch_id") ?? "");
  if (!branchId) return { error: "Pick the branch this file is from." };
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file to upload." };

  const cycleValue = String(form.get("cycle") ?? "");
  const cm = cycleValue.match(/^(\d{4})-(\d{2})$/);
  const cycle = cm ? cycleByName(Number(cm[1]), Number(cm[2])) : undefined;

  let parsed;
  try {
    parsed = await parseAttendanceFile(file.name, await file.arrayBuffer(), { cycle });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't read that file." };
  }
  if (parsed.punches.length === 0) {
    return { error: "The file was read, but it has no punch times in it." };
  }

  const supabase = await createClient();
  const source = parsed.format === "four_punch" ? "upload_four_punch" : "upload_raw";
  const { data: batch, error: be } = await supabase.from("import_batches").insert({
    branch_id: branchId,
    source,
    file_name: file.name,
    period_from: parsed.periodFrom ?? null,
    period_to: parsed.periodTo ?? null,
    rows_read: parsed.punches.length,
    created_by: user.userId,
  }).select("id").single();
  if (be) return { error: be.message.includes("row-level") ? "You can't import for that branch." : be.message };

  let inserted = 0;
  try {
    inserted = await storePunches(supabase, { batchId: batch.id, source, branchFor: () => branchId, punches: parsed.punches });
    await storeDirectory(supabase, branchId, parsed.employees);
  } catch (e) {
    return { error: `Import stopped part-way: ${e instanceof Error ? e.message : e}. Re-uploading the same file is safe.` };
  }
  await supabase.from("import_batches").update({
    punches_inserted: inserted,
    punches_duplicate: parsed.punches.length - inserted,
  }).eq("id", batch.id);

  const codes = [...new Set(parsed.punches.map((p) => normEnrolment(p.enrolmentNo)))];
  const { data: linked } = await supabase.from("employee_essl_ids").select("enrolment_no").eq("branch_id", branchId).in("enrolment_no", codes);
  const linkedSet = new Set((linked ?? []).map((l) => l.enrolment_no));
  const names = new Map(parsed.employees.map((e) => [normEnrolment(e.enrolmentNo), e.name]));

  revalidatePath("/attendance");
  revalidatePath("/");
  return {
    result: {
      fileName: file.name,
      format: parsed.format === "four_punch" ? "eSSL four-punch report" : "Punch log",
      period: parsed.periodFrom ? `${parsed.periodFrom} to ${parsed.periodTo}` : "",
      people: codes.length,
      punchesRead: parsed.punches.length,
      inserted,
      duplicates: parsed.punches.length - inserted,
      unknownCodes: codes.filter((c) => !linkedSet.has(c)).map((c) => ({ code: c, name: names.get(c) ?? "" })),
      warnings: parsed.warnings,
    },
  };
}
