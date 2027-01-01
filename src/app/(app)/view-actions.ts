"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { VIEW_COOKIE } from "@/lib/view";

/** HR Admins switch between the HR panel and the app as an ordinary employee sees it. */
export async function switchView(form: FormData) {
  const user = await getCurrentUser();
  const me = form.get("view") === "me";
  if (user.actualRole !== "hr_admin") redirect("/");
  if (me && !user.employeeId) redirect("/?error=no-profile");
  const jar = await cookies();
  if (me) jar.set(VIEW_COOKIE, "me", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  else jar.delete(VIEW_COOKIE);
  revalidatePath("/", "layout");
  redirect("/");
}
