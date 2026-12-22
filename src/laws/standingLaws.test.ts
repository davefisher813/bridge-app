// One status, one level, everywhere (Dave, 2026-12-22: "the app says some
// guys are in high school who are in college").
//
// The level (High School, High School Graduate, College, College
// Graduate, a kind of transfer, Drafted) is levelOf() in
// src/lib/standing.ts, and the status is effectiveStatus() and
// currentStatus() in src/lib/placement.ts. No screen, export or action
// works either one out on its own.
//
// Verified these laws bite, each planted and reverted:
//   - levelOf() returned the recruit type first, as the screens used to:
//     the level table and the staff, family and member screens failed.
//   - currentStatus() returned the column: the staff, family and member
//     screens failed, and so did the reopen.
//   - roster/[id]/matches read athlete.status again: the source scan named
//     the file.
//   - updateAthlete let a hand edit take Committed to Active: refused-edit
//     law failed with the commitment still on the board.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { buildFixture, FAMILY_ID, IDS, MEMBER_ID, ORG_WITH_MODULES, OWNER_ID } from "@/testing/fixture";
import { createFakeClient, type Dataset, type RecordedWrite } from "@/testing/fakeSupabase";
import { errorsOf, form, run } from "@/testing/actionHarness";
import { orgToday } from "@/lib/datetime/today";
import { committedByAthlete, currentStatus, effectiveStatus, placementAthlete, placementMeta, placementOf } from "@/lib/placement";
import { classLine, levelOf } from "@/lib/standing";
import { ATHLETE_STATUSES } from "@/lib/validation/athlete";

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
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => createFakeClient(data, { userId: currentUser, recorded: writes }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => createFakeClient(data, { userId: currentUser, recorded: writes }) }));

beforeEach(() => {
  currentUser = OWNER_ID;
  writes = [];
  data = buildFixture();
});

const P = (v: Record<string, string>) => Promise.resolve(v);
async function render(modulePath: string, id?: string): Promise<string> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const mod = (await import(/* @vite-ignore */ modulePath)) as { default: (p: Record<string, unknown>) => Promise<unknown> };
  const html = renderToStaticMarkup((await mod.default({ params: P({ slug: ORG_WITH_MODULES, ...(id ? { id } : {}) }), searchParams: P({}) })) as never);
  return html.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");
}
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const athlete = (id: string) => data.athletes!.find((a) => a.id === id)!;
// The words a list row or a header carries for one name.
const near = (html: string, name: string, span = 420) => {
  const t = words(html);
  const at = t.indexOf(name);
  expect(at, `${name} is on the screen`).toBeGreaterThan(-1);
  return t.slice(at, at + span);
};

describe("LAW: the level follows the status, never the recruit type alone", () => {
  const hs = (gradYear: number | null) => ({ recruitType: "hs", gradYear });
  const DAY = "2026-12-22";

  it("an athlete recruited out of high school reads College once enrolled, whatever the class year says", () => {
    for (const y of [null, 2022, 2027]) {
      expect(levelOf(hs(y), "Enrolled", DAY)).toBe("College");
      expect(levelOf(hs(y), "Graduated", DAY)).toBe("College Graduate");
      expect(levelOf(hs(y), "Drafted", DAY)).toBe("Drafted");
    }
    expect(levelOf({ recruitType: "transfer_4to4", gradYear: null }, "Enrolled", DAY)).toBe("College");
    expect(levelOf({ recruitType: "transfer_4to4", gradYear: null }, "Transferring", DAY)).toBe("Transfer (4-to-4)");
  });

  it("a class rolls over on July 1 of its year, in every status that is not yet college", () => {
    for (const status of ["Active", "Committed", "Inactive"]) {
      expect(levelOf(hs(2026), status, "2026-06-30")).toBe("High School");
      expect(levelOf(hs(2026), status, "2026-07-01")).toBe("High School Graduate");
      expect(levelOf(hs(2027), status, DAY)).toBe("High School");
      expect(levelOf(hs(null), status, DAY)).toBe("High School");
    }
  });

  it("the class line is always the high school class, and says so once they have left", () => {
    expect(classLine(hs(2027), "Active", DAY)).toBe("Class of 2027");
    expect(classLine(hs(2022), "Enrolled", DAY)).toBe("High School Class of 2022");
    expect(classLine(hs(2025), "Active", DAY)).toBe("High School Class of 2025");
    expect(classLine(hs(null), "Enrolled", DAY)).toBeNull();
  });

  it("no status leaves a college athlete reading High School", () => {
    for (const status of ATHLETE_STATUSES) {
      const level = levelOf(hs(2022), status, DAY);
      expect(level, status).not.toBe("High School");
    }
  });
});

