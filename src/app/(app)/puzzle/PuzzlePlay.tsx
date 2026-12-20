"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { submitAnswer, type PuzzleState } from "./actions";
import { fmtMs } from "./time";

/** Answer box: the server checks the answer and the time; this only shows the result. */
export function PuzzlePlay({ puzzleId, triesLeft: initialTries }: { puzzleId: string; triesLeft: number }) {
  const [wait, setWait] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);
  const [state, action, pending] = useActionState<PuzzleState, FormData>(async (prev, form) => {
    const r = await submitAnswer(prev, form);
    if (r?.wait) {
      if (timer.current) clearInterval(timer.current);
      setWait(r.wait);
      timer.current = setInterval(() => setWait((w) => {
        if (w <= 1 && timer.current) clearInterval(timer.current);
        return Math.max(0, w - 1);
      }), 1000);
    }
    return r;
  }, null);
  if (state?.correct) {
    return (
      <div className="rounded-2xl bg-emerald-50 p-5 text-center">
        <p className="text-4xl">{state.rank === 1 ? "🏆" : "🎉"}</p>
        <p className="mt-1 text-lg font-extrabold text-emerald-800">{state.rank === 1 ? "First! You won this week's puzzle!" : `Correct! You're #${state.rank}`}</p>
        {state.timeMs != null && <p className="text-sm text-emerald-700">in {fmtMs(state.timeMs)}</p>}
      </div>
    );
  }
  const tries = state?.triesLeft ?? initialTries;
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="puzzle_id" value={puzzleId} />
      <div className="flex gap-2">
        <input name="answer" className="input flex-1 text-lg" placeholder="Your answer" autoComplete="off" disabled={tries === 0} required />
        <button className="btn-primary" disabled={pending || wait > 0 || tries === 0}>{wait > 0 ? `Wait ${wait}s` : pending ? "Checking…" : "Submit"}</button>
      </div>
      <p className="text-xs text-slate-500">{tries} {tries === 1 ? "try" : "tries"} left · spelling and spaces don&apos;t need to be perfect, the words do</p>
      {state?.error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">{state.error}</p>}
    </form>
  );
}

/** Counts down to the next drop, then reloads so the question appears. */
export function Countdown({ to }: { to: string }) {
  const [left, setLeft] = useState(() => new Date(to).getTime() - Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      const l = new Date(to).getTime() - Date.now();
      setLeft(l);
      if (l <= 0) { clearInterval(t); window.location.reload(); }
    }, 1000);
    return () => clearInterval(t);
  }, [to]);
  const s = Math.max(0, Math.floor(left / 1000));
  const parts = [[Math.floor(s / 86400), "d"], [Math.floor((s % 86400) / 3600), "h"], [Math.floor((s % 3600) / 60), "m"], [s % 60, "s"]] as const;
  return (
    <div className="flex justify-center gap-2" suppressHydrationWarning>
      {parts.map(([n, u]) => (
        <div key={u} className="w-16 rounded-2xl bg-white/15 py-2 text-center backdrop-blur">
          <p className="text-2xl font-black tabular-nums" suppressHydrationWarning>{String(n).padStart(2, "0")}</p>
          <p className="text-[10px] font-semibold uppercase opacity-80">{u}</p>
        </div>
      ))}
    </div>
  );
}
