"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/components/form";

export async function linkUnknown(_: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  const employeeId = String(form.get("employee_id") ?? "");
  const branchId = String(form.get("branch_id"));
  const enrolment = String(form.get("enrolment_no"));
  if (!employeeId) return { error: "Pick who this is." };
  const supabase = await createClient();
  const { error } = await supabase.from("employee_essl_ids").insert({ employee_id: employeeId, branch_id: branchId, enrolment_no: enrolment });
  if (error) return { error: error.message };
  revalidatePath("/attendance/unknown");
  revalidatePath("/");
  return { message: "Linked. Their punches now count." };
}
