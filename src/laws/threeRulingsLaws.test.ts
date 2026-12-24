// Three rulings on the matching contract, 2026-12-23
// (docs/MATCHING_CONTRACT.md, amendment of that date):
//   1. a two-way player is scored as a pitcher and in the field, and the
//      better one stands;
//   2. an outfielder is held to the outfield arm number;
//   3. the school a transfer is leaving stays out of their matches.
//
// Verified these laws bite, each planted and reverted: scored the pitcher's
// side alone; kept the worse side; let a conflict's 15 beat a plain 0; let
// staff grades alone win a side; put the infield arm back for everyone;
// ignored which position is listed first; scored a transfer's own school;
// left a row stored before the transfer; read one side for a position of
// need, and for the log form; trusted the id of a school no longer on file.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildFixture, IDS, ORG_WITH_MODULES, OWNER_ID } from "@/testing/fixture";
import { createFakeClient, type Dataset, type RecordedWrite } from "@/testing/fakeSupabase";
import { BASEBALL_SOFTBALL_POSITIONS, tierFor } from "@/lib/fit/benchmarks";
import { baseballPositionGroups, isOutfielder, metricsFor, positionGroupsOf, scoreAthletic } from "@/lib/fit";
import { scoreFit } from "@/lib/fit/score";
import { recomputeFitsForAthlete, recomputeFitsForOrg, recomputeFitsForOrgSchool, recomputeFitsForSchools } from "@/lib/data/fits";
import { leavingSchoolId } from "@/lib/schools/leaving";
import { makeSchoolMatcher } from "@/lib/schools/names";
import type { Athlete, School } from "@/lib/fit/types";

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
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => createFakeClient(data, { userId: OWNER_ID, recorded: writes }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => createFakeClient(data, { userId: OWNER_ID, recorded: writes }) }));

beforeEach(() => {
  writes = [];
  data = buildFixture();
});

const P = (v: Record<string, string>) => Promise.resolve(v);
async function words(modulePath: string, params: Record<string, string>): Promise<string> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const mod = (await import(/* @vite-ignore */ modulePath)) as { default: (p: Record<string, unknown>) => Promise<unknown> };
  const html = renderToStaticMarkup((await mod.default({ params: P({ slug: ORG_WITH_MODULES, ...params }), searchParams: P({}) })) as never);
  return html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}
const client = () => createFakeClient(data, { userId: OWNER_ID, recorded: writes }) as never;
const athlete = (over: Partial<Athlete> = {}): Athlete => ({ id: "a", orgId: "o", recruitType: "hs", name: "T", sport: "Baseball", position: "OF/RHP", gpa: 3.4, detail: { kind: "hs", gradYear: 2028 }, ...over }) as Athlete;
const school = (over: Partial<School> = {}): School => ({ id: "s", name: "Fixture State", division: "D2", sportsSponsored: ["Baseball"], ...over }) as School;
const EVERY_LEVEL = [school({ division: "D1", programTier: "elite_d1" }), school({ division: "D1", programTier: "mid_d1" }), school({ division: "D1", programTier: "low_d1" }), school({ division: "D2" }), school({ division: "JUCO D1" })];

