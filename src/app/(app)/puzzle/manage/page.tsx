import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { addDays, formatDate, minutesToTime, toIST, todayIST, weekday } from "@/lib/attendance/dates";
import { ActionForm } from "@/components/ActionForm";
import { EmptyState, Field, PageHeader, Pill } from "@/components/ui";
import { createPuzzle, deletePuzzle } from "../actions";

export const metadata = { title: "Set puzzles" };

const KINDS = ["riddle", "maths", "logic", "fitness trivia", "word puzzle", "picture clue"];

export default async function ManagePuzzlesPage() {
  await requireAdmin();
  const supabase = await createClient();
  const [{ data }, { data: answers }] = await Promise.all([
    supabase.from("puzzles").select("id, title, kind, opens_at, closes_at").order("opens_at", { ascending: false }).limit(30),
    supabase.from("puzzle_answers").select("puzzle_id, answers"),
  ]);
  const ans = new Map((answers ?? []).map((a) => [a.puzzle_id as string, (a.answers as string[]).join(", ")]));
  const now = new Date().toISOString();
  // Default drop: next Monday 11:00 IST.
  const today = todayIST();
  const nextMonday = addDays(today, ((8 - weekday(today)) % 7) || 7);
  const fmt = (iso: string) => { const t = toIST(iso); return `${formatDate(t.date)} ${minutesToTime(t.minute)}`; };

  return (
    <div className="space-y-5">
      <PageHeader back={{ href: "/puzzle", label: "Weekly puzzle" }} title="Set puzzles" subtitle="Schedule them ahead. Staff see a countdown; the question appears at the drop time, the answer when it closes." />
      <section className="card">
        <h2 className="mb-3 font-bold">New puzzle</h2>
        <ActionForm action={createPuzzle} submit="Schedule puzzle" className="grid gap-3 sm:grid-cols-2">
          <Field label="Title"><input name="title" className="input" placeholder="Monday brain-teaser" required /></Field>
          <Field label="Type">
            <select name="kind" className="input">{KINDS.map((k) => <option key={k}>{k}</option>)}</select>
          </Field>
          <div className="sm:col-span-2"><Field label="Question"><textarea name="question" rows={4} className="input" required /></Field></div>
          <div className="sm:col-span-2">
            <Field label="Accepted answers" hint="One per line or comma separated. Case, spaces and punctuation are ignored, so “Mount Everest” also accepts “mount everest!”.">
              <textarea name="answers" rows={2} className="input" required />
            </Field>
          </div>
          <Field label="Hint (optional)"><input name="hint" className="input" /></Field>
          <Field label="Explanation shown after it closes (optional)"><input name="explanation" className="input" /></Field>
          <Field label="Drop date"><input type="date" name="open_date" min={today} defaultValue={nextMonday} className="input" required /></Field>
          <Field label="Drop time (IST)"><input type="time" name="open_time" defaultValue="11:00" className="input" required /></Field>
          <Field label="Open for (hours)" hint="72 = three days. The answer is revealed after this."><input type="number" name="hours" min={1} max={168} defaultValue={72} className="input" required /></Field>
        </ActionForm>
      </section>

      {(data ?? []).length === 0 ? <EmptyState title="No puzzles yet" /> : (
        <ul className="space-y-2">
          {(data ?? []).map((p) => {
            const state = p.opens_at > now ? ["Scheduled", "blue"] : p.closes_at > now ? ["Open now", "green"] : ["Closed", "slate"];
            return (
              <li key={p.id} className="card flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold">{p.title} <Pill tone={state[1] as "blue"}>{state[0]}</Pill></p>
                  <p className="text-xs text-slate-500">{p.kind} · {fmt(p.opens_at)} → {fmt(p.closes_at)} · answer: {ans.get(p.id) ?? "?"}</p>
                </div>
                <form action={deletePuzzle}><input type="hidden" name="id" value={p.id} /><button className="text-xs font-semibold text-rose-600">Delete</button></form>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
