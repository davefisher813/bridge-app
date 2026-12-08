// The Dec 4, 2026 finish order (Dave, through Alfred). Item 1's laws are
// with the import (b11ImportLaws.test.ts); these hold items 3, 5 and 6.
//
// Verified these laws bite: made documentState ignore the verdict and
// watched "a reading with nothing to use is never Needs Review" fail;
// took the nothingToUse flag out of finishReading and watched the
// log-line law fail; took the 0078 row out of the applied log and watched
// the ledger law fail; reverted each.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DOC_STATE_LABEL, documentState, outcomeOf } from "@/lib/vault/lifecycle";
import { activitySummary } from "@/lib/data/activity";
import { APPLIED_LEDGER } from "@/lib/ops/appliedLedger";

const src = (p: string) => readFileSync(p, "utf8");

describe("LAW: a reading with nothing to use has its own state (item 3)", () => {
  it("is Nothing to Use, never Needs Review", () => {
    expect(documentState("needs_review", "read_empty")).toBe("nothing_to_use");
    expect(DOC_STATE_LABEL.nothing_to_use).toBe("Nothing to Use");
    expect(documentState("needs_review", "read_used")).toBe("needs_review");
    expect(documentState("needs_review", null)).toBe("needs_review");
    // Once a person moves it on, it is where they put it.
    expect(documentState("ready", "read_empty")).toBe("ready");
    expect(documentState("archived", "read_empty")).toBe("archived");
    expect(outcomeOf({ outcome: "read_empty" })).toBe("read_empty");
    expect(outcomeOf(null)).toBeNull();
  });
  it("every screen that shows a document's state reads the verdict", () => {
    expect(src("src/app/org/[slug]/documents/page.tsx")).toContain('"needs_review", "nothing_to_use", "ready", "archived"');
    expect(src("src/app/org/[slug]/documents/page.tsx")).toContain('{ id: "nothing_to_use", label: "Nothing to Use" }');
    expect(src("src/app/org/[slug]/documents/[id]/page.tsx")).toContain("documentState(lifecycle, outcomeOf(doc.provenance))");
    expect(src("src/app/org/[slug]/roster/[id]/page.tsx")).toContain("documentState(d.lifecycle, outcomeOf(d.provenance))");
  });
  it("the reader's log line says what happened, never 'moved to Needs Review'", () => {
    expect(src("src/lib/actions/documents.ts")).toContain('const empty = outcomeOf(row.provenance) === "read_empty";');
    expect(String(activitySummary("document_needs_review", { name: "Test Athlete", kind: "transcript", nothingToUse: true }))).toBe("Read a transcript for Test Athlete: nothing in it to use");
    expect(String(activitySummary("document_needs_review", { name: null, kind: "transcript" }))).toBe("Moved a transcript to Needs Review");
  });
});

describe("LAW: the athlete login shows on the roster and in View As (item 5)", () => {
  it("both screens carry it", () => {
    expect(src("src/app/org/[slug]/roster/page.tsx")).toContain('hasLogin.has(a.id) ? "Has a login" : "No login yet"');
    expect(src("src/app/org/[slug]/view-as/[role]/page.tsx")).toContain("Login: ${r.name}");
  });
  it("on the roster it comes before the placement line, which can be cut off", () => {
    const page = src("src/app/org/[slug]/roster/page.tsx");
    expect(page.indexOf('"No login yet"')).toBeGreaterThan(-1);
    expect(page.indexOf('"No login yet"')).toBeLessThan(page.indexOf("placementLine(a.placement)"));
  });
});

describe("LAW: the repo matches production for 0078 (item 6)", () => {
  it("0078 is on disk and in the applied log with its production version", () => {
    expect(src("migrations/0078_files_follow_the_real_user.sql").length).toBeGreaterThan(1000);
    const row = APPLIED_LEDGER.find((r) => r.file === "0078_files_follow_the_real_user");
    expect(row).toMatchObject({ recorded: "applied", versions: ["20261109203802"] });
  });
});
