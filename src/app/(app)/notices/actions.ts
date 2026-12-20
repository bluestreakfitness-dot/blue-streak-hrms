"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser, requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fromIST } from "@/lib/attendance/dates";
import type { ActionState } from "@/components/form";

const schema = z.object({
  title: z.string().trim().min(3, "Give the notice a title").max(120),
  body: z.string().trim().max(5000),
  publish_date: z.string().optional(),
  publish_time: z.string().optional(),
  expires_on: z.string().optional(),
});

export async function postNotice(_: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  const p = schema.safeParse(Object.fromEntries(form.entries()));
  if (!p.success) return { error: p.error.issues[0].message };
  const branchIds = form.getAll("branch_ids").map(String).filter(Boolean);
  let publishAt = new Date();
  if (p.data.publish_date) {
    const [hh, mm] = (p.data.publish_time || "09:00").split(":").map(Number);
    publishAt = fromIST(p.data.publish_date, hh, mm);
  }
  const supabase = await createClient();
  const { error } = await supabase.from("notices").insert({
    title: p.data.title,
    body: p.data.body,
    branch_ids: branchIds,
    pinned: form.get("pinned") === "on",
    must_ack: form.get("must_ack") === "on",
    publish_at: publishAt.toISOString(),
    expires_on: p.data.expires_on || null,
  });
  if (error) return { error: error.message };
  revalidatePath("/notices");
  revalidatePath("/");
  return { message: publishAt > new Date() ? "Scheduled." : "Posted. Everyone it's meant for sees it now." };
}

export async function deleteNotice(form: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("notices").delete().eq("id", String(form.get("id")));
  revalidatePath("/notices");
  revalidatePath("/");
}

export async function togglePin(form: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("notices").update({ pinned: form.get("pinned") === "true" }).eq("id", String(form.get("id")));
  revalidatePath("/notices");
}

export async function acknowledge(form: FormData) {
  const user = await getCurrentUser();
  const supabase = await createClient();
  const now = new Date().toISOString();
  await supabase.from("notice_reads").upsert({ notice_id: String(form.get("id")), user_id: user.userId, read_at: now, acknowledged_at: now });
  revalidatePath("/notices");
  revalidatePath("/");
}
