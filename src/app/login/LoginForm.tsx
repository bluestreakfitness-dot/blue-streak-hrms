"use client";

import { useActionState, useState } from "react";
import { FormMessage, SubmitButton } from "@/components/form";
import { sendOtp, signInWithPassword, verifyOtp } from "./actions";

export function LoginForm({ otpEnabled }: { otpEnabled: boolean }) {
  const [mode, setMode] = useState<"password" | "otp">("password");
  return (
    <div>
      {otpEnabled && (
        <div className="mb-5 grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-sm font-semibold">
          {(["password", "otp"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)}
              className={`rounded-lg py-2 ${mode === m ? "bg-white text-brand-700 shadow-sm" : "text-slate-500"}`}>
              {m === "password" ? "Employee ID" : "Mobile OTP"}
            </button>
          ))}
        </div>
      )}
      {mode === "password" ? <PasswordForm /> : <OtpForm />}
    </div>
  );
}

function PasswordForm() {
  const [state, action] = useActionState(signInWithPassword, null);
  return (
    <form action={action} className="space-y-4">
      <label className="block">
        <span className="label">Employee ID or email</span>
        <input name="id" className="input" autoComplete="username" placeholder="e.g. BSF0042" required />
      </label>
      <label className="block">
        <span className="label">Password</span>
        <input name="password" type="password" className="input" autoComplete="current-password" required />
      </label>
      <FormMessage state={state} />
      <SubmitButton className="btn-primary w-full py-3" pendingText="Signing in…">Sign in</SubmitButton>
    </form>
  );
}

function OtpForm() {
  const [sent, sendAction] = useActionState(sendOtp, null);
  const [verified, verifyAction] = useActionState(verifyOtp, null);
  if (!sent?.ok) {
    return (
      <form action={sendAction} className="space-y-4">
        <label className="block">
          <span className="label">Mobile number</span>
          <input name="mobile" className="input" inputMode="tel" autoComplete="tel" placeholder="98765 43210" required />
        </label>
        <FormMessage state={sent} />
        <SubmitButton className="btn-primary w-full py-3" pendingText="Sending…">Send code</SubmitButton>
      </form>
    );
  }
  return (
    <form action={verifyAction} className="space-y-4">
      <input type="hidden" name="phone" value={sent.message} />
      <p className="text-sm text-slate-600">We sent a 6-digit code to {sent.message}.</p>
      <label className="block">
        <span className="label">Code</span>
        <input name="code" className="input text-center text-2xl tracking-[.4em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required />
      </label>
      <FormMessage state={verified} />
      <SubmitButton className="btn-primary w-full py-3" pendingText="Checking…">Verify and sign in</SubmitButton>
    </form>
  );
}
