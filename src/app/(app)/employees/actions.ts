"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getCurrentUser, hasLeft, requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ONLY_SUPER_ADMIN, onlySuperAdmin } from "@/lib/hrOnly";
import { loginEmailFor } from "@/lib/roles";
import { cycleForDate } from "@/lib/attendance/cycle";
import { todayIST } from "@/lib/attendance/dates";
import type { ActionState } from "@/components/form";
import { normEnrolment } from "@/lib/import/types";

const opt = z.string().optional().transform((v) => (v?.trim() ? v.trim() : null));
const optDate = z.string().optional().transform((v) => v?.trim() ?? "").pipe(z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "Dates look like 2026-12-31")).transform((v) => (v === "" ? null : v));

const employeeSchema = z.object({
  employee_code: z.string().trim().min(1, "Employee ID is required").max(20).regex(/^[A-Za-z0-9._-]+$/, "Employee ID: letters, numbers, dot, dash or underscore only"),
  full_name: z.string().trim().min(2, "Full name is required"),
  date_of_birth: optDate,
  gender: z.enum(["male", "female", "other", ""]).transform((v) => (v === "" ? null : v)),
  mobile: z.string().trim().transform((v) => v.replace(/\D/g, "")).refine((v) => v === "" || v.length === 10, "Mobile must have 10 digits")
    .transform((v) => (v === "" ? null : v)),
  personal_email: z.string().trim().refine((v) => v === "" || /^\S+@\S+\.\S+$/.test(v), "Email looks wrong").transform((v) => (v === "" ? null : v)),
  emergency_contact_name: opt,
  emergency_contact_phone: opt,
  branch_id: z.string().uuid("Pick a branch"),
  department_id: opt,
  designation_id: opt,
  employment_type: z.enum(["full_time", "part_time", "instructor"]),
  date_of_joining: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date of joining is required"),
  probation_months: z.coerce.number().int().min(0).max(12),
  notice_period_days: z.coerce.number().int().min(0).max(180),
  shift_template_id: opt,
  weekly_off: z.coerce.number().int().min(0).max(6),
  salary_type: z.enum(["simple", "structured"]),
});

const privateSchema = z.object({
  address: opt,
  pan: z.string().trim().toUpperCase().refine((v) => v === "" || /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v), "PAN looks wrong (e.g. ABCDE1234F)")
    .transform((v) => (v === "" ? null : v)),
  aadhaar_last4: z.string().trim().refine((v) => v === "" || /^\d{4}$/.test(v), "Aadhaar: enter only the last 4 digits")
    .transform((v) => (v === "" ? null : v)),
  bank_account_no: opt,
  bank_ifsc: z.string().trim().toUpperCase().refine((v) => v === "" || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v), "IFSC looks wrong (e.g. SBIN0001234)")
    .transform((v) => (v === "" ? null : v)),
  bank_account_name: opt,
});

function firstError(e: z.ZodError) {
  return e.issues[0]?.message ?? "Please check the form";
}

function formObject(form: FormData) {
  return Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
}

export async function saveEmployee(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireAdmin();
  const raw = formObject(form);
  const parsed = employeeSchema.safeParse(raw);
  if (!parsed.success) return { error: firstError(parsed.error) };
  const priv = privateSchema.safeParse(raw);
  if (!priv.success) return { error: firstError(priv.error) };

  const supabase = await createClient();
  const id = raw.id || null;
  let employeeId: string;

  if (id) {
    const { error } = await supabase.from("employees").update(parsed.data).eq("id", id);
    if (error) return { error: dbError(error.message) };
    employeeId = id;
  } else {
    const { data, error } = await supabase.from("employees").insert(parsed.data).select("id").single();
    if (error) return { error: dbError(error.message) };
    employeeId = data.id;

    const essl = normEnrolment(raw.enrolment_no ?? "");
    if (essl) {
      const { error: e2 } = await supabase.from("employee_essl_ids")
        .insert({ employee_id: employeeId, branch_id: parsed.data.branch_id, enrolment_no: essl });
      if (e2) return { error: `Employee saved, but the eSSL ID wasn't: ${dbError(e2.message)}` };
    }
    if (raw.offer_id) {
      // Joined from an offer letter: link it, and mark it accepted.
      await supabase.from("offers").update({ employee_id: employeeId, status: "accepted" }).eq("id", raw.offer_id);
    }
    const salary = Number(raw.monthly_total || 0);
    if (salary > 0) {
      await supabase.from("salary_versions").insert({
        employee_id: employeeId,
        effective_from: parsed.data.date_of_joining,
        salary_type: "simple",
        monthly_total: salary,
        reason: "Salary at joining",
        status: user.role === "owner" ? "approved" : "pending",
      });
    }
  }

  const { error: pe } = await supabase.from("employee_private").upsert({ employee_id: employeeId, ...priv.data });
  if (pe) return { error: `Saved, but private details weren't: ${dbError(pe.message)}` };

  revalidatePath("/employees");
  redirect(`/employees/${employeeId}`);
}

