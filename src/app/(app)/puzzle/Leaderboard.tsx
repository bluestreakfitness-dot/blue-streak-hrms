import { fmtMs } from "./time";

export type Board = { rank: number; full_name: string; branch: string | null; time_ms: number }[];

export function Leaderboard({ rows }: { rows: Board }) {
  if (!rows.length) return <p className="text-sm text-slate-500">Nobody has solved it yet.</p>;
  return (
    <ol className="divide-y divide-slate-100">
      {rows.map((r) => (
        <li key={r.rank} className={`flex items-center gap-3 py-2 text-sm ${r.rank === 1 ? "font-bold" : ""}`}>
          <span className="w-7 text-center text-lg">{r.rank === 1 ? "🏆" : r.rank === 2 ? "🥈" : r.rank === 3 ? "🥉" : r.rank}</span>
          <span className="flex-1">{r.full_name}{r.branch && <span className="font-normal text-slate-500"> · {r.branch}</span>}</span>
          <span className="tabular-nums text-slate-600">{fmtMs(r.time_ms)}</span>
        </li>
      ))}
    </ol>
  );
}
