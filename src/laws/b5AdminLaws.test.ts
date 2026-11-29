// B5, 2026-11-28: the admin side stops making Dave hunt. Approved Courses
// named for what it is, pasted titles kept whole, More in two groups,
// Targets and Board unambiguous, one Advisors page, Assignments grouped,
// Activity filtered, searchable school pickers, GPA as entered.
//
// Verified these laws bite: renamed the More row back to "Approved Lists"
// and watched the first law fail; dropped the /board redirect and watched
// the route law fail; reverted each.

import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";

const src = (p: string) => readFileSync(p, "utf8");

describe("LAW: pages are named and routed for what they are (B5)", () => {
  it("Approved Courses, never Approved Lists", () => {
    expect(src("src/app/org/[slug]/more/page.tsx")).toContain('title="Approved Courses"');
    expect(src("src/app/org/[slug]/approved-courses/page.tsx")).not.toContain("Approved Lists");
  });
  it("Targets lives at /targets, Board at /board-governance, and old addresses redirect", () => {
    expect(existsSync("src/app/org/[slug]/targets/page.tsx")).toBe(true);
    expect(existsSync("src/app/org/[slug]/board")).toBe(false);
    const cfg = src("next.config.ts");
    expect(cfg).toContain('source: "/org/:slug/board/:path*", destination: "/org/:slug/targets/:path*"');
    expect(cfg).toContain('source: "/org/:slug/advisor-hub", destination: "/org/:slug/advisors"');
    expect(src("src/components/kit/TabBar.tsx")).toContain('href: "targets", label: "Targets"');
  });
  it("Advisor Hub is part of Advisors", () => {
    expect(existsSync("src/app/org/[slug]/advisor-hub/page.tsx")).toBe(false);
    const page = src("src/app/org/[slug]/advisors/page.tsx");
    expect(page).toContain("Due for a Check-In");
    expect(page).toContain("Latest Check-Ins");
  });
});

describe("LAW: the screens explain themselves (B5)", () => {
  it("Assignments groups by status or athlete and Select says what it does", () => {
    const page = src("src/app/org/[slug]/assignments/page.tsx");
    expect(page).toContain('selectLabel="Select to Change Several"');
    expect(page).toContain("?by=athlete");
  });
  it("Activity filters by kind and each entry names what and who", () => {
    expect(src("src/app/org/[slug]/activity/page.tsx")).toContain("kindHref(");
    expect(src("src/components/ActivityRows.tsx")).toContain("ACTIVITY_KIND_LABEL[r.subjectType]");
  });
  it("every school picker narrows by typing", () => {
    for (const f of ["src/components/TargetForm.tsx", "src/components/ContactForm.tsx", "src/app/org/[slug]/schools/[id]/edit/page.tsx"]) expect(src(f)).toContain("<SchoolPicker");
  });
  it("GPA reads as entered, and the two unexplained fields explain themselves", () => {
    expect(src("src/app/org/[slug]/roster/[id]/edit/page.tsx")).toContain("Math.round(Number(athlete.gpa) * 100) / 100");
    expect(Math.round(Number(Math.fround(3.6)) * 100) / 100).toBe(3.6);
    const form = src("src/components/AthleteForm.tsx");
    expect(form).toContain("checked the GPA against an official transcript");
    expect(form).toContain("own scouting grades for this athlete");
  });
});
