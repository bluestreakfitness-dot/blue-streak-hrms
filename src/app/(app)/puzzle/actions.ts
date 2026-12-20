"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser, requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fromIST } from "@/lib/attendance/dates";
import type { ActionState } from "@/components/form";

export type PuzzleState = (NonNullable<ActionState> & { correct?: boolean; triesLeft?: number; wait?: number; rank?: number | null; timeMs?: number | null }) | null;

export async function submitAnswer(_: PuzzleState, form: FormData): Promise<PuzzleState> {
  await getCurrentUser();
  const answer = String(form.get("answer") ?? "").trim();
  if (!answer) return { error: "Type your answer first." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("submit_puzzle_answer", { p_puzzle: String(form.get("puzzle_id")), p_answer: answer });
  if (error) return { error: error.message };
  const r = (data as { correct: boolean; tries_left: number; wait_seconds: number; rank: number | null; time_ms: number | null; message: string }[])[0];
  revalidatePath("/puzzle");
  revalidatePath("/");
  if (r.correct) return { message: r.message, correct: true, rank: r.rank, timeMs: r.time_ms };
  return { error: r.message, triesLeft: r.tries_left, wait: r.wait_seconds };
}

const schema = z.object({
  title: z.string().trim().min(2, "Give it a title").max(80),
  question: z.string().trim().min(5, "Write the question"),
  kind: z.string().trim().max(40),
  hint: z.string().trim().max(200).optional(),
  answers: z.string().trim().min(1, "Add at least one accepted answer"),
  explanation: z.string().trim().max(1000).optional(),
  open_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the drop date"),
  open_time: z.string().regex(/^\d{2}:\d{2}$/, "Pick the drop time"),
  hours: z.coerce.number().int().min(1).max(24 * 7),
});

export async function createPuzzle(_: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  const p = schema.safeParse(Object.fromEntries(form.entries()));
  if (!p.success) return { error: p.error.issues[0].message };
  const [hh, mm] = p.data.open_time.split(":").map(Number);
  const opens = fromIST(p.data.open_date, hh, mm);
  const closes = new Date(opens.getTime() + p.data.hours * 3_600_000);
  const answers = p.data.answers.split(/[\n,]/).map((a) => a.trim()).filter(Boolean);
  const supabase = await createClient();
  const { data, error } = await supabase.from("puzzles").insert({
    title: p.data.title, question: p.data.question, kind: p.data.kind || "riddle", hint: p.data.hint || null,
    opens_at: opens.toISOString(), closes_at: closes.toISOString(),
  }).select("id").single();
  if (error) return { error: error.message };
  const { error: e2 } = await supabase.from("puzzle_answers").insert({ puzzle_id: data.id, answers, explanation: p.data.explanation || null });
  if (e2) {
    await supabase.from("puzzles").delete().eq("id", data.id);
    return { error: e2.message };
  }
  revalidatePath("/puzzle", "layout");
  return { message: `Scheduled. It drops ${p.data.open_date} at ${p.data.open_time}.` };
}

export async function deletePuzzle(form: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("puzzles").delete().eq("id", String(form.get("id")));
  revalidatePath("/puzzle", "layout");
}
