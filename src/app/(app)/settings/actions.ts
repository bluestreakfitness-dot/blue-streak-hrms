"use server";

import { createHash, randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser, requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loginEmailFor, type AppRole } from "@/lib/roles";
import type { ActionState } from "@/components/form";

const time = z.string().regex(/^\d{2}:\d{2}$/, "Times look like 06:00");
const optTime = z.string().optional().transform((v) => v || null).pipe(time.nullable());

const shiftSchema = z.object({
  name: z.string().trim().min(2, "Give the shift a name"),
  branch_id: z.string().transform((v) => v || null),
  kind: z.enum(["straight", "split"]),
  seg1_start: time,
  seg1_end: time,
  seg2_start: optTime,
  seg2_end: optTime,
  late_grace_min: z.coerce.number().int().min(0).max(120),
  early_grace_min: z.coerce.number().int().min(0).max(120),
  full_day_min: z.coerce.number().int().min(30).max(720),
  half_day_min: z.coerce.number().int().min(0).max(720),
  session_based: z.boolean(),
});

export async function saveShift(_: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  const raw = Object.fromEntries(form.entries()) as Record<string, string>;
  raw.full_day_min = String(Math.round(Number(raw.full_day_hours || 6) * 60));
  raw.half_day_min = String(Math.round(Number(raw.half_day_hours || 3) * 60));
  const p = shiftSchema.safeParse({ ...raw, session_based: raw.session_based === "on" });
  if (!p.success) return { error: p.error.issues[0].message };
  const s = p.data;
  if (s.kind === "straight") {
    s.seg2_start = null;
    s.seg2_end = null;
  } else if (!s.seg2_start || !s.seg2_end) {
    return { error: "A split shift needs both halves." };
  }
  if (s.seg1_end <= s.seg1_start || (s.seg2_start && (s.seg2_start < s.seg1_end || s.seg2_end! <= s.seg2_start))) {
    return { error: "Each half must end after it starts, and the second half must start after the first ends." };
  }
  const supabase = await createClient();
  const id = raw.id;
  const { error } = id
    ? await supabase.from("shift_templates").update(s).eq("id", id)
    : await supabase.from("shift_templates").insert(s);
  if (error) return { error: error.message };
  revalidatePath("/settings/shifts");
  return { message: id ? "Shift updated. Attendance recalculates with the new timings." : "Shift added." };
}

export async function toggleShift(form: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("shift_templates").update({ is_active: form.get("active") === "true" }).eq("id", String(form.get("id")));
  revalidatePath("/settings/shifts");
}

export async function saveBranch(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (user.role !== "owner") return { error: "Only the Owner can change branch details." };
  const f = (k: string) => String(form.get(k) ?? "").trim() || null;
  const row = {
    name: f("name"),
    code: f("code"),
    brand: f("brand"),
    kind: f("kind") ?? "fitness_club",
    state: f("state"),
    address: f("address"),
    phone: f("phone"),
    email: f("email"),
    legal_entity: f("legal_entity"),
    gstin: f("gstin"),
    cin: f("cin"),
    opens_at: f("opens_at"),
    closes_at: f("closes_at"),
    is_active: form.get("is_active") === "on",
  };
  if (!row.name || !row.code || !row.brand || !row.state) return { error: "Name, code, brand and state are required." };
  const supabase = await createClient();
  const id = f("id");
  const { error } = id ? await supabase.from("branches").update(row).eq("id", id) : await supabase.from("branches").insert(row);
  if (error) return { error: error.message.includes("branches_code_key") ? "That branch code is already used." : error.message };
  revalidatePath("/settings/branches");
  return { message: "Branch saved." };
}

export async function addHoliday(_: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  const date = String(form.get("holiday_date") ?? "");
  const name = String(form.get("name") ?? "").trim();
  const branchIds = form.getAll("branch_ids").map(String);
  if (!date || !name || branchIds.length === 0) return { error: "Pick a date, a name and at least one branch." };
  const supabase = await createClient();
  const { error } = await supabase.from("holidays")
    .upsert(branchIds.map((b) => ({ branch_id: b, holiday_date: date, name, is_paid: true })), { onConflict: "branch_id,holiday_date" });
  if (error) return { error: error.message };
  revalidatePath("/settings/branches", "layout");
  return { message: `${name} added for ${branchIds.length} branch${branchIds.length > 1 ? "es" : ""}.` };
}

export async function deleteHoliday(form: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("holidays").delete().eq("id", String(form.get("id")));
  revalidatePath("/settings/branches", "layout");
}

export async function addLookup(_: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  const table = form.get("table") === "designations" ? "designations" : "departments";
  const name = String(form.get("name") ?? "").trim();
  if (!name) return { error: "Enter a name." };
  const supabase = await createClient();
  const row: Record<string, string | null> = { name };
  if (table === "designations") {
    const dept = String(form.get("department_id") ?? "");
    if (!dept) return { error: "Pick the department this designation belongs to." };
    row.department_id = dept === "none" ? null : dept;
  }
  const { error } = await supabase.from(table).insert(row);
  if (error) return { error: error.message.includes("unique") ? `${name} already exists${table === "designations" ? " in that department" : ""}.` : error.message };
  revalidatePath("/settings/lists");
  return { message: `${name} added.` };
}