describe("LAW: a commitment whose enrollment day has come is an enrollment", () => {
  const row = (over: Record<string, unknown>) => ({ status: "Committed", recruit_type: "hs", first_full_time_enrollment: "2026-09-26", ...over });

  it("for a high school recruit, from the day itself; never for a transfer, whose date is another school's", () => {
    expect(currentStatus(row({}), "2026-09-26")).toBe("Enrolled");
    expect(currentStatus(row({}), "2026-09-25")).toBe("Committed");
    expect(currentStatus(row({ first_full_time_enrollment: null }), "2026-12-22")).toBe("Committed");
    expect(currentStatus(row({ recruit_type: "transfer_juco" }), "2026-12-22")).toBe("Committed");
    for (const s of ATHLETE_STATUSES.filter((x) => x !== "Committed")) expect(currentStatus(row({ status: s }), "2026-12-22")).toBe(s);
  });

  it("the placement still names the committed school, and Since is only said of a first college", () => {
    const targets = [{ id: "t", status: "Committed", schoolName: "Fixture State" }];
    const p = placementOf(placementAthlete(row({}), "2026-12-22"), targets)!;
    expect(p).toMatchObject({ state: "Enrolled", name: "Fixture State" });
    expect(effectiveStatus(placementAthlete(row({}), "2026-12-22"), targets)).toBe("Enrolled");
    expect(placementMeta(p, { recruitType: "hs", firstEnrollment: "2026-09-26" })).toMatch(/^Since /);
    expect(placementMeta(p, { recruitType: "transfer_4to4", firstEnrollment: "2023-08-20" })).toBeUndefined();
  });

  it("committedByAthlete keeps only commitments", () => {
    const m = committedByAthlete([
      { id: "1", athlete_id: "a", status: "Committed", schools: [{ name: "X" }] },
      { id: "2", athlete_id: "a", status: "Offer", schools: { name: "Y" } },
    ]);
    expect(m.get("a")).toEqual([{ id: "1", status: "Committed", schoolName: "X" }]);
  });
});

describe("LAW: every screen says the same status and level for the same athlete", () => {
  // A high school recruit, committed on the board, whose enrollment day
  // has come: the exact record Dave saw reading as a high schooler.
  const stale = () => {
    Object.assign(athlete(IDS.athleteCommitted), { first_full_time_enrollment: "2026-09-26", detail: { kind: "hs", gradYear: 2026 } });
    data.athlete_guardians!.push({ org_id: athlete(IDS.athleteCommitted).org_id, athlete_id: IDS.athleteCommitted, user_id: FAMILY_ID, relationship: "parent", created_at: "2026-09-03T12:00:00.000Z" });
  };
  const NAME = "Fixture Committed";

  it("staff: the roster, the profile and the export", async () => {
    stale();
    const listed = near(await render("@/app/org/[slug]/roster/page"), `${NAME} baseball`, 200);
    expect(listed).toMatch(/Enrolled at/);
    expect(listed).not.toMatch(/Committed to|High School/);

    const profile = words(await render("@/app/org/[slug]/roster/[id]/page", IDS.athleteCommitted));
    expect(profile).toMatch(/baseball · SS · College ·/);
    expect(profile).toMatch(/Status Enrolled/);
    expect(profile).toMatch(/Level College/);
    expect(profile).toMatch(/Class High School Class of 2026/);
    expect(profile).toMatch(/Mark Graduated/);
    expect(profile).not.toMatch(/Mark Enrolled/);

    const { GET } = await import("@/app/org/[slug]/roster/export/route");
    const url = `http://x/org/${ORG_WITH_MODULES}/roster/export?ids=${IDS.athleteCommitted}`;
    const csv = await (await GET(new Request(url) as never, { params: P({ slug: ORG_WITH_MODULES }) } as never)).text();
    expect(csv).toMatch(/"Fixture Committed","baseball","SS","Enrolled","College","2026"/);
  });

  it("the family and the member see it too", async () => {
    stale();
    currentUser = FAMILY_ID;
    expect(words(await render("@/app/org/[slug]/family/[id]/page", IDS.athleteCommitted))).toMatch(/baseball · SS · College ·/);
    currentUser = MEMBER_ID;
    const listed = near(await render("@/app/org/[slug]/member/program/page"), `${NAME} High School Class of 2026`, 200);
    expect(listed).toMatch(/Enrolled at/);
    expect(listed).not.toMatch(/Committed to/);
  });

  it("nobody Enrolled, Graduated or Drafted reads High School as a level on any of them", async () => {
    for (const id of [IDS.athleteEnrolled, IDS.athleteGraduated, IDS.athleteDrafted]) {
      const html = words(await render("@/app/org/[slug]/roster/[id]/page", id));
      expect(html, id).not.toMatch(/· High School( ·| |$)(?!Class|Graduate)/);
      expect(html, id).not.toMatch(/Level High School/);
    }
  });

  // Inactive on the row, a commitment on the board: the roster always read
  // this athlete as Committed while Matches, Targets and the school page
  // read the column and said Inactive.
  it("a commitment on the board outranks the column on every screen that shows a status", async () => {
    athlete(IDS.athleteCommitted).status = "Inactive";
    expect(words(await render("@/app/org/[slug]/roster/[id]/matches/page", IDS.athleteCommitted))).toMatch(/Matches stopped scoring once Fixture Committed committed/);
    const target = data.recruiting_targets!.find((t) => t.athlete_id === IDS.athleteCommitted && t.status === "Committed")!;
    expect(words(await render("@/app/org/[slug]/targets/[id]/page", target.id as string))).not.toMatch(/Inactive/);
    const board = near(await render("@/app/org/[slug]/targets/page"), NAME, 260);
    expect(board).not.toMatch(/Inactive/);
    expect(near(await render("@/app/org/[slug]/schools/[id]/page", target.school_id as string), NAME, 160)).not.toMatch(/Inactive/);
  });
});

