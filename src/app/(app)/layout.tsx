import { AppShell, type NavItem } from "@/components/AppShell";
import { getCurrentUser } from "@/lib/auth";
import { isAdminRole, ROLE_LABELS, seesPay } from "@/lib/roles";
import { waitingRequestCount } from "@/lib/requestCount";
import { signOut } from "../login/actions";
import { switchView } from "./view-actions";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await getCurrentUser();
  const nav: NavItem[] = [{ href: "/", label: "Home", icon: "🏠" }];
  if (user.role === "employee") {
    if (user.employeeId) {
      nav.push({ href: `/employees/${user.employeeId}`, label: "My attendance", icon: "📅" });
      nav.push({ href: "/leave", label: "Leave", icon: "🌴" });
      nav.push({ href: "/salary", label: "Salary", icon: "💰" });
    }
    nav.push({ href: "/notices", label: "Notices", icon: "📢" });
    nav.push({ href: "/puzzle", label: "Puzzle", icon: "🧩" });
  } else {
    nav.push({ href: "/employees", label: "People", icon: "👥" });
    nav.push({ href: "/attendance", label: "Attendance", icon: "📅" });
    if (user.role !== "accounts") nav.push({ href: "/requests", label: "Requests", icon: "📨" });
    if (seesPay(user.role)) nav.push({ href: "/payroll", label: "Payroll", icon: "💰" });
    if (seesPay(user.role)) nav.push({ href: "/offers", label: "Offer letters", icon: "✉️" });
    if (user.role === "owner") nav.push({ href: "/approvals", label: "Salary approvals", icon: "✅" });
    nav.push({ href: "/notices", label: "Notice board", icon: "📢" });
    nav.push({ href: "/puzzle", label: "Weekly puzzle", icon: "🧩" });
    if (isAdminRole(user.role)) {
      nav.push({ href: "/attendance/import", label: "Import", icon: "⬆️" });
      nav.push({ href: "/settings", label: "Settings", icon: "⚙️" });
    }
    // HR Admins have the switch at the top for this.
    if (user.employeeId && user.role !== "hr_admin") {
      nav.push({ href: `/employees/${user.employeeId}`, label: "My profile", icon: "🙂" });
      nav.push({ href: "/leave", label: "My leave", icon: "🌴" });
      nav.push({ href: "/salary", label: "My salary", icon: "🧾" });
    }
  }
  return (
    <AppShell nav={nav} badges={{ requests: await waitingRequestCount() }}
      viewSwitch={user.actualRole === "hr_admin" ? { personal: user.role === "employee", action: switchView } : null}
      user={{ name: user.name, roleLabel: ROLE_LABELS[user.role] }} signOut={signOut}>
      {children}
    </AppShell>
  );
}
