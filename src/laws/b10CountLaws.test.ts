// B10, 2026-11-29: one source for every needs-attention count. Dave's
// rulings: one thing, one number; calm words require true zeros; a screen
// may not state as fact what the system does not know.
//
// Verified these laws bite: put "isScoredStatus(...) && checkinDue(" back
// on My Athletes and watched the one-due-rule law fail; split Members'
// invited list inline again and watched the sign-in law fail; dropped the
// "still being recruited" half of advisingLine and watched the Nov 24
// contradiction law fail; reverted each.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { advisingCounts, advisingLine, allClear, ATTENTION_COUNTS, isDueForCheckin, splitBySignIn, supporterCounts, supportersLine } from "@/lib/counts/attention";

const src = (p: string) => readFileSync(p, "utf8");

function pages(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...pages(p));
    else if (/\.tsx?$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}
const APP = pages("src/app");

describe("LAW: every needs-attention count is in the register, with its one source (B10 section 1)", () => {
  it("the twelve the audit named are all there, plus what the sweep found", () => {
    const keys = ATTENTION_COUNTS.map((c) => c.key);
    for (const k of [
      "checkins_due",
      "follow_ups",
      "submitted_for_review",
      "overdue",
      "open_assignments",
      "documents_needing_review",
      "no_advisor",
      "waiting_to_sign_in",
      "grants_needing_attention",
      "open_pledges",
      "approvers_unassigned",
      "targets_not_scored",
    ])
      expect(keys).toContain(k);
    // Found beyond the twelve: the two pairs counting different things.
    expect(keys).toEqual(expect.arrayContaining(["advising_all", "advising_recruiting", "supporters"]));
    expect(new Set(keys).size).toBe(keys.length);
  });
  it("every reader exists, and a reader of a count kept here imports it from here", () => {
    for (const c of ATTENTION_COUNTS) {
      for (const r of c.readers) {
        const text = src(r);
        if (c.source.includes("src/lib/counts/attention.ts")) expect(text, `${c.key} in ${r}`).toContain('from "@/lib/counts/attention"');
      }
    }
  });
});

describe("LAW: one due rule, one advising count, one sign-in split (B10 section 1)", () => {
  it("no screen works out a check-in being due on its own", () => {
    for (const f of APP) expect(src(f), f).not.toMatch(/isScoredStatus\([^)]*\)\)?\s*&&\s*checkinDue\(/);
    for (const r of ATTENTION_COUNTS.find((c) => c.key === "checkins_due")!.readers) expect(src(r), r).toContain("isDueForCheckin(");
  });
  it("Advisors and the roster count through the module", () => {
    expect(src("src/lib/data/staff.ts")).toContain("advisingCounts(");
    expect(src("src/app/org/[slug]/roster/page.tsx")).toContain("isRecruiting(a.effective)");
  });
  it("no screen splits Admins into in and invited on its own", () => {
    for (const f of ["src/app/org/[slug]/members/page.tsx", "src/app/org/[slug]/advisors/page.tsx"]) {
      expect(src(f)).toContain("splitBySignIn(");
      expect(src(f)).not.toMatch(/\.filter\(\(\w+\) => !?\(?\w+\.(signedIn|person\?\.last_sign_in_at)/);
    }
  });
  it("the due rule: still being recruited and 14 days, never a placed athlete", () => {
    const today = new Date("2026-11-29T12:00:00Z");
    expect(isDueForCheckin("Active", null, today)).toBe(true);
    expect(isDueForCheckin("Active", "2026-11-25", today)).toBe(false);
    expect(isDueForCheckin("Committed", null, today)).toBe(false);
    expect(isDueForCheckin("Enrolled", null, today)).toBe(false);
  });
  it("the sign-in split keeps the person looking in, and the rest by sign-in", () => {
    const { active, invited } = splitBySignIn([{ id: "me", s: false }, { id: "a", s: true }, { id: "b", s: false }], (p) => p.id === "me", (p) => p.s);
    expect(active.map((p) => p.id)).toEqual(["me", "a"]);
    expect(invited.map((p) => p.id)).toEqual(["b"]);
  });
});

describe("LAW: the three Nov 24 contradictions close (B10 section 2)", () => {
  // Dave's six athletes as found on production Nov 29: three Active, two
  // Committed, one Enrolled, none ever checked in.
  const dave = [
    ...["Active", "Active", "Active", "Committed", "Committed", "Enrolled"].map((effective) => ({ advisor_id: "dave", effective })),
  ];
  it("My Athletes and Advisors give Dave one pair of numbers, labeled", () => {
    const c = advisingCounts(dave);
    expect(c.all.get("dave")).toBe(6);
    expect(c.recruiting.get("dave")).toBe(3);
    expect(advisingLine(6, 3)).toBe("6 athletes, 3 still being recruited");
    expect(advisingLine(2, 2)).toBe("2 athletes, all still being recruited");
    // My Athletes and Advisors print the full pair. Today (Dave's Dec
    // 15, 2026 redesign) shows one quiet number instead of the pair, but
    // still reads it through the one module, never its own filter.
    for (const f of ["src/app/org/[slug]/mine/page.tsx", "src/app/org/[slug]/advisors/page.tsx"]) expect(src(f)).toContain("advisingLine(");
    expect(src("src/app/org/[slug]/page.tsx")).toContain("advisingCounts(");
  });
  it("check-ins due is 3, and the other three are not listed as owed one", () => {
    const today = new Date("2026-11-29T12:00:00Z");
    expect(dave.filter((a) => isDueForCheckin(a.effective, null, today))).toHaveLength(3);
    expect(src("src/app/org/[slug]/mine/page.tsx")).toContain('"no check-in owed"');
  });
  it("Fundraising and Donors state the same two supporter counts", () => {
    const ids = Array.from({ length: 41 }, (_, i) => `d${i}`);
    const gifts = ids.slice(0, 40).map((donorId) => ({ donorId }));
    const c = supporterCounts(ids, [...gifts, { donorId: "gone" }, { donorId: null }]);
    expect(c).toEqual({ onFile: 41, gave: 40 });
    expect(supportersLine(c)).toBe("41 supporters on file, 40 have given");
    for (const f of ["src/app/org/[slug]/fundraising/page.tsx", "src/app/org/[slug]/fundraising/donors/page.tsx"]) expect(src(f)).toContain("supportersLine(supporterCounts(");
  });
});

describe("LAW: calm words require true zeros (B10 section 3)", () => {
  it("no screen says there is nothing to do", () => {
    for (const f of APP) expect(src(f), f).not.toMatch(/nothing to do|all caught up|you're all set/i);
  });
  it("allClear is true only when every count is zero", () => {
    expect(allClear({ a: 0, b: 0 })).toBe(true);
    expect(allClear({ a: 0, b: 1 })).toBe(false);
  });
});
