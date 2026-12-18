import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { PageHeader } from "@/components/ui";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requireAdmin();
  const items = [
    { href: "/settings/shifts", icon: "🕒", title: "Shifts", text: "Straight and split shift timings, grace minutes and full-day hours." },
    { href: "/settings/branches", icon: "🏢", title: "Branches and holidays", text: "Branch details, letterhead info and each branch's public holidays." },
    { href: "/settings/lists", icon: "🗂️", title: "Departments and designations", text: "The choices on the employee form." },
    { href: "/settings/sync", icon: "🔄", title: "eSSL Sync Agents", text: "Connect each eTimeTrack Lite PC so punches arrive every few minutes." },
    ...(user.role === "owner" ? [{ href: "/settings/users", icon: "🔐", title: "Staff access", text: "Who is HR, Branch Manager or Accounts, and for which branches." }] : []),
  ];
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map((i) => (
          <Link key={i.href} href={i.href} className="card flex gap-3 transition hover:border-brand-300 hover:shadow-md">
            <span className="text-2xl" aria-hidden>{i.icon}</span>
            <span>
              <span className="block font-bold">{i.title}</span>
              <span className="text-sm text-slate-500">{i.text}</span>
            </span>
          </Link>
        ))}
      </div>
    </>
  );
}
