"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export type NavItem = { href: string; label: string; icon: string };

export function AppShell({ nav, user, signOut, children }: {
  nav: NavItem[];
  user: { name: string; roleLabel: string };
  signOut: () => Promise<void>;
  children: ReactNode;
}) {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));
  const mobileNav = nav.slice(0, 5);

  return (
    <div className="min-h-dvh lg:flex">
      <aside className="sticky top-0 hidden print:hidden h-dvh w-64 shrink-0 flex-col border-r border-slate-200 bg-white px-3 py-5 lg:flex">
        <Brand />
        <nav className="mt-6 flex flex-1 flex-col gap-1">
          {nav.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                active(n.href) ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <span className="text-lg" aria-hidden>{n.icon}</span>
              {n.label}
            </Link>
          ))}
        </nav>
        <UserBox user={user} signOut={signOut} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex print:hidden items-center justify-between border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
          <Brand />
          <form action={signOut}>
            <button className="text-sm font-semibold text-slate-500">Sign out</button>
          </form>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-28 sm:px-6 lg:pb-10 print:p-0">{children}</main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-30 grid print:hidden border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
        style={{ gridTemplateColumns: `repeat(${mobileNav.length}, minmax(0, 1fr))` }}>
        {mobileNav.map((n) => (
          <Link key={n.href} href={n.href}
            className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold ${active(n.href) ? "text-brand-600" : "text-slate-500"}`}>
            <span className="text-xl" aria-hidden>{n.icon}</span>
            {n.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2 px-2">
      <img src="/icons/icon.svg" alt="" className="h-8 w-8" />
      <span className="text-lg font-extrabold tracking-tight">
        Blue <span className="text-brand-600">Streak</span>
      </span>
    </Link>
  );
}

function UserBox({ user, signOut }: { user: { name: string; roleLabel: string }; signOut: () => Promise<void> }) {
  return (
    <div className="rounded-2xl bg-slate-50 p-3">
      <p className="truncate text-sm font-bold">{user.name}</p>
      <p className="text-xs text-slate-500">{user.roleLabel}</p>
      <form action={signOut} className="mt-2">
        <button className="text-xs font-semibold text-brand-600">Sign out</button>
      </form>
    </div>
  );
}
