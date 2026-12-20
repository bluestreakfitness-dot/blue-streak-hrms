"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/components/form";

const opt = z.string().trim().optional().transform((v) => (v ? v : null));

const offerSchema = z.object({
  branch_id: z.string().uuid("Pick the branch"),
  salutation: z.enum(["Mr.", "Ms.", "Mrs."]),
  candidate_name: z.string().trim().min(2, "Enter the candidate's name"),
  candidate_address: opt,
  candidate_mobile: z.string().trim().transform((v) => v.replace(/\D/g, "")).refine((v) => v === "" || v.length === 10, "Mobile must have 10 digits")
    .transform((v) => (v === "" ? null : v)),
  candidate_email: z.string().trim().refine((v) => v === "" || /^\S+@\S+\.\S+$/.test(v), "Email looks wrong").transform((v) => (v === "" ? null : v)),
  designation: z.string().trim().min(2, "Enter the position"),
  department_id: opt,
  monthly_salary: z.coerce.number().positive("Enter the monthly salary"),
  joining_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the joining date"),
  letter_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the letter date"),
  shift_text: z.string().trim().min(3, "Enter the shift timing, e.g. 11:00 AM to 08:00 PM"),
  training_days: z.coerce.number().int().min(0).max(60),
  probation_months: z.coerce.number().int().min(0).max(12),
  notice_months: z.coerce.number().int().min(0).max(6),
  uniform_cost: z.coerce.number().min(0).max(100000),
  accept_hours: z.coerce.number().int().min(1).max(720),
  duties: z.string().trim().min(10, "Add the duties for this position"),
  hr_email: z.string().trim().refine((v) => v === "" || /^\S+@\S+\.\S+$/.test(v), "HR email looks wrong").transform((v) => (v === "" ? null : v)),
  signatory: z.string().trim().min(2).default("Authorized Signatory"),
});

export async function saveOffer(_: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  const raw = Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
  const p = offerSchema.safeParse(raw);
  if (!p.success) return { error: p.error.issues[0].message };
  const supabase = await createClient();
  let id = raw.id || "";
  if (id) {
    const { error } = await supabase.from("offers").update(p.data).eq("id", id).in("status", ["draft", "sent"]);
    if (error) return { error: error.message };
  } else {
    const { data, error } = await supabase.from("offers").insert(p.data).select("id").single();
    if (error) return { error: error.message.includes("row-level security") ? "You don't manage that branch." : error.message };
    id = data.id;
  }
  revalidatePath("/offers");
  redirect(`/offers/${id}`);
}

export async function setOfferStatus(form: FormData) {
  await requireAdmin();
  const status = String(form.get("status"));
  if (!["draft", "sent", "declined", "withdrawn", "accepted"].includes(status)) return;
  const supabase = await createClient();
  await supabase.from("offers").update({ status }).eq("id", String(form.get("id")));
  revalidatePath("/offers");
  revalidatePath(`/offers/${String(form.get("id"))}`);
}
