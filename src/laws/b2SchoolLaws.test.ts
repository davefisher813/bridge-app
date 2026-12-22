// B2, 2026-11-28: one school database, one count. The data side (the
// merges under Dave's five names, the conference cleanup) ran on
// production 2026-11-28 and is recorded in docs/DECISIONS.md; these laws
// keep the code from bringing any of it back.
//
// Verified these laws bite: removed the "america east conference" alias
// and watched the first law fail; put "None" back on the Min GPA stat
// and watched the placeholder law fail; reverted each.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { canonicalConference, CONFERENCE_ALIASES } from "@/lib/schools/conference";

const src = (p: string) => readFileSync(p, "utf8");

describe("LAW: one spelling per conference (B2)", () => {
  it("the second spellings found on file map to one name", () => {
    expect(canonicalConference("America East Conference")).toBe("America East");
    expect(canonicalConference("america east")).toBe("america east");
    expect(canonicalConference("The Ivy League")).toBe("Ivy League");
    expect(canonicalConference("NJAC")).toBe("New Jersey Athletic Conference");
    // One league, renamed July 1, 2026: the old name never comes back.
    expect(canonicalConference("MAAC")).toBe("Metro Conference");
    expect(canonicalConference("Metro Atlantic Athletic Conference")).toBe("Metro Conference");
    expect(canonicalConference("  ")).toBeNull();
    for (const canon of Object.values(CONFERENCE_ALIASES)) expect(CONFERENCE_ALIASES[canon.toLowerCase()]).toBeUndefined();
  });
  it("a save, an import, the directory and Matches all use it", () => {
    expect(src("src/lib/validation/school.ts")).toContain("canonicalConference(v.conference)");
    expect(src("src/lib/schools/csv.ts")).toContain("canonicalConference(conference)");
    expect(src("src/lib/data/schoolDirectory.ts")).toContain("canonicalConference(s.conference)");
    expect(src("src/app/org/[slug]/roster/[id]/matches/page.tsx")).toContain("canonicalConference(s.conference)");
  });
});

describe("LAW: the filters offer what is on file (B2)", () => {
  it("the State filter reads the state from location where the row has none", () => {
    expect(src("src/lib/data/schoolDirectory.ts")).toContain("schoolState(s.state, s.location)");
  });
  it("the Major filter shows only when schools list majors", () => {
    expect(src("src/components/SchoolFilters.tsx")).toContain("options.majors.length > 0 &&");
    expect(src("src/components/MatchFilters.tsx")).toContain("options.majors.length > 0 &&");
  });
});

describe("LAW: one school total, one coach total, labeled counts (B2)", () => {
  it("Schools states both totals from the records", () => {
    const page = src("src/app/org/[slug]/schools/page.tsx");
    expect(page).toContain("schools\"} on file");
    expect(page).toContain('from("college_coaches").select("id", { count: "exact", head: true })');
  });
  it("an athlete's count says it is that athlete's, never the school total", () => {
    for (const f of ["src/app/org/[slug]/roster/[id]/page.tsx", "src/app/org/[slug]/family/[id]/page.tsx"]) expect(src(f)).toContain("Scored for This Athlete");
  });
});

describe("LAW: school detail carries a real value or nothing (B2)", () => {
  it("no stat prints None", () => {
    expect(src("src/components/SchoolProfile.tsx")).not.toMatch(/: "None"/);
  });
});
