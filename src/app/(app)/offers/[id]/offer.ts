import "server-only";
import { createClient } from "@/lib/supabase/server";
import { offerBlocks, type Offer } from "@/lib/offers/letter";

export type OfferRow = Omit<Offer, "branch_name"> & {
  id: string;
  branch_id: string;
  department_id: string | null;
  candidate_mobile: string | null;
  candidate_email: string | null;
  status: "draft" | "sent" | "accepted" | "declined" | "withdrawn";
  employee_id: string | null;
  branches: { name: string; code: string; brand: string; legal_entity: string | null; address: string | null; state: string; email: string | null } | null;
};

export async function loadOffer(id: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("offers").select("*, branches(name, code, brand, legal_entity, address, state, email)").eq("id", id).maybeSingle();
  if (!data) return null;
  const o = data as unknown as OfferRow;
  const blocks = offerBlocks({ ...o, monthly_salary: Number(o.monthly_salary), uniform_cost: Number(o.uniform_cost), branch_name: o.branches?.name ?? "" });
  return { offer: o, blocks };
}
