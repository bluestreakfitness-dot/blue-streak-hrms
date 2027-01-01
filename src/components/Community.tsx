import Link from "next/link";
import type { CurrentUser } from "@/lib/auth";
import { forMyBranch, myBranch } from "@/lib/myBranch";
import { createClient } from "@/lib/supabase/server";
import { addDays, formatDate, minutesToTime, toIST, todayIST } from "@/lib/attendance/dates";
import { sendWish } from "@/app/(app)/celebrate/actions";
import { Countdown } from "@/app/(app)/puzzle/PuzzlePlay";
import { fmtMs } from "@/app/(app)/puzzle/time";

type Celebration = { employee_id: string; full_name: string; designation: string | null; branch: string; kind: "birthday" | "anniversary"; day: string; years: number | null };

/** Home page cards: birthdays and anniversaries, the notice board and the weekly puzzle. */
export async function Community({ user }: { user: CurrentUser }) {
  const supabase = await createClient();
  const today = todayIST();
  const nowIso = new Date().toISOString();
  let liveNotices = supabase.from("notices").select("id, title, pinned, publish_at, expires_on").lte("publish_at", nowIso)
    .or(`expires_on.is.null,expires_on.gte.${today}`);
  if (user.role === "employee" && user.actualRole === "hr_admin") liveNotices = forMyBranch(liveNotices, await myBranch(user));
  const [{ data: cel }, { data: notices }, { data: reads }, { data: puzzles }, { data: next }] = await Promise.all([
    supabase.rpc("celebrations", { p_from: today, p_to: addDays(today, 6) }),
    liveNotices.order("pinned", { ascending: false }).order("publish_at", { ascending: false }).limit(20),
    supabase.from("notice_reads").select("notice_id").eq("user_id", user.userId),
    supabase.from("puzzles").select("id, title, opens_at, closes_at").lte("opens_at", nowIso).order("opens_at", { ascending: false }).limit(1),
    supabase.rpc("next_puzzle_drop"),
  ]);
  const celebrations = (cel ?? []) as Celebration[];
  const todays = celebrations.filter((c) => c.day === today);
  const soon = celebrations.filter((c) => c.day !== today);
  const year = Number(today.slice(0, 4));

  const [{ data: wishes }, { data: board }] = await Promise.all([
    todays.length
      ? supabase.from("wishes").select("employee_id, occasion, from_user, from_name, message").eq("year", year).in("employee_id", todays.map((c) => c.employee_id))
      : Promise.resolve({ data: [] }),
    puzzles?.[0] ? supabase.rpc("puzzle_leaderboard", { p_puzzle: puzzles[0].id }) : Promise.resolve({ data: [] }),
  ]);
  const wishList = (wishes ?? []) as { employee_id: string; occasion: string; from_user: string; from_name: string; message: string | null }[];
  const read = new Set((reads ?? []).map((r) => r.notice_id as string));
  const live = (notices ?? []) as { id: string; title: string; pinned: boolean; publish_at: string }[];
  const unread = live.filter((n) => !read.has(n.id));
  const puzzle = puzzles?.[0] as { id: string; title: string; opens_at: string; closes_at: string } | undefined;
  const puzzleOpen = puzzle && puzzle.closes_at > nowIso;
  const winner = (board as unknown as { full_name: string; branch: string | null; time_ms: number }[] | null)?.[0];
  const nextDrop = next as string | null;

  const mine = todays.filter((c) => c.employee_id === user.employeeId);

  return (
    <div className="space-y-4">
      {mine.map((c) => {
        const got = wishList.filter((w) => w.employee_id === c.employee_id && w.occasion === c.kind);
        return (
          <section key={c.kind} className="rounded-3xl bg-gradient-to-br from-amber-400 to-pink-500 p-5 text-white shadow-lg">
            <p className="text-2xl font-extrabold">{c.kind === "birthday" ? "🎂 Happy birthday!" : `🎉 Happy ${c.years}-year work anniversary!`}</p>
            <p className="mt-1 text-sm">{got.length ? `${got.length} ${got.length === 1 ? "person has" : "people have"} wished you so far:` : "The whole team can see it's your day today."}</p>
            {got.length > 0 && (
              <ul className="mt-3 space-y-1 text-sm">
                {got.map((w) => <li key={w.from_user} className="rounded-xl bg-white/20 px-3 py-1.5"><b>{w.from_name}</b>{w.message && `: ${w.message}`}</li>)}
              </ul>
            )}
          </section>
        );
      })}

      <div className="grid gap-4 md:grid-cols-3">
        <section className="card md:col-span-1">
          <h2 className="font-bold">🎈 Celebrations</h2>
          {celebrations.length === 0 && <p className="mt-2 text-sm text-slate-500">No birthdays or anniversaries this week.</p>}
          {todays.length > 0 && (
            <ul className="mt-3 space-y-3">
              {todays.map((c) => {
                const forThis = wishList.filter((w) => w.employee_id === c.employee_id && w.occasion === c.kind);
                const wished = forThis.some((w) => w.from_user === user.userId);
                const self = c.employee_id === user.employeeId;
                return (
                  <li key={c.employee_id + c.kind} className="rounded-2xl bg-amber-50 p-3">
                    <p className="font-semibold">{c.kind === "birthday" ? "🎂" : "🎉"} {c.full_name}</p>
                    <p className="text-xs text-slate-600">
                      {c.kind === "birthday" ? "Birthday today" : `${c.years} ${c.years === 1 ? "year" : "years"} with us today`} · {c.designation ? `${c.designation}, ` : ""}{c.branch}
                      {forThis.length > 0 && ` · ${forThis.length} ${forThis.length === 1 ? "wish" : "wishes"}`}
                    </p>
                    {!self && (wished ? (
                      <p className="mt-2 text-xs font-semibold text-emerald-700">✓ You wished them</p>
                    ) : (
                      <form action={sendWish} className="mt-2 flex gap-2">
                        <input type="hidden" name="employee_id" value={c.employee_id} />
                        <input type="hidden" name="occasion" value={c.kind} />
                        <input type="hidden" name="year" value={year} />
                        <input name="message" maxLength={200} className="input flex-1 py-1.5 text-sm" placeholder="Add a message (optional)" />
                        <button className="btn-primary px-3 py-1.5 text-sm">Congratulate</button>
                      </form>
                    ))}
                  </li>
                );
              })}
            </ul>
          )}
          {soon.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm text-slate-600">
              {soon.map((c) => (
                <li key={c.employee_id + c.kind + c.day}>{c.kind === "birthday" ? "🎂" : "🎉"} {formatDate(c.day).replace(/ \d{4}$/, "")} · {c.full_name} <span className="text-slate-400">({c.branch})</span></li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="flex items-center justify-between">
            <h2 className="font-bold">📢 Notice board</h2>
            <Link href="/notices" className="text-sm font-semibold text-brand-600">{unread.length ? `${unread.length} new →` : "Open →"}</Link>
          </div>
          {live.length === 0 ? <p className="mt-2 text-sm text-slate-500">Nothing posted right now.</p> : (
            <ul className="mt-3 space-y-2 text-sm">
              {live.slice(0, 4).map((n) => (
                <li key={n.id}>
                  <Link href="/notices" className={read.has(n.id) ? "text-slate-600" : "font-semibold"}>
                    {n.pinned && "📌 "}{n.title}{!read.has(n.id) && <span className="ml-1 inline-block h-2 w-2 rounded-full bg-amber-500" />}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="flex items-center justify-between">
            <h2 className="font-bold">🧩 Weekly puzzle</h2>
            <Link href="/puzzle" className="text-sm font-semibold text-brand-600">Open →</Link>
          </div>
          {puzzleOpen ? (
            <div className="mt-3">
              <p className="font-semibold">{puzzle.title} is live!</p>
              <p className="text-xs text-slate-500">Closes {formatDate(toIST(puzzle.closes_at).date)} {minutesToTime(toIST(puzzle.closes_at).minute)}</p>
              {winner && <p className="mt-2 text-sm">🏆 Solved first by <b>{winner.full_name}</b> in {fmtMs(winner.time_ms)}</p>}
              <Link href="/puzzle" className="btn-primary mt-3 inline-block">{winner ? "Try it" : "Be the first"}</Link>
            </div>
          ) : nextDrop ? (
            <div className="mt-3 rounded-2xl bg-brand-700 p-3 text-white">
              <p className="mb-2 text-center text-xs">Next puzzle drops in</p>
              <Countdown to={nextDrop} />
            </div>
          ) : (
            <p className="mt-2 text-sm text-slate-500">{winner ? <>Last winner: 🏆 <b>{winner.full_name}</b> in {fmtMs(winner.time_ms)}</> : "No puzzle scheduled yet."}</p>
          )}
          {!puzzleOpen && nextDrop && winner && <p className="mt-2 text-xs text-slate-500">Last winner: {winner.full_name} ({fmtMs(winner.time_ms)})</p>}
        </section>
      </div>
    </div>
  );
}
