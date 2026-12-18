"use client";

import { useActionState } from "react";
import { Field } from "@/components/ui";
import { FormMessage, SubmitButton } from "@/components/form";
import { createAgent, type AgentState } from "../actions";

export function AgentForm({ branches, serverUrl }: { branches: { id: string; name: string }[]; serverUrl: string }) {
  const [state, action] = useActionState<AgentState, FormData>(createAgent, null);
  return (
    <form action={action} className="space-y-3">
      <Field label="Branch with the eTimeTrack Lite PC">
        <select name="branch_id" className="input" required defaultValue="">
          <option value="" disabled>Pick a branch</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </Field>
      <Field label="Name"><input name="name" className="input" placeholder="Reception PC" /></Field>
      <FormMessage state={state} />
      {state?.token && (
        <div className="space-y-2 rounded-xl bg-slate-900 p-3 text-xs text-slate-100">
          <p className="font-semibold text-amber-300">Put these in the agent's config.json on that PC:</p>
          <pre className="overflow-x-auto whitespace-pre-wrap break-all">{`"serverUrl": "${serverUrl}",\n"token": "${state.token}"`}</pre>
        </div>
      )}
      <SubmitButton>Create agent</SubmitButton>
    </form>
  );
}
