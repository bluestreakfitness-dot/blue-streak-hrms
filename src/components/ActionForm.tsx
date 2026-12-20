"use client";

import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import { FormMessage, SubmitButton, type ActionState } from "./form";

/**
 * A form bound to a server action that returns ActionState, with a message under it.
 * What was typed stays in the form when the action returns an error, so it can be corrected
 * and sent again; after a success the form is cleared.
 */
export function ActionForm({ action, children, submit, submitClass, className = "space-y-3", pendingText }: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  children: ReactNode;
  submit: string;
  submitClass?: string;
  className?: string;
  pendingText?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.message && !state.error) ref.current?.reset();
  }, [state]);
  return (
    <form
      ref={ref}
      action={formAction}
      onSubmit={(e) => {
        // Submit without React's automatic reset, so an error doesn't wipe the form.
        e.preventDefault();
        const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        startTransition(() => formAction(data));
      }}
      className={className}
    >
      {children}
      <FormMessage state={state} />
      <SubmitButton className={submitClass ?? "btn-primary"} pendingText={pendingText} pending={pending}>{submit}</SubmitButton>
    </form>
  );
}
