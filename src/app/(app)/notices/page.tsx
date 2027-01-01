import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, toIST, todayIST } from "@/lib/attendance/dates";
import { listBranches } from "@/lib/data";
import { forMyBranch, myBranch } from "@/lib/myBranch";
import { isAdminRole } from "@/lib/roles";
import { ActionForm } from "@/components/ActionForm";
import { EmptyState, Field, PageHeader, Pill } from "@/components/ui";
import { acknowledge, deleteNotice, postNotice, togglePin } from "./actions";

export const metadata = { title: "Notice board" };

type NoticeRow = {
  id: string; title: string; body: string; branch_ids: string[]; pinned: boolean; must_ack: boolean;
  publish_at: string; expires_on: string | null; created_at: string;
};

export default async function NoticesPage() {
  const user = await getCurrentUser();
  const admin = isAdminRole(user.role);
  const supabase = await createClient();
  let list = supabase.from("notices").select("*");
  // An HR Admin on their personal profile sees the notices any employee of their branch would.
  if (!admin && isAdminRole(user.actualRole)) list = forMyBranch(list, await myBranch(user));
  const [{ data }, { data: reads }, branches] = await Promise.all([
    list.order("pinned", { ascending: false }).order("publish_at", { ascending: false }).limit(100),
    supabase.from("notice_reads").select("notice_id, acknowledged_at").eq("user_id", user.userId),
    listBranches(),
  ]);
  const now = new Date().toISOString();
  const today = todayIST();
  const notices = (data ?? []) as NoticeRow[];
  const live = notices.filter((n) => n.publish_at <= now && (!n.expires_on || n.expires_on >= today));
  const other = admin ? notices.filter((n) => !live.includes(n)) : [];
  const readBy = new Map((reads ?? []).map((r) => [r.notice_id as string, r.acknowledged_at as string | null]));
  // Opening the board counts as reading what's on it.
  const unread = live.filter((n) => !readBy.has(n.id));
  if (unread.length) {
    await supabase.from("notice_reads").upsert(unread.map((n) => ({ notice_id: n.id, user_id: user.userId })), { onConflict: "notice_id,user_id", ignoreDuplicates: true });
  }
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const audience = (n: NoticeRow) => n.branch_ids.length === 0 ? "All branches" : n.branch_ids.map((b) => branchName.get(b) ?? "?").join(", ");

  const card = (n: NoticeRow, isNew: boolean) => (
    <li key={n.id} className={`card ${n.pinned ? "border-brand-300 bg-brand-50/40" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-bold">{n.pinned && "📌 "}{n.title} {isNew && <Pill tone="amber">New</Pill>}</p>
          <p className="text-xs text-slate-500">
            {formatDate(toIST(n.publish_at).date)}{admin && ` · ${audience(n)}`}{n.expires_on && ` · until ${formatDate(n.expires_on)}`}
            {n.publish_at > now && " · scheduled"}
          </p>
        </div>
        {admin && (
          <div className="flex gap-3 text-xs font-semibold">
            <Link href={`/notices/${n.id}`} className="text-brand-600">Who has read it</Link>
            <form action={togglePin}><input type="hidden" name="id" value={n.id} /><input type="hidden" name="pinned" value={String(!n.pinned)} /><button className="text-slate-600">{n.pinned ? "Unpin" : "Pin"}</button></form>
            <form action={deleteNotice}><input type="hidden" name="id" value={n.id} /><button className="text-rose-600">Delete</button></form>
          </div>
        )}
      </div>
      {n.body && <p className="mt-2 text-sm whitespace-pre-line text-slate-700">{n.body}</p>}
      {n.must_ack && (readBy.get(n.id)
        ? <p className="mt-3 text-sm font-semibold text-emerald-700">✓ You confirmed you&apos;ve read this</p>
        : (
          <form action={acknowledge} className="mt-3">
            <input type="hidden" name="id" value={n.id} />
            <button className="btn-primary">I have read this</button>
          </form>
        ))}
    </li>
  );

  return (
    <div className="space-y-5">
      <PageHeader title="Notice board" subtitle={admin ? "Post to every branch or chosen ones. Pin what matters; ask staff to confirm policies." : "News and policies from HR."} />
      {admin && (
        <details className="card">
          <summary className="cursor-pointer font-bold text-brand-700">➕ Post a notice</summary>
          <ActionForm action={postNotice} submit="Post notice" className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label="Title"><input name="title" className="input" required /></Field></div>
            <div className="sm:col-span-2"><Field label="Message"><textarea name="body" rows={5} className="input" /></Field></div>
            <fieldset className="sm:col-span-2">
              <legend className="label">For (leave all unticked for every branch)</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                {branches.filter((b) => b.is_active).map((b) => (
                  <label key={b.id} className="flex items-center gap-1.5"><input type="checkbox" name="branch_ids" value={b.id} />{b.name}</label>
                ))}
              </div>
            </fieldset>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="pinned" /> Pin to the top</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="must_ack" /> Staff must confirm they&apos;ve read it</label>
            <Field label="Publish on (optional)" hint="Leave empty to post now."><input type="date" name="publish_date" min={today} className="input" /></Field>
            <Field label="At"><input type="time" name="publish_time" defaultValue="09:00" className="input" /></Field>
            <Field label="Take down after (optional)"><input type="date" name="expires_on" min={today} className="input" /></Field>
          </ActionForm>
        </details>
      )}
      {live.length === 0 ? <EmptyState title="No notices right now" /> : <ul className="space-y-3">{live.map((n) => card(n, !readBy.has(n.id)))}</ul>}
      {other.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-bold text-slate-500 uppercase">Scheduled or expired</h2>
          <ul className="space-y-3 opacity-75">{other.map((n) => card(n, false))}</ul>
        </section>
      )}
    </div>
  );
}
