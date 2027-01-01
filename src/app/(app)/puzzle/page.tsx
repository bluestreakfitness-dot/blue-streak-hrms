import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, minutesToTime, toIST } from "@/lib/attendance/dates";
import { isAdminRole } from "@/lib/roles";
import { EmptyState, PageHeader, Pill } from "@/components/ui";
import { Countdown, PuzzlePlay } from "./PuzzlePlay";
import { Leaderboard, type Board } from "./Leaderboard";
import { fmtMs } from "./time";

export const metadata = { title: "Weekly puzzle" };

type Puzzle = { id: string; title: string; question: string; kind: string; hint: string | null; opens_at: string; closes_at: string; created_by: string | null };

const when = (iso: string) => {
  const t = toIST(iso);
  return `${formatDate(t.date)}, ${minutesToTime(t.minute)}`;
};

export default async function PuzzlePage() {
  const user = await getCurrentUser();
  const admin = isAdminRole(user.role);
  const supabase = await createClient();
  const nowIso = new Date().toISOString();
  const [{ data: list }, { data: next }] = await Promise.all([
    supabase.from("puzzles").select("id, title, question, kind, hint, opens_at, closes_at, created_by").lte("opens_at", nowIso).order("opens_at", { ascending: false }).limit(6),
    supabase.rpc("next_puzzle_drop"),
  ]);
  const puzzles = (list ?? []) as Puzzle[];
  const open = puzzles.find((p) => p.closes_at > nowIso);
  const past = puzzles.filter((p) => p !== open);

  const ids = puzzles.map((p) => p.id);
  const [{ data: answers }, { data: mine }, boards] = await Promise.all([
    ids.length ? supabase.from("puzzle_answers").select("puzzle_id, answers, explanation").in("puzzle_id", ids) : Promise.resolve({ data: [] }),
    open ? supabase.from("puzzle_attempts").select("correct").eq("puzzle_id", open.id).eq("user_id", user.userId) : Promise.resolve({ data: [] }),
    Promise.all(puzzles.map(async (p) => [p.id, ((await supabase.rpc("puzzle_leaderboard", { p_puzzle: p.id })).data ?? []) as Board] as const)),
  ]);
  const answerOf = new Map((answers ?? []).map((a) => [a.puzzle_id as string, a as { answers: string[]; explanation: string | null }]));
  const board = new Map(boards);
  const solved = (mine ?? []).some((a) => a.correct);
  const triesLeft = Math.max(0, 3 - (mine ?? []).length);
  const cannotPlay = isAdminRole(user.actualRole) || (open && open.created_by === user.userId);
  const nextDrop = next as string | null;

  return (
    <div className="space-y-5">
      <PageHeader title="Weekly puzzle" subtitle="First correct answer wins. Times are counted to the millisecond from the drop."
        action={admin ? <Link href="/puzzle/manage" className="btn-secondary">Set puzzles</Link> : undefined} />

      {open ? (
        <section className="card space-y-4 border-brand-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-extrabold">🧩 {open.title}</h2>
            <Pill tone="green">Open until {when(open.closes_at)}</Pill>
          </div>
          <p className="text-lg whitespace-pre-line">{open.question}</p>
          {open.hint && <details className="text-sm text-slate-600"><summary className="cursor-pointer font-semibold">Need a hint?</summary><p className="mt-1">{open.hint}</p></details>}
          {cannotPlay ? (
            <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600">You can see the answers, so you can&apos;t play this one. Cheer everyone on!</p>
          ) : solved ? (
            (() => {
              const me = (board.get(open.id) ?? []).find((r) => r.full_name === user.name);
              return (
                <div className="rounded-2xl bg-emerald-50 p-4 text-center">
                  <p className="text-3xl">{me?.rank === 1 ? "🏆" : "🎉"}</p>
                  <p className="font-extrabold text-emerald-800">{me?.rank === 1 ? "You won this week's puzzle!" : me ? `Solved! You placed #${me.rank}` : "Solved! You're just outside the top 10."}</p>
                  {me && <p className="text-sm text-emerald-700">in {fmtMs(me.time_ms)}</p>}
                </div>
              );
            })()
          ) : triesLeft === 0 ? (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">No tries left this week. The answer shows when it closes.</p>
          ) : (
            <PuzzlePlay puzzleId={open.id} triesLeft={triesLeft} />
          )}
          {admin && answerOf.get(open.id) && <p className="text-xs text-slate-500">Accepted answers: {answerOf.get(open.id)!.answers.join(", ")}</p>}
          <div>
            <h3 className="mb-1 text-sm font-bold text-slate-500 uppercase">Leaderboard</h3>
            <Leaderboard rows={board.get(open.id) ?? []} />
          </div>
        </section>
      ) : nextDrop ? (
        <section className="rounded-3xl bg-gradient-to-br from-brand-600 to-brand-800 p-6 text-center text-white">
          <p className="text-sm text-brand-100">Next puzzle drops</p>
          <p className="mb-4 text-lg font-bold">{when(nextDrop)}</p>
          <Countdown to={nextDrop} />
        </section>
      ) : (
        <EmptyState title="No puzzle this week yet">{admin ? "Set one from \u201cSet puzzles\u201d." : "Check back soon."}</EmptyState>
      )}

      {open && nextDrop && <p className="text-sm text-slate-500">Next one drops {when(nextDrop)}.</p>}

      {past.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-bold text-slate-500 uppercase">Past puzzles</h2>
          {past.map((p) => {
            const a = answerOf.get(p.id);
            const rows = board.get(p.id) ?? [];
            return (
              <details key={p.id} className="card">
                <summary className="cursor-pointer">
                  <span className="font-bold">{p.title}</span>
                  <span className="text-sm text-slate-500"> · {formatDate(toIST(p.opens_at).date)}{rows[0] && ` · 🏆 ${rows[0].full_name}`}</span>
                </summary>
                <p className="mt-3 whitespace-pre-line">{p.question}</p>
                {a && <p className="mt-2 text-sm"><b>Answer:</b> {a.answers[0]}{a.explanation && <span className="text-slate-600"> · {a.explanation}</span>}</p>}
                <div className="mt-3"><Leaderboard rows={rows} /></div>
              </details>
            );
          })}
        </section>
      )}
    </div>
  );
}
