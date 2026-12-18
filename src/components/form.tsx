"use client";

import { useFormStatus } from "react-dom";
import type { ReactNode } from "react";

export type ActionState = { ok?: boolean; error?: string; message?: string } | null;

export function SubmitButton({ children, className = "btn-primary", pendingText = "Saving…" }: {
  children: ReactNode;
  className?: string;
  pendingText?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {pending ? pendingText : children}
    </button>
  );
}

export function FormMessage({ state }: { state: ActionState }) {
  if (!state) return null;
  if (state.error) {
    return <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">{state.error}</p>;
  }
  if (state.message) {
    return <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">{state.message}</p>;
  }
  return null;
}
