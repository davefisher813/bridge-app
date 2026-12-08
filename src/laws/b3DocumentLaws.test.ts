// B3, 2026-11-28: documents behave. One status per document, duplicates
// caught before a second copy is kept, no Confirm step when the athlete
// was picked, and Dave's approver ruling (B0 pick 7).
//
// Verified these laws bite: put the awaitsWho override back into the
// Documents page's stateOf and watched "one status" fail; passed `pinned`
// alone to suggestionFor and watched "a picked athlete is confirmed"
// fail; made readyRefusal allow everyone and watched the approver law
// fail. Reverted each.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { documentState } from "@/lib/vault/lifecycle";
import { readyRefusal, waitingOnLine, type ReadyGate } from "@/lib/documents/approvers";

const src = (p: string) => readFileSync(p, "utf8");
const OPEN: ReadyGate = { kind: "open", area: null };

describe("LAW: one status per document, from one place (B3)", () => {
  it("the status is the lifecycle and nothing else", () => {
    expect(documentState("ready")).toBe("ready");
    expect(documentState("archived")).toBe("archived");
    expect(documentState("nonsense")).toBe("needs_review");
    expect(documentState(null)).toBe("needs_review");
  });
  it("the Documents page and the athlete page both read it", () => {
    // Dec 4 finish order, item 3: the B8 verdict rides along, so a reading
    // with nothing to use is in its own state on both.
    expect(src("src/app/org/[slug]/documents/page.tsx")).toContain("const stateOf = (r: DocRow): DocState => documentState(r.lifecycle, outcomeOf(r.provenance));");
    expect(src("src/app/org/[slug]/roster/[id]/page.tsx")).toContain("DOC_STATE_LABEL[documentState(d.lifecycle, outcomeOf(d.provenance))]");
  });
});

describe("LAW: a duplicate is caught before a second copy is kept (B3)", () => {
  it("the upload checks bytes and, for one athlete, name and size, then refuses naming the first", () => {
    const action = src("src/lib/actions/documents.ts");
    expect(action).toContain('.eq("content_hash", hash)');
    expect(action).toContain('.eq("file_name", spec.files[0]!.upload.name)');
    expect(action).toContain("This file is already stored as ${documentDisplayName(twin)}");
  });
});

describe("LAW: an athlete picked at upload needs no Confirm step (B3)", () => {
  it("the picker's athlete is passed as the pinned athlete", () => {
    expect(src("src/lib/actions/documents.ts")).toContain("pinned: linked ?? pinned,");
  });
});

describe("LAW: the Master Account and the advisor approve; the Master Account keeps control (B3)", () => {
  const auth = { masterId: "dave", advisorIds: ["mike"], approvedBy: null as string | null };
  it("the Master Account and the advisor mark Ready; another Admin does not", () => {
    expect(readyRefusal("ready", "needs_review", OPEN, "dave", auth)).toBeNull();
    expect(readyRefusal("ready", "needs_review", OPEN, "mike", auth)).toBeNull();
    expect(readyRefusal("ready", "needs_review", OPEN, "kev", auth)).toMatch(/Only the Master Account or this athlete's advisor/);
  });
  it("the Master Account or whoever approved takes it back; nobody else", () => {
    expect(readyRefusal("needs_review", "ready", OPEN, "dave", { ...auth, approvedBy: "mike" })).toBeNull();
    expect(readyRefusal("needs_review", "ready", OPEN, "mike", { ...auth, approvedBy: "mike" })).toBeNull();
    expect(readyRefusal("needs_review", "ready", OPEN, "mike", { ...auth, approvedBy: "dave" })).toMatch(/takes an approval back/);
  });
  it("no Master Account named keeps the old rule", () => {
    expect(readyRefusal("ready", "needs_review", OPEN, "kev", { masterId: null, advisorIds: [], approvedBy: null })).toBeNull();
  });
  it("a waiting document names who it waits on, never Nobody Yet", () => {
    expect(waitingOnLine(auth, "Dave Fisher", ["Mike"])).toBe("Waiting on Dave Fisher or Mike to approve.");
    expect(waitingOnLine({ masterId: null, advisorIds: [], approvedBy: null }, null, [])).toBe("Waiting on an Admin to approve.");
  });
  it("the database holds the same rule (migration 0080)", () => {
    const m = src("migrations/0080_ready_by_master_or_advisor.sql");
    expect(m).toContain("t.advisor_id = v_uid");
    expect(m).toContain("v_uid is distinct from old.approved_by");
  });
});
