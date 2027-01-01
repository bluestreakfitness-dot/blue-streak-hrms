import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "./supabase/server";
import { isAdminRole, type AppRole } from "./roles";
import { todayIST } from "./attendance/dates";
import { VIEW_COOKIE } from "./view";

/** Someone whose last working day has passed (or who is marked exited) can no longer sign in. */
export function hasLeft(emp: { status?: string | null; exit_date?: string | null } | null, today = todayIST()): boolean {
  return Boolean(emp && (emp.status === "exited" || (emp.exit_date && emp.exit_date < today)));
}

export type CurrentUser = {
  userId: string;
  email: string | null;
  /** What the screens go by: "employee" while an HR Admin is on their personal profile. */
  role: AppRole;
  /** The login's real role, whatever the view. */
  actualRole: AppRole;
  branchIds: string[];
  employeeId: string | null;
  name: string;
};

/** The signed-in user with their role. Redirects to /login when signed out. Cached per request. */
export const getCurrentUser = cache(async (): Promise<CurrentUser> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect("/login");

  const [{ data: appUser, error: roleError }, { data: emp }] = await Promise.all([
    supabase.from("app_users").select("role, branch_ids, display_name").eq("user_id", claims.sub).maybeSingle(),
    supabase.from("employees").select("id, full_name, status, exit_date").eq("user_id", claims.sub).maybeSingle(),
  ]);
  if (roleError) {
    // Usually missing table grants (see supabase/migrations/*_api_grants.sql), not a missing role.
    console.error("Couldn't read app_users:", roleError.message);
    redirect("/login?error=db-access");
  }
  if (!appUser) redirect("/login?error=no-access");
  if (hasLeft(emp)) redirect("/login?error=left");

  const actualRole = appUser.role as AppRole;
  const personal = actualRole === "hr_admin" && Boolean(emp) && (await cookies()).get(VIEW_COOKIE)?.value === "me";
  return {
    userId: claims.sub,
    email: (claims.email as string | undefined) ?? null,
    role: personal ? "employee" : actualRole,
    actualRole,
    branchIds: appUser.branch_ids ?? [],
    employeeId: emp?.id ?? null,
    name: appUser.display_name || emp?.full_name || (claims.email as string | undefined) || "You",
  };
});

export async function requireRole(...roles: AppRole[]): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!roles.includes(user.role)) redirect("/?error=forbidden");
  return user;
}

export async function requireAdmin(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!isAdminRole(user.role)) redirect("/?error=forbidden");
  return user;
}
