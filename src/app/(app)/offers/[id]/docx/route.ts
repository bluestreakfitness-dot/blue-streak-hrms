import { getCurrentUser } from "@/lib/auth";
import { offerDocx } from "@/lib/offers/docx";
import { seesPay } from "@/lib/roles";
import { loadOffer } from "../offer";

/** The offer letter as a Word file on the branch's letterhead. */
export async function GET(_: Request, ctx: RouteContext<"/offers/[id]/docx">) {
  const user = await getCurrentUser();
  if (!seesPay(user.role)) return new Response("Forbidden", { status: 403 });
  const { id } = await ctx.params;
  const loaded = await loadOffer(id);
  if (!loaded) return new Response("Not found", { status: 404 });
  const { offer, blocks } = loaded;
  const buf = await offerDocx(offer.branches?.code ?? "", blocks);
  const name = `Offer letter - ${offer.candidate_name.replace(/[^\w .-]/g, "")} - ${offer.branches?.name.replace(/[^\w .-]/g, "") ?? ""}.docx`;
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
