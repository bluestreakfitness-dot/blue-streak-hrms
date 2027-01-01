import "server-only";
import type { CurrentUser } from "./auth";
import { createClient } from "./supabase/server";

export async function myBranch(user: CurrentUser): Promise<string | null> {
  if (!user.employeeId) return null;
  const supabase = await createClient();
  const { data } = await supabase.from("employees").select("branch_id").eq("id", user.employeeId).maybeSingle();
  return (data?.branch_id as string | undefined) ?? null;
}

/** Notices for every branch or for this one. Row level security shows HR all of them, so their personal view narrows it. */
export function forMyBranch<Q extends { or: (filter: string) => Q }>(query: Q, branchId: string | null): Q {
  return query.or(branchId ? `branch_ids.eq.{},branch_ids.cs.{${branchId}}` : "branch_ids.eq.{}");
}
