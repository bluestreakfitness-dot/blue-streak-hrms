export type AppRole = "owner" | "hr_admin" | "branch_manager" | "accounts" | "employee";

export const ROLE_LABELS: Record<AppRole, string> = {
  owner: "Owner / Super Admin",
  hr_admin: "HR Admin",
  branch_manager: "Branch Manager",
  accounts: "Accounts / Payroll",
  employee: "Employee",
};

export const STAFF_ROLES: AppRole[] = ["owner", "hr_admin", "branch_manager", "accounts"];

export const isAdminRole = (r: AppRole) => r === "owner" || r === "hr_admin";
export const seesPay = (r: AppRole) => r === "owner" || r === "hr_admin" || r === "accounts";
export const seesStaff = (r: AppRole) => r !== "employee";

/** Employees sign in with their employee ID; behind the scenes that maps to this email. */
export const STAFF_LOGIN_DOMAIN = process.env.NEXT_PUBLIC_STAFF_LOGIN_DOMAIN ?? "staff.bluestreak.local";

export function loginEmailFor(idOrEmail: string): string {
  const v = idOrEmail.trim().toLowerCase();
  return v.includes("@") ? v : `${v.replace(/[^a-z0-9._-]/g, "")}@${STAFF_LOGIN_DOMAIN}`;
}
