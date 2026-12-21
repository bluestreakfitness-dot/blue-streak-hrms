"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { FormMessage, type ActionState } from "./form";

type Choice = { decision: "recommend" | "approve" | "reject" | "cancel"; label: string; tone?: "primary" | "secondary" | "danger" };

/** Buttons that move a leave or correction request along. Shows the result under them. */
export function RequestActions({ action, table, id, choices, withNote = true, notePlaceholder = "Comment (optional)" }: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  table: "leave" | "correction";
  id: string;
  choices: Choice[];
  withNote?: boolean;
  notePlaceholder?: string;
}) {
  const [state, formAction] = useActionState(action, null);
  if (state?.message) return <FormMessage state={state} />;
  return (
    <form action={formAction} className="mt-3 space-y-2">
      <input type="hidden" name="table" value={table} />
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-wrap gap-2">
        {withNote && <input name="note" placeholder={notePlaceholder} className="input min-w-40 flex-1" />}
        {choices.map((c) => <Btn key={c.decision} {...c} />)}
      </div>
      <FormMessage state={state} />
    </form>
  );
}

function Btn({ decision, label, tone = "secondary" }: Choice) {
  const { pending } = useFormStatus();
  const cls = tone === "primary" ? "btn-primary" : tone === "danger" ? "btn-danger" : "btn-secondary";
  return <button name="decision" value={decision} className={cls} disabled={pending}>{label}</button>;
}
