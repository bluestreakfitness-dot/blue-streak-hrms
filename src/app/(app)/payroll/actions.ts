"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { ONLY_SUPER_ADMIN, onlySuperAdmin } from "@/lib/hrOnly";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/attendance/dates";
import { branchPayroll, parseCycle } from "@/lib/payroll/data";
import type { ActionState } from "@/components/form";

const PAY_ROLES = ["owner", "hr_admin", "accounts"] as const;

const adjSchema = z.object({
  employee_id: z.string().uuid(),
  cycle: z.string().regex(/^\d{4}-\d{2}$/),
  kind: z.enum(["addition", "deduction"]),
  label: z.string().trim().min(2, "Say what it is, e.g. Salary advance").max(80),
  amount: z.coerce.number().positive("Enter an amount above zero").max(10_000_000),
  note: z.string().trim().max(300).optional(),
});

export async function addAdjustment(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireRole(...PAY_ROLES);
  const p = adjSchema.safeParse(Object.fromEntries(form.entries()));
  if (!p.success) return { error: p.error.issues[0].message };
  if (user.role === "hr_admin" && (await onlySuperAdmin(user, p.data.employee_id))) return { error: ONLY_SUPER_ADMIN };
  const c = parseCycle(p.data.cycle);
  const supabase = await createClient();
  const { error } = await supabase.from("payroll_adjustments").insert({
    employee_id: p.data.employee_id, cycle_year: c.year, cycle_month: c.month,
    kind: p.data.kind, label: p.data.label, amount: p.data.amount, note: p.data.note || null,
  });
  if (error) return { error: error.message };
  revalidatePath("/payroll", "layout");
  return { message: `${p.data.kind === "addition" ? "Addition" : "Deduction"} saved.` };
}

export async function removeAdjustment(form: FormData) {
  await requireRole(...PAY_ROLES);
  const supabase = await createClient();
  await supabase.from("payroll_adjustments").delete().eq("id", String(form.get("id")));
  revalidatePath("/payroll", "layout");
}

/** Moves a branch's payroll along: submit, send back, approve and lock, mark paid, unlock. */
export async function payrollStep(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireRole(...PAY_ROLES);
  const branchId = String(form.get("branch_id") ?? "");
  const cycle = parseCycle(String(form.get("cycle") ?? ""));
  const step = String(form.get("step") ?? "");
  const note = String(form.get("note") ?? "").trim();
  const supabase = await createClient();

  let { data: run } = await supabase.from("payroll_runs").select("id, status")
    .eq("branch_id", branchId).eq("cycle_year", cycle.year).eq("cycle_month", cycle.month).maybeSingle();
  if (!run) {
    const { data, error } = await supabase.from("payroll_runs")
      .insert({ branch_id: branchId, cycle_year: cycle.year, cycle_month: cycle.month }).select("id, status").single();
    if (error) return { error: error.message };
    run = data;
  }
  const closed = cycle.end < todayIST();
  let error: { message: string } | null = null;
  let message = "";

  if (step === "submit" || step === "lock") {
    if (!closed) return { error: `The ${cycle.name} cycle runs until ${cycle.end}. Payroll can be finalised from the day after.` };
    const { rows } = await branchPayroll(branchId, cycle);
    const held = rows.filter((r) => r.slip.result.held.length);
    if (held.length) {
      return { error: `Fix these first: ${held.slice(0, 5).map((r) => `${r.slip.employee.full_name} (${r.slip.result.held.join(", ")})`).join("; ")}${held.length > 5 ? ` and ${held.length - 5} more` : ""}.` };
    }
    if (step === "submit") {
      ({ error } = await supabase.from("payroll_runs").update({ status: "submitted" }).eq("id", run.id));
      message = "Sent to the Owner for approval.";
    } else {
      if (user.role !== "owner") return { error: "Only the Owner can approve and lock payroll." };
      const lines = rows.map((r) => ({ employee_id: r.slip.employee.id, net: r.slip.result.net, slip: r.slip }));
      ({ error } = await supabase.rpc("lock_payroll", { p_run: run.id, p_lines: lines }));
      message = `Approved and locked. ${lines.length} salary slips are now visible to staff.`;
    }
  } else if (step === "sendback") {
    ({ error } = await supabase.from("payroll_runs").update({ status: "draft", note: note || null }).eq("id", run.id));
    message = "Sent back to draft.";
  } else if (step === "paid") {
    ({ error } = await supabase.from("payroll_runs").update({ status: "paid" }).eq("id", run.id));
    message = "Marked as paid. 🎉";
  } else if (step === "unlock") {
    if (!note) return { error: "Say why it's being unlocked." };
    ({ error } = await supabase.from("payroll_runs").update({ status: "draft", note: `${note} (unlocked ${todayIST()})` }).eq("id", run.id));
    message = "Unlocked. Slips are hidden until it's locked again.";
  } else {
    return { error: "Unknown step." };
  }
  if (error) return { error: error.message };
  revalidatePath("/payroll", "layout");
  revalidatePath("/salary");
  return { message };
}
