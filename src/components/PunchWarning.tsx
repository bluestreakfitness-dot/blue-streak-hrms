import Link from "next/link";
import { formatDate, minutesToTime, toIST } from "@/lib/attendance/dates";
import type { PunchAlerts } from "@/lib/punchAlerts";

const when = (iso: string) => `${formatDate(toIST(iso).date)}, ${minutesToTime(toIST(iso).minute)}`;

/** Red warning for the Owner and HR when machines stop sending punches. Shows nothing on a normal day. */
export function PunchWarning({ alerts, pcOfflineSince, failed }: PunchAlerts) {
  if (failed) {
    return (
      <p role="alert" className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-800">
        Couldn&apos;t check whether the punch machines are working. Refresh the page to try again.
      </p>
    );
  }
  if (alerts.length === 0) return null;
  const all = alerts[0].kind === "all" ? alerts[0] : null;
  return (
    <section role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
      <h2 className="text-base font-bold">
        ⚠️ {all ? "No punches from any branch" : alerts.length === 1 ? `No punches from ${alerts[0].branches[0].name}` : `No punches from ${alerts.length} branches`}
      </h2>
      {all ? (
        <p className="mt-1">The last punch from any machine was on {when(all.lastPunchAt)}. That is unusually long during opening hours.</p>
      ) : (
        <ul className="mt-1 space-y-0.5">
          {alerts.map((a) => (
            <li key={a.branches[0].id}>
              {alerts.length > 1 ? <><span className="font-semibold">{a.branches[0].name}:</span> last punch</> : "Last punch"} {when(a.lastPunchAt)}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2">
        <span className="font-semibold">What to do: </span>
        {pcOfflineSince
          ? `The attendance PC last contacted the HRMS on ${when(pcOfflineSince)}. Check that it is switched on and has internet, then restart it.`
          : all
            ? "The attendance PC is still in contact with the HRMS, so eTimeTrack has probably stopped saving punches. Restart that PC."
            : "Check that the punch machine at the branch has power and internet. If it does, restart the attendance PC."}
        {" "}Don&apos;t clear the logs on any machine: punches saved there can still come in.
      </p>
      <Link href="/settings/sync" className="mt-2 inline-block font-semibold text-rose-700 underline">See machines and PC status</Link>
    </section>
  );
}
