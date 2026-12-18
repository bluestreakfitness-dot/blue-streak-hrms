"use client";

import { useActionState, type ReactNode } from "react";
import { FormMessage, SubmitButton, type ActionState } from "./form";

/** A form bound to a server action that returns ActionState, with a message under it. */
export function ActionForm({ action, children, submit, submitClass, className = "space-y-3", pendingText }: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  children: ReactNode;
  submit: string;
  submitClass?: string;
  className?: string;
  pendingText?: string;
}) {
  const [state, formAction] = useActionState(action, null);
  return (
    <form action={formAction} className={className}>
      {children}
      <FormMessage state={state} />
      <SubmitButton className={submitClass ?? "btn-primary"} pendingText={pendingText}>{submit}</SubmitButton>
    </form>
  );
}
