// The Dec 14, 2026 live sweep (Dave, through Alfred). Three defects found
// signed in on production: Home and Fundraising disagreed about whether
// a budget was set; "View Board" pointed at a page that no longer
// exists; a failed document upload could show a person the model's raw
// JSON error body.
//
// Verified these laws bite: dropped the fundraising_year_budget query
// from Home's loader and watched the single-source law fail; put "View
// Board" back on the Needs Follow-Up action and watched the honest-label
// law fail; put explainApiError's old `return err.message ?? ...`
// fallback back and watched the no-raw-JSON law fail; reverted each.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolveYearBudgetCents } from "@/lib/fundraising/rollup";
import { explainApiError } from "@/lib/ai/anthropicCaller";

const src = (p: string) => readFileSync(p, "utf8");

describe("LAW: Home and Fundraising read the year's budget from one function (Dec 14)", () => {
  it("the year_budget row wins over the old category lines; its absence falls back to them", () => {
    expect(resolveYearBudgetCents(327.5, 0)).toBe(32750);
    expect(resolveYearBudgetCents("327.50", 999)).toBe(32750);
    expect(resolveYearBudgetCents(null, 1500)).toBe(1500);
    expect(resolveYearBudgetCents(undefined, 1500)).toBe(1500);
    // A year_budget row of $0 is still a row: it is not "no budget set".
    expect(resolveYearBudgetCents(0, 1500)).toBe(0);
  });
  it("both pages query fundraising_year_budget and resolve through the one function", () => {
    const home = src("src/app/org/[slug]/page.tsx");
    const fundraising = src("src/app/org/[slug]/fundraising/page.tsx");
    for (const f of [home, fundraising]) {
      expect(f).toContain('from("fundraising_year_budget")');
      expect(f).toContain("resolveYearBudgetCents(");
    }
    expect(home).toContain('totalBudgetCents: resolveYearBudgetCents(');
    expect(fundraising).toContain('const budgetCents = resolveYearBudgetCents(');
  });
});

describe("LAW: a button never claims a destination it does not go to (Dec 14)", () => {
  it("no screen says View Board; the row that opens /targets is labeled Targets, not Board", () => {
    // The Dec 15, 2026 redesign turned the old "View Targets" TextLink
    // into a plain Row; what this law still protects is the dishonest
    // label, not that one exact piece of markup.
    const home = src("src/app/org/[slug]/page.tsx");
    expect(home).not.toMatch(/View Board/);
    expect(home).toContain('href={`/org/${slug}/targets`} title="Targets"');
  });
  it("there is no /board page on disk for the label to honestly point to", () => {
    expect(() => src("src/app/org/[slug]/board/page.tsx")).toThrow();
  });
});

describe("LAW: a model error a person sees is never raw JSON (Dec 14)", () => {
  it("an unmatched Anthropic error, whose .message is the status and the raw body, never reaches a person as that body", () => {
    const sdkShaped = explainApiError({
      status: 400,
      message: '400 {"type":"error","error":{"type":"invalid_request_error","message":"messages.0.content.0.pdf.source.base64.data: The PDF specified was not valid."}}',
    });
    expect(sdkShaped).not.toMatch(/[{}]/);
    expect(sdkShaped).not.toMatch(/"type"|"error"/);
    expect(sdkShaped).toBe("The model returned an error it did not explain. Try again, or upload a clearer copy of the file.");
  });
  it("the raw detail still reaches the server log, at this function's one call site", () => {
    expect(src("src/lib/ai/anthropicCaller.ts")).toContain("console.error(`[docai] Anthropic call failed");
  });
});
