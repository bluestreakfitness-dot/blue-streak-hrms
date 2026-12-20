import type { Metadata } from "next";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { LoginForm } from "./LoginForm";
import { signOut } from "./actions";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { error } = await searchParams;
  const configured = isSupabaseConfigured();
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden bg-gradient-to-br from-brand-600 via-brand-700 to-brand-900 px-4">
      <div aria-hidden className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full bg-streak/30 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-32 -left-16 h-80 w-80 rounded-full bg-brand-400/40 blur-3xl" />
      <div className="relative w-full max-w-sm">
        <div className="mb-6 text-center text-white">
          <img src="/icons/icon.svg" alt="" className="mx-auto h-16 w-16 drop-shadow-lg" />
          <h1 className="mt-3 text-3xl font-extrabold tracking-tight">Blue Streak HRMS</h1>
          <p className="mt-1 text-sm text-brand-100">Your attendance, salary and leave in one place.</p>
        </div>
        <div className="rounded-3xl bg-white p-6 shadow-2xl shadow-brand-900/30">
          {error === "no-access" && (
            <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
              You're signed in, but your account has no role yet. Ask HR to give you access.{" "}
              <button formAction={signOut} form="signout" className="font-semibold underline">Sign out</button>
              <form id="signout" action={signOut} />
            </p>
          )}
          {error === "left" && (
            <p className="mb-4 rounded-xl bg-slate-100 px-3 py-2 text-sm text-slate-700">
              This login is closed because the last working day has passed. Contact HR if this is a mistake.{" "}
              <button form="signout-left" className="font-semibold underline">Sign out</button>
              <form id="signout-left" action={signOut} />
            </p>
          )}
          {error === "db-access" && (
            <p className="mb-4 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">
              Signed in, but the app isn't allowed to read its tables. Run supabase/migrations/20261218000002_api_grants.sql in the Supabase SQL Editor.
            </p>
          )}
          {configured ? (
            <LoginForm otpEnabled={process.env.NEXT_PUBLIC_PHONE_OTP_ENABLED === "true"} />
          ) : (
            <p className="text-sm text-slate-600">
              The app isn't connected to its database yet. Add the Supabase settings from the README and restart.
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
