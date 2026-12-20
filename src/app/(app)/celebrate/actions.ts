"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export async function sendWish(form: FormData) {
  const user = await getCurrentUser();
  const occasion = String(form.get("occasion"));
  if (occasion !== "birthday" && occasion !== "anniversary") return;
  const message = String(form.get("message") ?? "").trim().slice(0, 200) || null;
  const supabase = await createClient();
  await supabase.from("wishes").upsert({
    employee_id: String(form.get("employee_id")), occasion, year: Number(form.get("year")),
    from_user: user.userId, from_name: user.name, message,
  }, { onConflict: "employee_id,occasion,year,from_user", ignoreDuplicates: true });
  revalidatePath("/");
}
