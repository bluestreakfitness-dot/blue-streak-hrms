"use client";

import { useEffect } from "react";

/** Shown instead of a blank "server error" page when a screen fails to load. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="card mx-auto max-w-md space-y-3 text-center">
      <p className="text-4xl">😕</p>
      <h1 className="text-lg font-bold">This page couldn&apos;t load</h1>
      <p className="text-sm text-slate-600">
        Try again in a moment. If it keeps happening, send HR a screenshot of this box.
      </p>
      {error.digest && <p className="font-mono text-xs text-slate-400">Ref: {error.digest}</p>}
      <button onClick={reset} className="btn-primary">Try again</button>
    </div>
  );
}