describe("LAW: a two-way player is scored on both sides and the better one stands (ruling 1)", () => {
  it("reads both sides of the position, whichever is written first, and one side for everybody else", () => {
    expect(baseballPositionGroups("OF/RHP")).toEqual(["rhp", "corner"]);
    expect(baseballPositionGroups("LHP / 1B")).toEqual(["lhp", "corner"]);
    expect(baseballPositionGroups("SS, P")).toEqual(["rhp", "middle_inf"]);
    expect(baseballPositionGroups("RHP/C")).toEqual(["rhp", "catcher"]);
    for (const one of ["RHP", "OF", "SS", "C", "OF/1B", "OF/3B", "C/UTL", ""]) expect(baseballPositionGroups(one).length, one).toBeLessThan(2);
  });

  it("a 60 time with no fastball counts, and says which side it is for", () => {
    const r = scoreAthletic(athlete({ measurables: { sixty: 6.9 } }), school());
    expect(r.confidence).not.toBe("unknown");
    expect(r.score).toBe(scoreAthletic(athlete({ position: "OF", measurables: { sixty: 6.9 } }), school()).score);
    expect(r.reasons.join(" ")).toMatch(/60 time 6\.9s meets target/);
    expect(r.reasons).toContain("Two-way player: scored as a position player, the side with numbers on file");
    expect(scoreFit(athlete({ measurables: { sixty: 6.9 } }), school()).counted).toContain("athletic");
  });

  it("with numbers on both sides it is always the better of the two, and a side under its floor never costs the other", () => {
    const numbers: Record<string, number>[] = [
      { fbVelo: 94, strikePct: 66, sixty: 8.4, exitVelo: 70, armVelo: 70 },
      { fbVelo: 70, sixty: 6.7, exitVelo: 101, armVelo: 96 },
      { fbVelo: 88, sixty: 7.1, exitVelo: 91, armVelo: 85 },
      { fbVelo: 60, sixty: 9 },
      // A 0 that is only a low score still beats a 15 that is a conflict.
      { strikePct: 40, sixty: 9 },
    ];
    for (const measurables of numbers) {
      for (const s of EVERY_LEVEL) {
        const both = scoreAthletic(athlete({ measurables }), s);
        const sides = ["RHP", "OF"].map((position) => scoreAthletic(athlete({ position, measurables }), s));
        const open = sides.filter((x) => !x.veto);
        const want = (open.length > 0 ? open : sides).reduce((a, b) => (b.score > a.score ? b : a));
        const at = `${JSON.stringify(measurables)} ${tierFor(s)}`;
        expect(both.score, at).toBe(want.score);
        expect(both.veto, at).toBe(open.length === 0);
        expect(both.reasons.at(-1), at).toMatch(/the better of the two$/);
      }
    }
  });

  it("no number for either side is still not a score, and names what both sides need", () => {
    const r = scoreAthletic(athlete({ measurables: { heightIn: 73 } }), school());
    expect(r.confidence).toBe("unknown");
    expect(r.warnings.join(" ")).toMatch(/FB velo, Strike %, 60 time, Exit velo, Arm strength/);
  });

  it("staff grades alone never outrank a measured side", () => {
    const grades = { frame: 80, athleticism: 80, skill: 80, iq: 80, competitiveness: 80 };
    const r = scoreAthletic(athlete({ measurables: { sixty: 8 }, grades }), school());
    expect(r.veto).toBe(true);
    expect(scoreAthletic(athlete({ measurables: { sixty: 7.0 }, grades }), school()).reasons.join(" ")).toMatch(/60 time/);
  });

  it("the log form leads with both sides' numbers, and either side fills a position of need", () => {
    const first = metricsFor("Baseball", positionGroupsOf("Baseball", "OF/RHP")).first.map((m) => m.key);
    expect(first).toEqual(["fbVelo", "strikePct", "sixty", "armVelo", "exitVelo"]);
    const need = (position: string) => scoreFit(athlete(), school(), { positionalNeed: [{ position }] }).reasons.join(" ");
    expect(need("RHP")).toMatch(/needs a RHP/);
    expect(need("OF")).toMatch(/needs a OF/);
    expect(need("SS")).not.toMatch(/needs a/);
  });

  it("the athlete's page shows the 60 of a two-way player", async () => {
    Object.assign(data.athletes!.find((a) => a.id === IDS.athlete)!, { position: "OF/RHP" });
    data.athlete_metrics = [{ ...(data.athlete_metrics![0] ?? {}), id: "m60", org_id: data.athletes!.find((a) => a.id === IDS.athlete)!.org_id, athlete_id: IDS.athlete, metric: "sixty", value: 6.9, measured_on: "2026-12-01", source: "premier" }];
    expect(await words("@/app/org/[slug]/roster/[id]/page", { id: IDS.athlete })).toMatch(/6\.90 s/);
  });
});

describe("LAW: an outfielder is held to the outfield arm number (ruling 2)", () => {
  it("the first position listed says whether the arm is an outfielder's", () => {
    for (const out of ["OF", "LF", "RF", "CF", "Outfielder", "Center Field", "OF/1B", "OF/3B", "OF/RHP", "RHP/OF", "CF/SS"]) expect(isOutfielder(out), out).toBe(true);
    for (const no of ["SS", "2B", "1B", "3B", "DH", "MIF", "1B/OF", "SS/CF", "C", "RHP", "", undefined]) expect(isOutfielder(no), String(no)).toBe(false);
  });

  it("at every level an outfield arm meets at the outfield number and an infield arm at the infield one", () => {
    for (const [position, group, arm] of [["OF", "corner", "armOf"], ["CF", "middle_inf", "armOf"], ["3B", "corner", "armInf"], ["SS", "middle_inf", "armInf"]] as const) {
      for (const s of EVERY_LEVEL) {
        const want = BASEBALL_SOFTBALL_POSITIONS.find((p) => p.id === group)!.metrics.find((m) => m.tier === tierFor(s))![arm]!;
        const at = (armVelo: number) => scoreAthletic(athlete({ position, measurables: { armVelo } }), s).score;
        expect(at(want), `${position} ${tierFor(s)}`).toBe(100);
        expect(at(want - 1), `${position} ${tierFor(s)}`).toBe(50);
      }
    }
  });

  it("so an 80 mph arm meets for a D2 third baseman and is near for a D2 outfielder", () => {
    const words80 = (position: string) => {
      const r = scoreAthletic(athlete({ position, measurables: { armVelo: 80 } }), school());
      return [...r.reasons, ...r.warnings].join(" ");
    };
    expect(words80("3B")).toMatch(/Arm strength 80 mph meets target \(80\.0 mph\)/);
    expect(words80("OF")).toMatch(/Arm strength 80 mph near target \(82\.0 mph\)/);
  });
});

