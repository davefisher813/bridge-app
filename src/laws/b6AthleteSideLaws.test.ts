// B6, 2026-11-28: the athlete side. An Athlete login (the family role,
// tied to one athlete through athlete_guardians) lands on that athlete's
// own view: profile, colleges (targets), assignments and documents, read
// through the functions that leave out staff columns (0063, 0065) and the
// files only the athlete, the advisor and the Master Account read (0077).
// What B6 adds: the roster says which athletes have a login, and View As
// names an Athlete login for its athlete, not its role.
//
// Verified these laws bite: dropped the login note from the roster meta
// and watched the first law fail; titled the View As row with the login's
// own name and watched the second fail; reverted each.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const src = (p: string) => readFileSync(p, "utf8");

describe("LAW: the roster says which athletes have a login (B6)", () => {
  it("reads the guardian links and says it on every row for an Admin", () => {
    const page = src("src/app/org/[slug]/roster/page.tsx");
    expect(page).toContain('from("athlete_guardians").select("athlete_id, user_id")');
    expect(page).toContain('hasLogin.has(a.id) ? "Has a login" : "No login yet"');
  });
});

describe("LAW: View As names an Athlete login for its athlete (B6)", () => {
  it("the row's title is the athlete, the login below", () => {
    const page = src("src/app/org/[slug]/view-as/[role]/page.tsx");
    expect(page).toContain('const title = asAthlete ? athletes.join(", ") : r.name;');
    expect(page).toContain("`Login: ${r.name}`");
  });
});

describe("LAW: the athlete view holds the four things and reads only its own athlete (B6)", () => {
  it("profile, assignments, colleges and documents are on the athlete's own page", () => {
    const page = src("src/app/org/[slug]/family/[id]/page.tsx");
    for (const label of ['label="Your Assignments"', 'label="Colleges"', 'label="Documents"']) expect(page).toContain(label);
  });
  it("the database narrows an Athlete login to its own athlete", () => {
    expect(src("migrations/0063_family_reads_columns_not_rows.sql")).toContain("_family_athlete_ids");
    expect(src("migrations/0077_athlete_files_narrow_read.sql")).toContain("private._family_athlete_ids");
  });
});
