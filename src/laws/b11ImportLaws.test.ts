// B11, 2026-11-29: the athlete college-list import. Dave's pick: build
// it, the most efficient way, hardened; columns from the app's own fields
// and the Assignment 3 workbook; a bad row fails that row with a plain
// reason, never the whole import, never a silent cut.
//
// Verified these laws bite: made a refused school stop the loop (break
// instead of continue) and watched "a bad row fails only that row" fail;
// dropped the skipped rows from the returned list and watched "every row
// comes back" fail; refused a row for a URL in Visit Date again and
// watched the keep-the-words law fail; let a Committed status through and watched the
// commitment law fail; reverted each.

import { describe, expect, it, vi, beforeEach } from "vitest";
import { buildFixture, IDS, ORG_WITH_MODULES, OWNER_ID, MEMBER_ID } from "@/testing/fixture";
import { createFakeClient, type Dataset, type RecordedWrite } from "@/testing/fakeSupabase";
import { form } from "@/testing/actionHarness";
import { MAX_LIST_ROWS, planCollegeList, planSummary, readDate } from "@/lib/import/collegeList";

let currentUser: string | null = OWNER_ID;
let writes: RecordedWrite[] = [];
let data: Dataset = buildFixture();

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error("NEXT_REDIRECT:" + url);
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => createFakeClient(data, { userId: currentUser, recorded: writes }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => createFakeClient(data, { userId: currentUser, recorded: writes }),
}));

beforeEach(() => {
  currentUser = OWNER_ID;
  writes = [];
  data = buildFixture();
});

// The A3 tab as Google Sheets exports it: title rows, then the header.
const HEADER = "#,School Name,Division,City,State,Conference ,Coach Name,Coach Role,Coach Email,Coach Phone,Status,Last Communication,Visit Date,Notes,Priority,Academic,Athletic,Overall";
const SHEET = [
  "ASSIGNMENT 3 - FOUR-YEAR SCHOOLS · TEST ATHLETE",
  "Goal 30 schools (minimum 20)",
  HEADER,
  "1,Fixture State University,D2,Here,CT,Fixture Conference,Pat Coach,Head Coach,mailto:pat@fixture.test,203-555-0100,In Contact,11/20/2026,,Called once,1,,,",
  "2,Nowhere Institute,D1,There,NY,,,,,,Target,,,,,,,",
  "3,Fixture College(Fit)(Highly Interested),D3,Here,CT,,,,,,Target,,https://example.test/coaches,,,,,",
  "4,Fixture College(Fit),D3,Here,CT,,,,,,Target,,,,,,,",
  "5,fixture state university,D2,,,,,,,,Target,,,,,,,",
  "6,,,,,,,,,,,,,,,,,",
  "7,Fixture College,D1,,,,,,,,Committed,,,,,,,",
].join("\n");

const schools = [
  { id: "s-fsu", name: "Fixture State University", division: "D2" },
  { id: "s-fc", name: "Fixture College", division: "D3" },
];
const plan = (text: string, onBoard: string[] = []) => planCollegeList(text, { schools, onBoard: new Set(onBoard), contactKeys: new Set() });

describe("LAW: the Assignment 3 shape reads as it is exported (B11)", () => {
  it("finds the header under the title rows and maps the workbook's columns", () => {
    const p = plan(SHEET);
    expect(p.fileError).toBeNull();
    const first = p.rows.find((r) => r.line === 4)!;
    expect(first.outcome).toBe("add");
    expect(first.target).toMatchObject({ schoolId: "s-fsu", status: "In Contact", coachName: "Pat Coach" });
    expect(first.target!.notes).toBe("Called once\nLast communication: 2026-11-20 (from the college list)");
    expect(first.contact).toMatchObject({ name: "Pat Coach", email: "pat@fixture.test", phone: "203-555-0100", notes: "Head Coach, Fixture State University" });
  });
  it("names every column it does not take, with why", () => {
    const p = plan(SHEET);
    expect(p.ignoredColumns.map((c) => c.header)).toEqual(["#", "Priority", "Academic", "Athletic", "Overall"]);
    expect(p.ignoredColumns.find((c) => c.header === "Overall")!.why).toMatch(/scores the overall itself/);
  });
  it("reads a paste from Google Sheets, tab separated", () => {
    const tsv = SHEET.split("\n").map((l) => l.split(",").join("\t")).join("\n");
    expect(planSummary(plan(tsv).rows)).toEqual(planSummary(plan(SHEET).rows));
  });
  it("a file with no School Name header is refused as a file, with the reason", () => {
    expect(plan("a,b,c\n1,2,3").fileError).toMatch(/No header row with a School Name column/);
  });
});

