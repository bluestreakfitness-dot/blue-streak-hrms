import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listBranches } from "@/lib/data";
import { isAdminRole } from "@/lib/roles";
import { EmptyState, PageHeader, Pill } from "@/components/ui";
import { Avatar } from "@/components/Avatar";

export const metadata = { title: "People" };

type Row = {
  id: string;
  employee_code: string;
  full_name: string;
  status: string;
  employment_type: string;
  user_id: string | null;
  branches: { name: string } | null;
  departments: { name: string } | null;
  designations: { name: string } | null;
  shift_templates: { name: string } | null;
  employee_essl_ids: { enrolment_no: string }[];
};

export default async function EmployeesPage({ searchParams }: PageProps<"/employees">) {
  const user = await requireRole("owner", "hr_admin", "branch_manager", "accounts");
  const sp = await searchParams;
  const branch = typeof sp.branch === "string" ? sp.branch : "";
  const status = typeof sp.status === "string" ? sp.status : "current";
  const q = typeof sp.q === "string" ? sp.q.trim() : "";

  const supabase = await createClient();
  let query = supabase.from("employees")
    .select("id, employee_code, full_name, status, employment_type, user_id, branches(name), departments(name), designations(name), shift_templates(name), employee_essl_ids(enrolment_no)")
    .order("full_name");
  if (branch) query = query.eq("branch_id", branch);
  if (status === "current") query = query.neq("status", "exited");
  else if (status) query = query.eq("status", status);
  if (q) query = query.or(`full_name.ilike.%${q.replace(/[%,()]/g, "")}%,employee_code.ilike.%${q.replace(/[%,()]/g, "")}%`);
  const [{ data }, branches] = await Promise.all([query.limit(1000), listBranches()]);
  const rows = (data ?? []) as unknown as Row[];

  return (
    <>
      <PageHeader
        title="People"
        subtitle={`${rows.length} ${rows.length === 1 ? "person" : "people"}`}
        action={isAdminRole(user.role) && <Link href="/employees/new" className="btn-primary">➕ Add employee</Link>}
      />
      <form className="mb-4 grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
        <input name="q" defaultValue={q} placeholder="Search name or employee ID" className="input" />
        <select name="branch" defaultValue={branch} className="input">
          <option value="">All branches</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <select name="status" defaultValue={status} className="input">
          <option value="current">Current staff</option>
          <option value="active">Active</option>
          <option value="on_notice">On notice</option>
          <option value="exited">Exited</option>
          <option value="">Everyone</option>
        </select>
        <button className="btn-secondary">Filter</button>
      </form>

      {rows.length === 0 ? (
        <EmptyState title="Nobody here yet">
          {isAdminRole(user.role) ? <Link href="/employees/new" className="font-semibold text-brand-600">Add the first employee</Link> : "Try another filter."}
        </EmptyState>
      ) : (
        <>
          <ul className="space-y-2 md:hidden">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/employees/${r.id}`} className="card flex items-center gap-3">
                  <Avatar name={r.full_name} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold">{r.full_name}</p>
                    <p className="truncate text-xs text-slate-500">
                      {r.employee_code} · {r.designations?.name ?? r.departments?.name ?? "—"} · {r.branches?.name}
                    </p>
                  </div>
                  <StatusPill status={r.status} />
                </Link>
              </li>
            ))}
          </ul>
          <div className="table-wrap hidden md:block">
            <table>
              <thead>
                <tr><th>Name</th><th>Branch</th><th>Role</th><th>Shift</th><th>eSSL ID</th><th>Login</th><th>Status</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td>
                      <Link href={`/employees/${r.id}`} className="flex items-center gap-3 font-semibold text-slate-900">
                        <Avatar name={r.full_name} />
                        <span>{r.full_name}<span className="block text-xs font-normal text-slate-500">{r.employee_code}</span></span>
                      </Link>
                    </td>
                    <td>{r.branches?.name}</td>
                    <td>{r.designations?.name ?? "—"}<span className="block text-xs text-slate-500">{r.departments?.name}</span></td>
                    <td>{r.shift_templates?.name ?? <Pill tone="amber">No shift</Pill>}</td>
                    <td>{r.employee_essl_ids.map((e) => e.enrolment_no).join(", ") || <Pill tone="amber">Not linked</Pill>}</td>
                    <td>{r.user_id ? <Pill tone="green">Yes</Pill> : <Pill>No</Pill>}</td>
                    <td><StatusPill status={r.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function StatusPill({ status }: { status: string }) {
  if (status === "active") return <Pill tone="green">Active</Pill>;
  if (status === "on_notice") return <Pill tone="amber">On notice</Pill>;
  return <Pill tone="red">Exited</Pill>;
}
