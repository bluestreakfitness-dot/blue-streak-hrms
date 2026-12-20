import { describe, expect, it } from "vitest";
import { blocksToDocx, longDate, offerBlocks, runs, type Offer } from "./letter";

const offer: Offer = {
  candidate_name: "Khushi Shahi", salutation: "Ms.", candidate_address: "Roorkee, Uttarakhand", designation: "Sales Executive",
  branch_name: "Roorkee Sports Complex", monthly_salary: 15000, joining_date: "2026-07-13", shift_text: "11:00 AM to 08:00 PM",
  training_days: 7, probation_months: 3, notice_months: 1, uniform_cost: 1000, accept_hours: 48,
  duties: "Sales Targets: Meet the monthly targets.", hr_email: "hr@example.com", signatory: "Authorized Signatory", letter_date: "2026-07-01",
};
const text = (o: Offer) => offerBlocks(o).map((b) => ("runs" in b ? b.runs.map((r) => r.text).join("") : "text" in b ? b.text : "")).join("\n");

describe("offer letter", () => {
  it("fills in the Roorkee sample's key terms", () => {
    const t = text(offer);
    expect(t).toContain("offer you the position of Sales Executive at Roorkee Sports Complex");
    expect(t).toContain("13th July 2026");
    expect(t).toContain("₹15,000/- (Rupees Fifteen Thousand)");
    expect(t).toContain("mandatory 7 days training period which shall be unpaid");
    expect(t).toContain("3 months' probation");
    expect(t).toContain("one (1) month's written notice");
    expect(t).toContain("INR 1,000 per uniform");
    expect(t).toContain("via email to hr@example.com within 48 hours");
    expect(t).toContain("Dear Khushi,");
  });
  it("bolds duty titles and escapes text for Word", () => {
    expect(runs("**Sales Targets:** Meet")).toEqual([{ text: "Sales Targets:", bold: true }, { text: " Meet" }]);
    const xml = blocksToDocx(offerBlocks({ ...offer, candidate_name: "A & B <C>" }), { font: "Calibri", size: 21, indentLeft: 0, indentRight: 0 });
    expect(xml).toContain("A &amp; B &lt;C&gt;");
    expect(xml).not.toContain("<C>");
  });
  it("writes dates the way the sample does", () => {
    expect(longDate("2026-07-13")).toBe("13th July 2026");
    expect(longDate("2026-12-22")).toBe("22nd December 2026");
    expect(longDate("2026-12-11")).toBe("11th December 2026");
  });
});