function dbError(msg: string) {
  if (msg.includes("employees_employee_code_key")) return "That employee ID is already used.";
  if (msg.includes("employee_essl_ids_branch_id_enrolment_no_key")) return "That eSSL ID is already linked to someone at this branch.";
  if (msg.includes("row-level security")) return "You don't have access to that branch.";
  return msg;
}

export async function addEsslId(_: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  const employeeId = String(form.get("employee_id"));
  const branchId = String(form.get("branch_id"));
  const enrolment = normEnrolment(String(form.get("enrolment_no") ?? ""));
  if (!enrolment) return { error: "Enter the eSSL enrolment number." };
  const supabase = await createClient();
  const { error } = await supabase.from("employee_essl_ids").insert({ employee_id: employeeId, branch_id: branchId, enrolment_no: enrolment });
  if (error) return { error: dbError(error.message) };
  revalidatePath(`/employees/${employeeId}`);
  return { message: `Linked eSSL ID ${enrolment}. Their past punches now count.` };
}

export async function removeEsslId(form: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("employee_essl_ids").delete().eq("id", String(form.get("id")));
  revalidatePath(`/employees/${String(form.get("employee_id"))}`);
}

export async function setLoginPassword(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireAdmin();
  const employeeId = String(form.get("employee_id"));
  const password = String(form.get("password") ?? "");
  if (password.length < 8) return { error: "Use at least 8 characters." };

  // Read through the caller's own client first: row level security confirms they manage this branch.
  const supabase = await createClient();
  const { data: emp } = await supabase.from("employees").select("id, employee_code, full_name, mobile, user_id, status, exit_date").eq("id", employeeId).maybeSingle();
  if (!emp) return { error: "Employee not found." };
  if (hasLeft(emp)) return { error: "This person has left, so their login stays closed." };

  const admin = createAdminClient();
  if (emp.user_id) {
    if (user.role !== "owner" && emp.user_id !== user.userId) {
      const { data: target } = await admin.from("app_users").select("role").eq("user_id", emp.user_id).maybeSingle();
      if (target?.role === "owner" || target?.role === "hr_admin") return { error: "Only the Super Admin can reset this person's password." };
    }
    const { error } = await admin.auth.admin.updateUserById(emp.user_id, { password });
    if (error) return { error: error.message };
    return { message: "Password changed. Share it with them privately." };
  }
  const { data: created, error } = await admin.auth.admin.createUser({
    email: loginEmailFor(emp.employee_code),
    password,
    email_confirm: true,
    ...(emp.mobile ? { phone: `+91${emp.mobile}`, phone_confirm: true } : {}),
    user_metadata: { full_name: emp.full_name },
  });
  if (error || !created.user) return { error: error?.message ?? "Couldn't create the login." };
  const { error: e2 } = await admin.from("app_users")
    .upsert({ user_id: created.user.id, role: "employee", display_name: emp.full_name });
  const { error: e3 } = await admin.from("employees").update({ user_id: created.user.id }).eq("id", emp.id);
  if (e2 || e3) return { error: (e2 ?? e3)!.message };
  revalidatePath(`/employees/${employeeId}`);
  return { message: `Login created. They sign in with employee ID ${emp.employee_code} and this password.` };
}

