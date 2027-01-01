import "server-only";
import { cache } from "react";
import type { CurrentUser } from "./auth";
import { createClient } from "./supabase/server";

/**
 * Employees whose login is an HR Admin. Their leave, fixes, pay and exit are only for the Super Admin
 * (Owner) to decide (Vishal, 1 Jan 2027). Empty until the migration that adds the function is run.
 */
export const hrEmployeeIds = cache(async (): Promise<Set<string>> => {
  const supabase = await createClient();
  const { data } = await supabase.rpc("hr_employee_ids");
  return new Set((data ?? []) as string[]);
});

/** Is this person's leave, attendance, pay and exit out of the signed-in user's hands? The database checks the same. */
export async function onlySuperAdmin(user: CurrentUser, employeeId: string): Promise<boolean> {
  if (user.role === "owner") return false;
  return (user.actualRole === "hr_admin" && employeeId === user.employeeId) || (await hrEmployeeIds()).has(employeeId);
}

export const ONLY_SUPER_ADMIN = "Only the Super Admin can do this for an HR Admin.";
