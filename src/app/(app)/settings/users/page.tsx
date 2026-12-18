import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listBranches } from "@/lib/data";
import { ROLE_LABELS, type AppRole } from "@/lib/roles";
import { ActionForm } from "@/components/ActionForm";
import { Field, PageHeader, Pill } from "@/components/ui";
import { grantRole, revokeRole } from "../actions";

export const metadata = { title: "Staff access" };

export default async function UsersPage() {
  const me = await requireRole("owner");
  const supabase = await createClient();
  const [{ data: staff }, { data: emps }, branches] = await Promise.all([
    supabase.from("app_users").select("user_id, role, branch_ids, display_name").neq("role", "employee").order("role"),
    supabase.from("employees").select("id, full_name, employee_code, user_id").neq("status", "exited").order("full_name"),
    listBranches(),
  ]);
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  return (
    <>
      <PageHeader title="Staff access" back={{ href: "/settings", label: "Settings" }}
        subtitle="Everyone with a login sees their own attendance. Roles here add access to other people's records." />
      <div className="grid gap-5 lg:grid-cols-[1fr_400px]">
        <ul className="space-y-3">
          {(staff ?? []).map((s) => (
            <li key={s.user_id} className="card flex items-center justify-between gap-3">
              <div>
                <p className="font-bold">{s.display_name ?? "—"}</p>
                <p className="text-sm text-slate-500">
                  <Pill tone="blue">{ROLE_LABELS[s.role as AppRole]}</Pill>{" "}
                  {s.role === "owner" ? "All branches" : s.branch_ids.length ? s.branch_ids.map((b: string) => branchName.get(b)).join(", ") : "All branches"}
                </p>
              </div>
              {s.user_id !== me.userId && (
                <form action={revokeRole}>
                  <input type="hidden" name="user_id" value={s.user_id} />
                  <button className="text-sm font-semibold text-rose-600">Remove role</button>
                </form>
              )}
            </li>
          ))}
        </ul>
        <section className="card">
          <h2 className="mb-3 font-bold">Give someone a role</h2>
          <ActionForm action={grantRole} submit="Save access">
            <Field label="Employee">
              <select name="employee_id" className="input" defaultValue="">
                <option value="">— or use an email below —</option>
                {(emps ?? []).map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code}){e.user_id ? "" : " · no login yet"}</option>)}
              </select>
            </Field>
            <Field label="Email (for someone who isn't on staff, e.g. your accountant)"><input name="email" type="email" className="input" /></Field>
            <Field label="Password" hint="Only needed when they don't have a login yet. 8+ characters."><input name="password" type="text" className="input" autoComplete="off" /></Field>
            <Field label="Role">
              <select name="role" className="input" defaultValue="hr_admin">
                {(["hr_admin", "branch_manager", "accounts", "owner"] as AppRole[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </select>
            </Field>
            <fieldset>
              <legend className="label">Branches (leave empty for all; Branch Managers need at least one)</legend>
              <div className="grid gap-1">
                {branches.map((b) => (
                  <label key={b.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="branch_ids" value={b.id} className="h-4 w-4 accent-brand-600" /> {b.name}
                  </label>
                ))}
              </div>
            </fieldset>
          </ActionForm>
        </section>
      </div>
    </>
  );
}
