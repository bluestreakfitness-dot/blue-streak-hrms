import { waitingRequestCount } from "@/lib/requestCount";

/** Polled by the menu so the red number keeps up while the app is open. */
export async function GET() {
  return Response.json({ count: await waitingRequestCount() }, { headers: { "cache-control": "no-store" } });
}