export async function requestSalary(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireAdmin();
  const employeeId = String(form.get("employee_id"));
  const amount = Number(form.get("monthly_total"));
  const effective = String(form.get("effective_from") ?? "");
  const reason = String(form.get("reason") ?? "").trim() || null;
  if (await onlySuperAdmin(user, employeeId)) return { error: ONLY_SUPER_ADMIN };
  if (!(amount > 0)) return { error: "Enter the new total monthly salary." };
  const openCycleStart = cycleForDate(todayIST()).start;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effective) || effective < openCycleStart) {
    return { error: `The effective date must be ${openCycleStart} (start of the open cycle) or later.` };
  }
  const supabase = await createClient();
  const { error } = await supabase.from("salary_versions").insert({
    employee_id: employeeId,
    effective_from: effective,
    salary_type: "simple",
    monthly_total: amount,
    reason,
    status: user.role === "owner" ? "approved" : "pending",
  });
  if (error) return { error: error.message };
  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/approvals");
  return { message: user.role === "owner" ? "Salary saved." : "Sent to the Owner for approval. The current salary applies until then." };
}

export async function decideSalary(form: FormData) {
  const user = await getCurrentUser();
  if (user.role !== "owner") return;
  const supabase = await createClient();
  await supabase.from("salary_versions").update({
    status: form.get("decision") === "approve" ? "approved" : "rejected",
    decision_note: String(form.get("note") ?? "").trim() || null,
  }).eq("id", String(form.get("id")));
  revalidatePath("/approvals");
  revalidatePath("/");
}

export async function markExit(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireAdmin();
  const employeeId = String(form.get("employee_id"));
  if (await onlySuperAdmin(user, employeeId)) return { error: ONLY_SUPER_ADMIN };
  const exitDate = String(form.get("exit_date") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(exitDate)) return { error: "Pick the last working day." };
  const supabase = await createClient();
  const status = exitDate < todayIST() ? "exited" : "on_notice";
  const { data: emp, error } = await supabase.from("employees").update({ exit_date: exitDate, status }).eq("id", employeeId)
    .select("user_id").maybeSingle();
  if (error) return { error: error.message };
  revalidatePath(`/employees/${employeeId}`);
  if (status === "on_notice") {
    return { message: "Marked as on notice. Their login works until the last working day, then closes." };
  }
  // Already gone: also block the account in Supabase, so an open session can't be renewed.
  // The app refuses them regardless (see hasLeft), so a failure here isn't fatal.
  let note = "";
  if (emp?.user_id) {
    try {
      const { error: banError } = await createAdminClient().auth.admin.updateUserById(emp.user_id, { ban_duration: "876000h" });
      if (banError) note = ` (Supabase didn't block the account: ${banError.message}; the app still refuses it.)`;
    } catch (e) {
      note = ` (Supabase didn't block the account: ${e instanceof Error ? e.message : e}; the app still refuses it.)`;
    }
  }
  return { message: `Marked as exited. Their login is closed.${note}` };
}

// ---------------------------------------------------------------------------
// Group class instructors paid per class
// ---------------------------------------------------------------------------
const classSchema = z.object({
  employee_id: z.string().uuid(),
  branch_id: z.string().uuid("Pick the branch"),
  name: z.string().trim().min(2, "Name the class, e.g. Morning yoga"),
  start_time: z.string().regex(/^\d{2}:\d{2}$/, "Enter the start time"),
  end_time: z.string().regex(/^\d{2}:\d{2}$/, "Enter the end time"),
  rate: z.coerce.number().min(0, "Rate can't be negative").max(100000),
});

export async function addClass(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireAdmin();
  const p = classSchema.safeParse(Object.fromEntries(form.entries()));
  if (!p.success) return { error: p.error.issues[0].message };
  if (await onlySuperAdmin(user, p.data.employee_id)) return { error: ONLY_SUPER_ADMIN };
  if (p.data.end_time <= p.data.start_time) return { error: "The class must end after it starts." };
  const days = form.getAll("days").map(Number).filter((d) => d >= 0 && d <= 6);
  if (days.length === 0) return { error: "Tick the days the class runs on." };
  const supabase = await createClient();
  const { error } = await supabase.from("instructor_classes").insert({ ...p.data, days });
  if (error) return { error: dbError(error.message) };
  revalidatePath(`/employees/${p.data.employee_id}`);
  return { message: `${p.data.name} added. Attendance now counts classes instead of the shift.` };
}

export async function removeClass(form: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("instructor_classes").update({ is_active: false }).eq("id", String(form.get("id")));
  revalidatePath(`/employees/${String(form.get("employee_id"))}`);
}