describe("LAW: a bad row fails only that row, with a plain reason (B11)", () => {
  const p = plan(SHEET);
  const at = (line: number) => p.rows.find((r) => r.line === line)!;
  it("an unknown school is refused, the rest still go", () => {
    expect(at(5)).toMatchObject({ outcome: "fail" });
    expect(at(5).reason).toMatch(/No school named "Nowhere Institute" is on file/);
    expect(at(6)).toMatchObject({ outcome: "add" });
  });
  it("a URL in Visit Date keeps the school and is kept in the notes, named, never dropped", () => {
    expect(at(6).outcome).toBe("add");
    expect(at(6).warnings).toContain('Visit Date "https://example.test/coaches" is not a date, so it was kept in the notes instead.');
    expect(at(6).target!.visitDate).toBeNull();
    expect(at(6).target!.notes).toContain("Visit Date in the list: https://example.test/coaches");
  });
  it("brackets after a name are read past and kept in the notes", () => {
    expect(at(6).warnings[0]).toMatch(/Read as Fixture College; the words in brackets were kept in the notes/);
    expect(at(6).target!.notes).toContain("From the list: Fit, Highly Interested");
    // The next row is the same school again.
    expect(at(7)).toMatchObject({ outcome: "skip", reason: "Listed twice in this file; line 6 is the one used." });
  });
  it("a second row for the same school is skipped, naming the row used", () => {
    expect(at(8)).toMatchObject({ outcome: "skip", reason: "Listed twice in this file; line 4 is the one used." });
  });
  it("a row with no school name is skipped and listed", () => {
    expect(at(9)).toMatchObject({ outcome: "skip", reason: "No school name on this row." });
  });
  it("a commitment is never imported: it closes other targets", () => {
    expect(at(10).outcome).toBe("fail");
    expect(at(10).reason).toMatch(/A commitment is marked on the target itself/);
  });
  it("a bad status or a commitment fails the row; messy coach cells keep the row and keep the words", () => {
    const one = (row: string) => plan(`${HEADER}\n${row}`).rows[0]!;
    expect(one("1,Fixture College,D3,,,,,,,,Maybe,,,,,,,").reason).toMatch(/Status "Maybe" is not one the board uses/);
    // The real list's shape: an address with words around it.
    const messy = one('1,Fixture College,D3,,,,Pat,Head Coach,"mailto:k.cobb@fixture.test (associate head coach )",,Target,,,,,,,');
    expect(messy.outcome).toBe("add");
    expect(messy.contact).toMatchObject({ email: "k.cobb@fixture.test" });
    expect(messy.contact!.notes).toBe("Head Coach, Fixture College\nassociate head coach");
    const noEmail = one("1,Fixture College,D3,,,,Pat,,see website,call him,,,,,,,,");
    expect(noEmail.outcome).toBe("add");
    expect(noEmail.contact).toMatchObject({ email: null, phone: null });
    expect(noEmail.warnings.join(" ")).toMatch(/holds no email address.*not a phone number/);
    const noName = one("1,Fixture College,D3,,,,,,pat@fixture.test,,,,,,,,,");
    expect(noName.contact).toBeUndefined();
    expect(noName.target!.notes).toBe("Coach details in the list with no name: pat@fixture.test");
    const badDate = one("1,Fixture College,D3,,,,,,,,,13/45/2026,,,,,,");
    expect(badDate.warnings[0]).toMatch(/Last Communication "13\/45\/2026" is not a date/);
  });
  it("a school already on the board is skipped, never written twice", () => {
    expect(plan(SHEET, ["s-fsu"]).rows.find((r) => r.line === 4)).toMatchObject({ outcome: "skip", reason: "Already on this athlete's board. Nothing was changed." });
  });
  it("past the ceiling, rows are refused by name, never cut", () => {
    const many = Array.from({ length: MAX_LIST_ROWS + 2 }, (_, i) => `${i},Fixture College,D3,,,,,,,,,,,,,,,`);
    const rows = plan(`${HEADER}\n${many.join("\n")}`).rows;
    expect(rows).toHaveLength(MAX_LIST_ROWS + 2);
    expect(rows.at(-1)!.reason).toMatch(/over 300 schools/);
  });
  it("reads real dates only", () => {
    expect(readDate("2026-11-20")).toBe("2026-11-20");
    expect(readDate("11/20/26")).toBe("2026-11-20");
    expect(readDate("2/30/2026")).toBeNull();
    expect(readDate("next week")).toBeNull();
  });
});

