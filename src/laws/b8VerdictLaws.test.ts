// B8, 2026-11-28: Doc AI verdicts say what happened. Three outcomes and
// never one stamp for all of them (read and used; read fine, nothing in
// it to use; could not be read). The confidence shown is the reader's
// own or none: no assumed 0.7, no role or legibility blended into it, and
// no reading is rejected by arithmetic, a person looks.
//
// Verified these laws bite: put the 0.7 default back in
// effectiveConfidence and watched "no assumed number" fail; made
// routeDecision return "reject" below the floor and watched the routing
// law fail; restored "Confidence was too low" in the action and watched
// the old-verdict law fail; reverted each.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { decideOutcome, NO_CONFIDENCE_LINE, OUTCOME_LABEL, readingIsEmpty, shownConfidence } from "@/lib/docai/outcome";
import { buildProvenance, effectiveConfidence, routeDecision } from "@/lib/docai/provenance";

const src = (p: string) => readFileSync(p, "utf8");

describe("LAW: three outcomes, three different words (B8)", () => {
  it("the labels are distinct and plain", () => {
    expect(OUTCOME_LABEL).toEqual({
      read_used: "Read and used",
      read_empty: "Read fine, nothing in it to use",
      unreadable: "Could not be read",
    });
  });
  it("a reading with data is used, an empty one is empty, a stop is unreadable", () => {
    expect(decideOutcome({ ok: true, extracted: { gpa: 3.4 } }).outcome).toBe("read_used");
    expect(decideOutcome({ ok: true, extracted: { confidence: 0.9, warnings: ["x"], studentName: "A" } }).outcome).toBe("read_empty");
    expect(decideOutcome({ ok: true, extracted: { courses: [], gpa: null } }).outcome).toBe("read_empty");
    const stop = decideOutcome({ ok: false, error: "The page is blank." });
    expect(stop.outcome).toBe("unreadable");
    expect(stop.reason).toBe("Could not be read: The page is blank.");
  });
  it("bookkeeping fields alone never count as data", () => {
    expect(readingIsEmpty({ confidence: 1, evidence: { gpa: "3.4" }, quotes: ["x"], notes: "n" })).toBe(true);
    expect(readingIsEmpty(null)).toBe(true);
  });
});

describe("LAW: the confidence shown is the reader's own, or none (B8)", () => {
  it("no assumed number when the model gave none", () => {
    expect(effectiveConfidence(null, "admin", 1)).toBeNull();
    expect(shownConfidence({ modelConfidence: null })).toBeNull();
    expect(shownConfidence(null)).toBeNull();
    expect(NO_CONFIDENCE_LINE).toBe("The reader gave no confidence for this read.");
  });
  it("the shown confidence is the model's, never the weighted routing number", () => {
    const p = buildProvenance(0.8, "parent", 0.5, null);
    expect(p.confidence).toBe(0.8);
    expect(p.routingConfidence).not.toBe(0.8);
    expect(shownConfidence({ modelConfidence: p.confidence })).toBe(0.8);
  });
  it("the Documents list and the document page read shownConfidence", () => {
    expect(src("src/app/org/[slug]/documents/page.tsx")).toContain("shownConfidence(");
    expect(src("src/app/org/[slug]/documents/[id]/page.tsx")).toContain("shownConfidence(doc.provenance)");
  });
});

describe("LAW: no reading is rejected by arithmetic (B8)", () => {
  it("low or missing confidence goes to a person", () => {
    expect(routeDecision(0.05, 0.95)).toBe("review");
    expect(routeDecision(null, 0.95)).toBe("review");
  });
  it("the pipeline no longer lowers the reader's confidence for a missing quote", () => {
    expect(src("src/lib/docai/pipeline.ts")).not.toMatch(/confidence\s*[-*]=|confidence - 0\.25/);
  });
});

describe("LAW: the old verdict never comes back (B8)", () => {
  it("no screen or action writes Confidence was too low", () => {
    for (const f of ["src/lib/actions/documents.ts", "src/app/org/[slug]/documents/[id]/page.tsx", "src/app/org/[slug]/documents/page.tsx", "src/lib/docai/pipeline.ts", "src/lib/docai/provenance.ts"]) {
      expect(src(f)).not.toMatch(/Confidence was too low to use/);
    }
  });
  it("a finished reading is never stamped failed, and the outcome is stored", () => {
    const a = src("src/lib/actions/documents.ts");
    expect(a).toContain('status: canAutoApply ? "applied" : "pending"');
    expect(a).toContain("outcome: outcome.outcome");
    expect(a).toContain('outcome.outcome === "read_used"');
  });
  it("the document page says What Happened", () => {
    expect(src("src/app/org/[slug]/documents/[id]/page.tsx")).toContain('"What Happened"');
  });
});