describe("LAW: the school a transfer is leaving stays out of their matches (ruling 3)", () => {
  const T = IDS.athleteTransferring;
  const row = () => data.athletes!.find((a) => a.id === T)!;
  const orgId = () => row().org_id as string;
  const scored = () => data.athlete_school_fits!.filter((f) => f.athlete_id === T).map((f) => f.school_id);
  // Rows stored before the transfer, or before this rule.
  const plantRows = () => {
    const base = data.athlete_school_fits![0]!;
    data.athlete_school_fits = [
      ...data.athlete_school_fits!.filter((f) => f.athlete_id !== T),
      ...data.schools!.map((s, i) => ({ ...base, id: `t${i}`, athlete_id: T, school_id: s.id, inputs_hash: "old" })),
    ];
  };

  it("is found by the kept id, else by a name that means one school, and never guessed", () => {
    const on = ["Cornell College", "Cornell University", "The City College of New York"].map((name, i) => ({ id: `s${i}`, name, division: "D3" }));
    const byId = new Map(on.map((s) => [s.id, s]));
    const of = (detail: Record<string, unknown>, recruitType = "transfer_4to4") => leavingSchoolId({ recruitType, detail } as never, byId, makeSchoolMatcher(on));
    expect(of({ kind: "transfer", currentSchool: "anything", currentSchoolId: "s1" })).toBe("s1");
    expect(of({ kind: "transfer", currentSchool: "City College of New York" })).toBe("s2");
    expect(of({ kind: "transfer", currentSchool: "City College of New York", currentSchoolId: "gone" })).toBe("s2");
    expect(of({ kind: "transfer", currentSchool: "Cornell" })).toBeNull();
    expect(of({ kind: "transfer", currentSchool: "" })).toBeNull();
    expect(of({ kind: "hs", gradYear: 2027 }, "hs")).toBeNull();
  });

  it("every recompute leaves it out and takes away a row stored before", async () => {
    expect((row().detail as { currentSchool: string }).currentSchool).toBe("Fixture State University");
    const others = data.schools!.map((s) => s.id).filter((id) => id !== IDS.school);
    expect(others.length).toBeGreaterThan(0);
    const runs: [string, () => Promise<{ error: string | null }>][] = [
      ["athlete", () => recomputeFitsForAthlete(client(), orgId(), T)],
      ["org", () => recomputeFitsForOrg(client(), orgId())],
      ["one school in the org", () => recomputeFitsForOrgSchool(client(), orgId(), IDS.school)],
      ["schools", () => recomputeFitsForSchools(client(), [IDS.school])],
    ];
    for (const [what, run] of runs) {
      plantRows();
      expect(scored(), what).toContain(IDS.school);
      expect((await run()).error, what).toBeNull();
      expect(scored(), what).not.toContain(IDS.school);
      expect(scored().sort(), what).toEqual([...others].sort());
    }
  });

  it("the school comes back when it is no longer theirs, and is never taken from a high school recruit", async () => {
    await recomputeFitsForAthlete(client(), orgId(), T);
    expect(scored()).not.toContain(IDS.school);
    row().detail = { ...(row().detail as object), currentSchool: "Somewhere Else Entirely" };
    await recomputeFitsForAthlete(client(), orgId(), T);
    expect(scored()).toContain(IDS.school);
    await recomputeFitsForAthlete(client(), orgId(), IDS.athlete);
    expect(data.athlete_school_fits!.some((f) => f.athlete_id === IDS.athlete && f.school_id === IDS.school)).toBe(true);
  });

  it("and Matches does not list it", async () => {
    await recomputeFitsForAthlete(client(), orgId(), T);
    const page = await words("@/app/org/[slug]/roster/[id]/matches/page", { id: T });
    expect(page).toMatch(/schools? scored/);
    expect(page).not.toContain("Fixture State University ");
  });
});