// ---------------------------------------------------------------------------
// Staff roles (Owner only)
// ---------------------------------------------------------------------------
export async function grantRole(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await getCurrentUser();
  if (me.role !== "owner") return { error: "Only the Owner can give staff roles." };
  const role = String(form.get("role")) as AppRole;
  if (!["owner", "hr_admin", "branch_manager", "accounts"].includes(role)) return { error: "Pick a role." };
  const branchIds = form.getAll("branch_ids").map(String).filter(Boolean);
  if (role === "branch_manager" && branchIds.length === 0) return { error: "Pick the branches this manager looks after." };
  const employeeId = String(form.get("employee_id") ?? "");
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");

  const admin = createAdminClient();
  let userId: string | null = null;
  let displayName: string | null = null;

  if (employeeId) {
    const { data: emp } = await admin.from("employees").select("id, user_id, full_name, employee_code, mobile").eq("id", employeeId).single();
    if (!emp) return { error: "Employee not found." };
    displayName = emp.full_name;
    userId = emp.user_id;
    if (!userId) {
      if (password.length < 8) return { error: "This employee has no login yet. Enter a password (8+ characters) to create one." };
      const { data, error } = await admin.auth.admin.createUser({
        email: loginEmailFor(emp.employee_code), password, email_confirm: true, user_metadata: { full_name: emp.full_name },
      });
      if (error || !data.user) return { error: error?.message ?? "Couldn't create the login." };
      userId = data.user.id;
      await admin.from("employees").update({ user_id: userId }).eq("id", emp.id);
    }
  } else if (email) {
    if (password.length < 8) return { error: "Enter a password (8+ characters) for this login." };
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !data.user) {
      return { error: error?.message.includes("already") ? "That email already has a login. Pick them from the employee list instead." : error?.message ?? "Couldn't create the login." };
    }
    userId = data.user.id;
    displayName = email;
  } else {
    return { error: "Pick an employee or enter an email." };
  }

  const { error } = await admin.from("app_users").upsert({
    user_id: userId,
    role,
    branch_ids: role === "owner" ? [] : branchIds,
    ...(displayName ? { display_name: displayName } : {}),
  });
  if (error) return { error: error.message };
  revalidatePath("/settings/users");
  return { message: "Access saved." };
}

export async function revokeRole(form: FormData) {
  const me = await getCurrentUser();
  if (me.role !== "owner") return;
  const userId = String(form.get("user_id"));
  if (userId === me.userId) return; // never lock yourself out
  const admin = createAdminClient();
  const { data: emp } = await admin.from("employees").select("id").eq("user_id", userId).maybeSingle();
  if (emp) await admin.from("app_users").update({ role: "employee", branch_ids: [] }).eq("user_id", userId);
  else await admin.from("app_users").delete().eq("user_id", userId);
  revalidatePath("/settings/users");
}

// ---------------------------------------------------------------------------
// Sync Agents
// ---------------------------------------------------------------------------
export type AgentState = (NonNullable<ActionState> & { token?: string }) | null;

export async function createAgent(_: AgentState, form: FormData): Promise<AgentState> {
  await requireAdmin();
  const branchId = String(form.get("branch_id") ?? "");
  const name = String(form.get("name") ?? "").trim() || "eTimeTrack PC";
  if (!branchId) return { error: "Pick the branch whose PC runs eTimeTrack Lite." };
  const token = `bsa_${randomBytes(24).toString("base64url")}`;
  const supabase = await createClient();
  const { error } = await supabase.from("sync_agents").insert({
    branch_id: branchId,
    name,
    token_hash: createHash("sha256").update(token).digest("hex"),
  });
  if (error) return { error: error.message };
  revalidatePath("/settings/sync");
  return { message: "Agent created. Copy the token now: it is shown only once.", token };
}

export async function toggleAgent(form: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("sync_agents").update({ is_active: form.get("active") === "true" }).eq("id", String(form.get("id")));
  revalidatePath("/settings/sync");
}

/** Moves one eSSL machine (as reported by a Sync Agent) to another branch, along with the punches
 *  that agent already sent from it, so attendance shows up under the right branch. */
export async function setDeviceBranch(form: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  const id = String(form.get("id"));
  const to = String(form.get("branch_id"));
  const { data: device } = await supabase.from("devices").select("device_ref, branch_id, agent_id").eq("id", id).maybeSingle();
  if (!device || device.branch_id === to) return;
  const { data: agent } = await supabase.from("sync_agents").select("branch_id").eq("id", device.agent_id).maybeSingle();
  await supabase.from("devices").update({ branch_id: to }).eq("id", id);
  // raw_punches has no update policy for signed-in users, so the move runs with the admin client.
  const admin = createAdminClient();
  const from = [...new Set([device.branch_id, agent?.branch_id].filter(Boolean))];
  await admin.from("raw_punches").update({ branch_id: to })
    .in("branch_id", from).eq("device_ref", device.device_ref).eq("source", "agent");
  revalidatePath("/settings/sync");
}
