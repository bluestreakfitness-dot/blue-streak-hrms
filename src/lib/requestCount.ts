import "server-only";
import { cache } from "react";
import { getCurrentUser } from "./auth";
import { hrEmployeeIds } from "./hrOnly";
import { isAdminRole } from "./roles";
import { createClient } from "./supabase/server";

/** What the Waiting tab on Requests shows: which statuses, and whose requests are left out. */
export async function waitingScope() {
  const user = await getCurrentUser();
  const admin = isAdminRole(user.role);
  const hidden = user.role === "owner" ? new Set<string>() : new Set([...(await hrEmployeeIds()), ...(user.employeeId ? [user.employeeId] : [])]);
  return {
    steps: admin ? ["pending", "recommended"] : ["pending"],
    dutySteps: admin ? ["pending", "referred"] : ["referred"],
    /** Your own requests, and HR Admins' (only the Super Admin handles those). */
    shows: (r: { employee_id: string }) => !hidden.has(r.employee_id),
  };
}

/** Leave + attendance fixes + shift changes and official duty waiting: the red number on Requests. */
export const waitingRequestCount = cache(async (): Promise<number> => {
  const user = await getCurrentUser();
  if (user.role === "employee" || user.role === "accounts") return 0;
  const supabase = await createClient();
  const scope = await waitingScope();
  const lists = await Promise.all([
    supabase.from("leave_requests").select("employee_id").in("status", scope.steps),
    supabase.from("attendance_corrections").select("employee_id").in("status", scope.steps),
    supabase.from("duty_requests").select("employee_id").in("status", scope.dutySteps),
  ]);
  return lists.reduce((n, l) => n + (l.data ?? []).filter(scope.shows).length, 0);
});