describe("LAW: the import writes the plan row by row, on the test athlete only (B11)", () => {
  const fixtureSheet = () =>
    [
      HEADER,
      "1,Fixture State University,D2,,,,Pat Coach,Head Coach,pat@fixture.test,,Target,,,,,,,",
      "2,Nowhere Institute,D1,,,,,,,,Target,,,,,,,",
      "3,Fixture College,D3,,,,,,,,Visit,,2026-12-05,,,,,",
    ].join("\n");

  it("every row comes back; the good ones land, one already on the board is skipped; one target, one contact, one log row each", async () => {
    const { importCollegeList } = await import("@/lib/actions/collegeList");
    const before = (data.recruiting_targets ?? []).length;
    const state = await importCollegeList(ORG_WITH_MODULES, IDS.athleteNoGpa, { error: null, done: false, added: 0, skipped: 0, failed: 0, rows: [], ignoredColumns: [] }, form({ text: fixtureSheet() }));
    expect(state.error).toBeNull();
    expect(state.rows.map((r) => [r.line, r.outcome])).toEqual([
      [2, "add"],
      [3, "fail"],
      // The fixture's test athlete already has Fixture College.
      [4, "skip"],
    ]);
    expect(state.rows[2]!.reason).toBe("Already on this athlete's board. Nothing was changed.");
    expect([state.added, state.skipped, state.failed]).toEqual([1, 1, 1]);
    const targets = writes.filter((w) => w.table === "recruiting_targets" && w.op === "insert");
    expect(targets).toHaveLength(1);
    for (const t of targets) expect((t.rows as { athlete_id: string }[])[0]!.athlete_id).toBe(IDS.athleteNoGpa);
    expect(writes.filter((w) => w.table === "contacts" && w.op === "insert")).toHaveLength(1);
    expect(writes.filter((w) => w.table === "activity_log" && w.op === "insert")).toHaveLength(1);
    expect((data.recruiting_targets ?? []).length).toBe(before + 1);
  });

  it("only an Admin may import, and never for another org's athlete", async () => {
    const { importCollegeList } = await import("@/lib/actions/collegeList");
    const empty = { error: null, done: false, added: 0, skipped: 0, failed: 0, rows: [], ignoredColumns: [] };
    currentUser = MEMBER_ID;
    await expect(importCollegeList(ORG_WITH_MODULES, IDS.athleteNoGpa, empty, form({ text: fixtureSheet() }))).rejects.toThrow();
    currentUser = OWNER_ID;
    const other = await importCollegeList(ORG_WITH_MODULES, "00000000-0000-0000-0000-00000000ffff", empty, form({ text: fixtureSheet() }));
    expect(other.error).toMatch(/not on this org's roster/);
    expect(writes.filter((w) => w.op === "insert")).toHaveLength(0);
  });
});

// Dec 4, 2026 finish order, item 1: a full name on a list finds the short
// name on file. Names below are the directory's own, checked on
// production 2026-12-05. Verified this law bites: dropped the core-name
// step from makeSchoolMatcher and watched Columbia and Holy Cross fail;
// let an ambiguous core name pick the first school and watched the Miami
// case fail; reverted each.
import { coreKey, makeSchoolMatcher, OFFICIAL_NAMES, OTHER_NAMES } from "@/lib/schools/names";

describe("LAW: one school, many names, never a guess (Dec 4 finish order)", () => {
  const onFile = ["Columbia", "Columbia International University", "UConn", "University of Connecticut-Avery Point", "St. John's", "St. John Fisher University", "Holy Cross", "LIU", "Sacred Heart", "Tulane University", "Miami University", "University of Miami"].map((name, i) => ({ id: `s${i}`, name, division: "D1" }));
  const match = makeSchoolMatcher(onFile);
  const nameOf = (n: string) => {
    const m = match(n);
    return m.school ? m.school.name : m.reason;
  };
  it("the Paradis list's full names find the short names on file", () => {
    expect(nameOf("Columbia University")).toBe("Columbia");
    expect(nameOf("University of Connecticut")).toBe("UConn");
    expect(nameOf("St. John's University")).toBe("St. John's");
    expect(nameOf("Saint John's University")).toBe("St. John's");
    expect(nameOf("College of the Holy Cross")).toBe("Holy Cross");
    expect(nameOf("Long Island University")).toBe("LIU");
    expect(nameOf("Sacred Heart University")).toBe("Sacred Heart");
    expect(nameOf("Tulane University")).toBe("Tulane University");
  });
  it("a name never lands on a different school that shares a word", () => {
    expect(nameOf("Columbia International University")).toBe("Columbia International University");
    expect(nameOf("St. John Fisher University")).toBe("St. John Fisher University");
    expect(nameOf("University of Connecticut-Avery Point")).toBe("University of Connecticut-Avery Point");
  });
  it("two schools behind one name is refused, never guessed", () => {
    expect(nameOf("Miami")).toBe("ambiguous");
    expect(nameOf("Nowhere University")).toBe("none");
  });
  it("the import says when it read a name as the one on file", () => {
    const p = planCollegeList(`School Name,Status\nColumbia University,Target\nUniversity of Connecticut,Target`, { schools: onFile, onBoard: new Set(), contactKeys: new Set() });
    expect(p.rows.map((r) => [r.outcome, r.target?.schoolName, r.warnings[0]])).toEqual([
      ["add", "Columbia", "Read as Columbia, the name on file."],
      ["add", "UConn", "Read as UConn, the name on file."],
    ]);
  });
  // 2026-12-22, the logic sweep: with only one of two like-named schools on
  // file, "University of Washington" was read as Washington College and
  // "Cornell University" as Cornell College in Iowa. Both are on file now,
  // so the full name is exact and the bare word is refused.
  it("a common, short or former name finds the one school it means, and two like names never swap", () => {
    const on = ["LSU New Orleans", "University of Texas at Austin", "University of Miami (Florida)", "Miami University (Ohio)", "Cornell University", "Cornell College", "University of Washington", "Washington College"].map((name, i) => ({ id: `n${i}`, name, division: "D1" }));
    const m = makeSchoolMatcher(on);
    const of = (n: string) => {
      const r = m(n);
      return r.school ? r.school.name : r.reason;
    };
    expect(of("University of New Orleans")).toBe("LSU New Orleans");
    expect(of("University of Texas")).toBe("University of Texas at Austin");
    expect(of("University of Miami")).toBe("University of Miami (Florida)");
    expect(of("Miami University")).toBe("Miami University (Ohio)");
    expect(of("Cornell University")).toBe("Cornell University");
    expect(of("University of Washington")).toBe("University of Washington");
    expect(of("Cornell")).toBe("ambiguous");
    expect(of("UCLA")).toBe("none");
    expect(OTHER_NAMES["usc"]).toBeUndefined();
    for (const [k, v] of Object.entries(OTHER_NAMES)) {
      expect(k).toBe(k.toLowerCase());
      expect(OFFICIAL_NAMES[k]).toBeUndefined();
      expect(v.toLowerCase()).not.toBe(k);
    }
  });
  it("every official name points at a short name, and core keys read Saint as St.", () => {
    for (const short of Object.values(OFFICIAL_NAMES)) expect(short).toMatch(/^[A-Z][A-Za-z]+$/);
    expect(coreKey("Saint John's University")).toBe(coreKey("St. John's"));
  });
});
