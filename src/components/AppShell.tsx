"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

export type NavItem = { href: string; label: string; icon: string };
/** A new object each time the server renders the menu, so a fresher number replaces a polled one. */
export type Badges = { requests: number };
export type ViewSwitch = { personal: boolean; action: (form: FormData) => Promise<void> };

const REQUESTS = "/requests";
const POLL_MS = 60_000;

export function AppShell({ nav, badges, viewSwitch, user, signOut, children }: {
  nav: NavItem[];
  badges: Badges;
  /** HR Admins only: HR Admin panel or their own employee profile. */
  viewSwitch: ViewSwitch | null;
  user: { name: string; roleLabel: string };
  signOut: () => Promise<void>;
  children: ReactNode;
}) {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));
  // Five fit along the bottom of a phone; with more, the fifth opens the rest.
  const mobileNav = nav.length > 5 ? nav.slice(0, 4) : nav;
  const rest = nav.slice(mobileNav.length);
  const [moreOn, setMoreOn] = useState<string | null>(null);
  const moreOpen = moreOn === path; // closes by itself when the page changes
  const waiting = useWaitingCount(badges, nav.some((n) => n.href === REQUESTS), path);
  const count = (n: NavItem) => (n.href === REQUESTS ? waiting : 0);

  return (
    <div className="min-h-dvh lg:flex">
      <aside className="sticky top-0 hidden print:hidden h-dvh w-64 shrink-0 flex-col border-r border-slate-200 bg-white px-3 py-5 lg:flex">
        <Brand />
        {viewSwitch && <div className="mt-5"><Switch {...viewSwitch} /></div>}
        <nav className="mt-6 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {nav.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                active(n.href) ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <span className="text-lg" aria-hidden>{n.icon}</span>
              <span className="relative">{n.label}<Badge n={count(n)} className="-top-2.5 left-full ml-0.5" /></span>
            </Link>
          ))}
        </nav>
        <UserBox user={user} signOut={signOut} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 print:hidden border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex items-center justify-between">
            <Brand />
            <form action={signOut}>
              <button className="text-sm font-semibold text-slate-500">Sign out</button>
            </form>
          </div>
          {viewSwitch && <div className="mt-2"><Switch {...viewSwitch} /></div>}
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-28 sm:px-6 lg:pb-10 print:p-0">{children}</main>
      </div>

      {moreOpen && (
        <div className="fixed inset-0 z-30 print:hidden lg:hidden">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-slate-900/40" onClick={() => setMoreOn(null)} />
          <div id="more-menu" className="absolute inset-x-0 bottom-0 max-h-[80dvh] overflow-y-auto rounded-t-3xl bg-white p-4 pb-[calc(6rem+env(safe-area-inset-bottom))] shadow-2xl">
            <ul className="grid grid-cols-3 gap-2">
              {rest.map((n) => (
                <li key={n.href}>
                  <Link href={n.href} onClick={() => setMoreOn(null)}
                    className={`flex h-full flex-col items-center gap-1 rounded-2xl px-2 py-4 text-center text-xs font-semibold ${active(n.href) ? "bg-brand-50 text-brand-700" : "bg-slate-50 text-slate-700"}`}>
                    <span className="text-2xl" aria-hidden>{n.icon}</span>
                    {n.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <nav className="fixed inset-x-0 bottom-0 z-40 grid print:hidden border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
        style={{ gridTemplateColumns: `repeat(${mobileNav.length + (rest.length ? 1 : 0)}, minmax(0, 1fr))` }}>
        {mobileNav.map((n) => (
          <Link key={n.href} href={n.href} onClick={() => setMoreOn(null)}
            className={`flex flex-col items-center gap-0.5 py-2 text-center text-[11px] font-semibold ${active(n.href) && !moreOpen ? "text-brand-600" : "text-slate-500"}`}>
            <span className="relative text-xl" aria-hidden>{n.icon}</span>
            <span className="relative">{n.label}<Badge n={count(n)} className="-top-7 left-full -ml-3.5" /></span>
          </Link>
        ))}
        {rest.length > 0 && (
          <button type="button" aria-expanded={moreOpen} aria-controls="more-menu" onClick={() => setMoreOn(moreOpen ? null : path)}
            className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold ${moreOpen || rest.some((n) => active(n.href)) ? "text-brand-600" : "text-slate-500"}`}>
            <span className="text-xl" aria-hidden>☰</span>
            More
          </button>
        )}
      </nav>
    </div>
  );
}

/** The server's number, kept fresh while the app stays open: on each page change, on return to the tab, and every minute. */
function useWaitingCount(badges: Badges, on: boolean, path: string): number {
  const [polled, setPolled] = useState<{ from: Badges; n: number } | null>(null);
  useEffect(() => {
    if (!on) return;
    let gone = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/requests/count", { cache: "no-store" });
        const body = res.ok && !res.redirected ? ((await res.json()) as { count: number }) : null;
        if (body && !gone) setPolled({ from: badges, n: body.count });
      } catch {
        // Offline: keep the last number.
      }
    };
    void check();
    const timer = setInterval(check, POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [badges, on, path]);
  return polled?.from === badges ? polled.n : badges.requests;
}

function Badge({ n, className }: { n: number; className: string }) {
  if (n <= 0) return null;
  return (
    <span data-testid="requests-badge"
      className={`absolute flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] leading-none font-bold text-white ring-2 ring-white ${className}`}>
      {n > 99 ? "99+" : n}<span className="sr-only"> waiting</span>
    </span>
  );
}

function Switch({ personal, action }: ViewSwitch) {
  const cls = (on: boolean) => `rounded-lg px-2 py-1.5 text-sm font-semibold transition ${on ? "bg-white text-brand-700 shadow-sm" : "text-slate-500"}`;
  return (
    <form action={action} role="group" aria-label="Switch view" className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
      <button name="view" value="hr" aria-pressed={!personal} className={cls(!personal)}>HR Admin</button>
      <button name="view" value="me" aria-pressed={personal} className={cls(personal)}>My profile</button>
    </form>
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
    <div className="mt-3 rounded-2xl bg-slate-50 p-3">
      <p className="truncate text-sm font-bold">{user.name}</p>
      <p className="text-xs text-slate-500">{user.roleLabel}</p>
      <form action={signOut} className="mt-2">
        <button className="text-xs font-semibold text-brand-600">Sign out</button>
      </form>
    </div>
  );
}