describe("LAW: a hand edit cannot leave the column and the board disagreeing", () => {
  it("Committed leaves only through Reopen Recruiting, so the commitment never stays behind an Active athlete", async () => {
    const { updateAthlete } = await import("@/lib/actions/athletes");
    for (const next of ["Active", "Inactive"]) {
      const r = await run(() => updateAthlete(ORG_WITH_MODULES, IDS.athleteCommitted, { errors: {}, values: {} }, form({ name: "Fixture Committed", sport: "Baseball", recruitType: "hs", status: next })));
      expect(errorsOf(r.state).status, next).toMatch(/Reopen Recruiting/);
      expect(athlete(IDS.athleteCommitted).status).toBe("Committed");
    }
  });

  it("an enrolled athlete left at Committed reopens as a transfer, not back to a high school recruit", async () => {
    athlete(IDS.athleteCommitted).first_full_time_enrollment = "2026-09-26";
    const { applyReopen } = await import("@/lib/data/reopen");
    const client = createFakeClient(data, { userId: OWNER_ID, recorded: writes });
    const result = await applyReopen(client as never, athlete(IDS.athleteCommitted).org_id as string, IDS.athleteCommitted, { eligibilityYearsRemaining: 4 });
    expect(result?.status).toBe("Transferring");
    expect(athlete(IDS.athleteCommitted).recruit_type).toBe("transfer_4to4");
  });
});

describe("LAW: nothing works a status or a level out on its own", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !/\.test\./.test(f) ? [p] : [];
    });
  const SRC = join(process.cwd(), "src");
  const all = files(SRC)
    .map((p) => ({ p: relative(SRC, p), text: readFileSync(p, "utf8") }))
    .filter((f) => !f.p.startsWith("laws/") && !f.p.startsWith("testing/"));

  it("only src/lib/standing.ts turns a recruit type into words", () => {
    const own = all.filter((f) => /hs:\s*"High School"/.test(f.text)).map((f) => f.p);
    expect(own).toEqual([]);
  });

  // The rules take an effective status. Handing them the column is how
  // the screens came apart.
  it("no screen or action hands an athlete's raw column to a status rule", () => {
    const RAW = /\b(isScoredStatus|isPlacedStatus|isClosedStatus|nextOutcomes|canReopen|reopenedStatus|closedSentence|placedSentence|isRecruiting)\(\s*(athlete|athleteRow|a)\??\.status/;
    const bad = all.filter((f) => (f.p.startsWith("app/") || f.p.startsWith("lib/actions/") || f.p === "lib/data/loadTarget.ts" || f.p === "lib/data/reopen.ts") && RAW.test(f.text)).map((f) => f.p);
    // bulkChangeStatus holds the committed targets beside the rows itself.
    expect(bad).toEqual([]);
  });

  it("today is never later than itself: the rollover reads the org's calendar day", () => {
    const y = Number(orgToday().slice(0, 4));
    expect(levelOf({ recruitType: "hs", gradYear: y - 1 }, "Active")).toBe("High School Graduate");
    expect(levelOf({ recruitType: "hs", gradYear: y + 1 }, "Active")).toBe("High School");
  });
});
