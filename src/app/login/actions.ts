"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loginEmailFor } from "@/lib/roles";
import { hasLeft } from "@/lib/auth";
import { VIEW_COOKIE } from "@/lib/view";
import type { ActionState } from "@/components/form";

export async function signInWithPassword(_: ActionState, form: FormData): Promise<ActionState> {
  const id = String(form.get("id") ?? "").trim();
  const password = String(form.get("password") ?? "");
  if (!id || !password) return { error: "Enter your employee ID (or email) and password." };
  const supabase = await createClient();
  const { data: signedIn, error } = await supabase.auth.signInWithPassword({ email: loginEmailFor(id), password });
  if (error) {
    // Say what went wrong when it isn't simply a wrong password, so setup problems are easy to spot.
    if (error.code === "user_banned") {
      return { error: "This login is closed because the last working day has passed. Contact HR if this is a mistake." };
    }
    if (error.code === "email_not_confirmed") {
      return { error: "This login hasn't been confirmed yet. In Supabase, confirm the user (or re-add it with Auto confirm ticked)." };
    }
    if (error.status === 401 || /api key/i.test(error.message)) {
      return { error: "The app can't talk to its database: the Supabase key in the hosting settings looks wrong." };
    }
    if (!error.status || error.status >= 500 || error.name === "AuthRetryableFetchError") {
      return { error: "The app can't reach its database. Check the Supabase URL in the hosting settings." };
    }
    return { error: "That ID and password don't match. Ask HR to reset your password if you've forgotten it." };
  }
  const { data: emp } = await supabase.from("employees").select("status, exit_date").eq("user_id", signedIn.user.id).maybeSingle();
  if (hasLeft(emp)) {
    await supabase.auth.signOut();
    return { error: "This login is closed because the last working day has passed. Contact HR if this is a mistake." };
  }
  redirect("/");
}

function toE164(mobile: string): string | null {
  const digits = mobile.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  return null;
}

export async function sendOtp(_: ActionState, form: FormData): Promise<ActionState> {
  const phone = toE164(String(form.get("mobile") ?? ""));
  if (!phone) return { error: "Enter a 10-digit mobile number." };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({ phone, options: { shouldCreateUser: false } });
  if (error) return { error: "Couldn't send the code. Check the number, or sign in with your employee ID." };
  return { ok: true, message: phone };
}

export async function verifyOtp(_: ActionState, form: FormData): Promise<ActionState> {
  const phone = String(form.get("phone") ?? "");
  const token = String(form.get("code") ?? "").trim();
  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ phone, token, type: "sms" });
  if (error) return { error: "That code didn't work. Try again or request a new one." };
  redirect("/");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  (await cookies()).delete(VIEW_COOKIE);
  redirect("/login");
}
