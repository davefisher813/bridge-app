// B4, 2026-11-28: money reconciles. One committed figure read by Board and
// Fundraising, paid counted once through linked gifts, the campaign/year
// difference said in the open, and the year's budget as its own field.
//
// Verified these laws bite: put the seat give/get sum back as the Board's
// Committed and watched "Board reads the pledges" fail; dropped the
// written-off pledge from committedFromPledges and watched the $41,500
// law fail; reverted each.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { campaignYearsLine, committedFromPledges, outstandingOn, paidOn, pledgesPromisedIn, type Gift, type Pledge } from "@/lib/fundraising/rollup";

const src = (p: string) => readFileSync(p, "utf8");
const pledge = (id: string, dollars: number, status = "open"): Pledge => ({ id, amountCents: dollars * 100, promisedOn: "2026-10-11", dueOn: null, status, donorId: id, campaignId: null }) as unknown as Pledge;
const gift = (id: string, cents: number, on: string, pledgeId: string | null, campaignId: string | null = null): Gift => ({ id, amountCents: cents, receivedOn: on, category: "board", method: "check", donorId: null, campaignId, pledgeId }) as Gift;

describe("LAW: one committed figure, from the pledges (B4)", () => {
  it("the five documented pledges commit $41,500, a written-off one included", () => {
    const ps = [pledge("beyer", 10000, "written_off"), pledge("doster", 10000), pledge("fisher", 10000), pledge("valverde", 10000), pledge("chang", 1500)];
    expect(committedFromPledges(ps)).toBe(4_150_000);
  });
  it("Board and Fundraising both read it; the Board no longer sums seat give/get", () => {
    // One place works it out for the Boards header, Every Seat and each
    // board (2026-12-22); src/laws/moneyTiesLaws.test.ts holds the screens
    // to the same figure.
    expect(src("src/lib/data/governanceView.ts")).toContain("committedFromPledges(pledgesPromisedIn(pledges, fiscalYear))");
    expect(src("src/lib/governance/giveGet.ts")).not.toMatch(/reduce\(\(s, m\) => s \+ m\.commitmentCents/);
    expect(src("src/lib/fundraising/rollup.ts")).toContain("promisedCents: committedFromPledges(pledges),");
  });

  // Found 2026-12-19: Committed summed every pledge ever made for the
  // org, with no year filter, while Delivered (view.summaryByBoard) was
  // already scoped to the fiscal year. A year fully met at 100% read as
  // under half delivered the moment a later year's pledges existed.
  it("a pledge belongs to the year it was promised, and to no other", () => {
    const ps = [pledge("a", 100), { ...pledge("b", 200), promisedOn: "2025-12-31" }];
    expect(committedFromPledges(pledgesPromisedIn(ps, 2026))).toBe(10_000);
    expect(committedFromPledges(pledgesPromisedIn(ps, 2025))).toBe(20_000);
    expect(committedFromPledges(pledgesPromisedIn(ps, 2024))).toBe(0);
  });
});

describe("LAW: a payment is counted once (B4)", () => {
  it("a gift linked to a pledge is paid, and is not also owed", () => {
    const p = pledge("valverde", 10000);
    const gs = [gift("a", 206100, "2025-05-29", "valverde"), gift("b", 381800, "2025-08-06", "valverde"), gift("c", 10000, "2025-09-01", null)];
    expect(paidOn(p, gs)).toBe(587_900);
    expect(outstandingOn(p, gs)).toBe(412_100);
  });
});

describe("LAW: a campaign's total and a year's total agree in the open (B4)", () => {
  it("a campaign spanning years says how its total splits", () => {
    const gs = [gift("a", 10400, "2024-07-22", null, "fs"), gift("b", 10400, "2024-08-01", null, "fs"), gift("c", 1821000, "2025-06-01", null, "fs")];
    expect(campaignYearsLine("fs", gs)).toBe("Gifts from more than one year: 2024 $208.00 (2 gifts) · 2025 $18,210.00 (1 gift). Each year's total on Fundraising counts that year only.");
    expect(campaignYearsLine("other", gs)).toBeNull();
    expect(src("src/components/CampaignCards.tsx")).toContain("campaignYearsLine(c.id, gifts)");
  });
});

describe("LAW: the year's budget is its own field, set in the app (B4)", () => {
  it("Fundraising shows it or says it is not set; the Budget screen sets it", () => {
    const page = src("src/app/org/[slug]/fundraising/page.tsx");
    expect(page).toContain('from("fundraising_year_budget")');
    expect(page).toContain("No budget is set for ${fiscalYear}.");
    expect(src("src/components/FundraisingForms.tsx")).toContain('name="year_total"');
    expect(src("src/lib/actions/fundraising.ts")).toContain('from("fundraising_year_budget").upsert(');
  });
});
