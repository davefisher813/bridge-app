// The logic sweep's matching faults (2026-12-22): places the code broke a
// rule docs/MATCHING_CONTRACT.md or docs/BUSINESS_RULES.md states. None of
// them changes the contract; the tie order is held in rank.test.ts and was
// not touched.
//
// Verified these laws bite, each planted and reverted: took isJuco out of
// isD1D2, isD1 and normalizeDivision; put 5 mph back as near for arm strength;
// put the out-of-state total back in the school-only model; put `P\b` back
// in the position test; let a dated need match a missing class year; wrote
// every row back in store(); counted Unknown as scored on the profile;
// dropped the region clear from a school edit; let a stored profile age through.
// 2026-12-23, the GPA ruling: made scoreFit call a one-part score Unknown;
// dropped partial rows from the Matches list, the family's Matches, the
// profile and Today's Strong Matches in turn. Each failed, and was reverted.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildFixture, FAMILY_ID, IDS, ORG_WITH_MODULES, OWNER_ID } from "@/testing/fixture";
import { createFakeClient, type Dataset, type RecordedWrite } from "@/testing/fakeSupabase";
import { isD1, isD1D2, isD3 } from "@/lib/fit/benchmarks";
import { normalizeDivision } from "@/lib/fit/ncaa/initialEligibility";
import { baseballPositionGroup, scoreAthletic, sponsorsSport } from "@/lib/fit/athletic";
import { scoreAcademic } from "@/lib/fit/academic";
import { estimateNetCost, scoreFinancial } from "@/lib/fit/financial";
import { scoreFit } from "@/lib/fit/score";
import { BANDS, STALE_PROFILE_DAYS, staleProfileWarning } from "@/lib/fit/contract";
import { isMatchTag } from "@/lib/fit/bands";
import { SCHOOL_DIVISIONS } from "@/lib/validation/school";
import { loadFitsForAthlete, recomputeFitsForAthlete, recomputeFitsForOrg, recomputeFitsForSchools } from "@/lib/data/fits";
import type { Athlete, School } from "@/lib/fit/types";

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
async function words(modulePath: string, params: Record<string, string>): Promise<string> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const mod = (await import(/* @vite-ignore */ modulePath)) as { default: (p: Record<string, unknown>) => Promise<unknown> };
  const html = renderToStaticMarkup((await mod.default({ params: P({ slug: ORG_WITH_MODULES, ...params }), searchParams: P({}) })) as never);
  return html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}
const client = () => createFakeClient(data, { userId: OWNER_ID, recorded: writes }) as never;
const org = () => data.athletes!.find((a) => a.id === IDS.athlete)!.org_id as string;
const athlete = (over: Partial<Athlete> = {}): Athlete => ({ id: "a", orgId: "o", recruitType: "hs", name: "T", sport: "Baseball", position: "SS", gpa: 3.4, detail: { kind: "hs", gradYear: 2028 }, ...over }) as Athlete;
const school = (over: Partial<School> = {}): School => ({ id: "s", name: "Fixture State", division: "D1", sportsSponsored: ["Baseball"], ...over }) as School;

describe("LAW: a junior college is never read as an NCAA school", () => {
  it("no JUCO division is D1, D2 or under the Eligibility Center; the NCAA's own still are", () => {
    for (const d of [...SCHOOL_DIVISIONS.filter((x) => x.startsWith("JUCO")), "JUCO", "NJCAA D1", "NJCAA Division II"]) {
      expect(isD1D2(d), d).toBe(false);
      expect(isD1(d), d).toBe(false);
      expect(normalizeDivision(d), d).toBeNull();
    }
    expect([isD1("D1"), isD1D2("D2"), isD3("D3")]).toEqual([true, true, true]);
    expect(["D1", "D2", "D3"].map(normalizeDivision)).toEqual(["D1", "D2", "D3"]);
  });

  it("so a JUCO match carries no Eligibility Center line and no House roster warning", () => {
    const fit = scoreFit(athlete(), school({ division: "JUCO D1", financials: { rosterSpotsOpen: 0, outstateTotal: 9000 } }));
    expect([...fit.warnings, ...fit.financial.warnings].join(" ")).not.toMatch(/Eligibility Center|House/);
    const d1 = scoreFit(athlete(), school({ financials: { rosterSpotsOpen: 0, outstateTotal: 9000 } }));
    expect(d1.warnings.join(" ")).toMatch(/Eligibility Center/);
  });
});

describe("LAW: near is within 8% of the target, for every number (contract section 3)", () => {
  it("an arm 7% under scores half, and one 9% under scores nothing", () => {
    // Mid-major D1 middle infield: read the target off a passing check.
    const at = (armVelo: number) => scoreAthletic(athlete({ measurables: { armVelo } }), school());
    const target = Number(at(120).reasons[0]!.match(/target \(([\d.]+)/)![1]);
    expect(at(target).score).toBe(100);
    expect(at(target * 0.93).score).toBe(50);
    expect(at(target * 0.91).score).toBe(0);
  });
});

describe("LAW: one school has one cost for one athlete", () => {
  it("the financial part names the in-state cost the net cost starts from", () => {
    const s = school({ division: "D1", state: "NY", financials: { athleticScholarship: "none", instateTotal: 34844, outstateTotal: 58000 } });
    const ny = athlete({ homeState: "NY" });
    expect(estimateNetCost(ny, s)).toBe(34844);
    expect(scoreFinancial(ny, s).reasons.join(" ")).toMatch(/\$35k\/yr/);
    expect(scoreFinancial(athlete({ homeState: "CT" }), s).reasons.join(" ")).toMatch(/\$58k\/yr/);
  });
});

describe("LAW: a position is read as the position it names", () => {
  it.each([
    ["Shortstop", "middle_inf"], ["SS", "middle_inf"], ["MIF", "middle_inf"], ["Second Base", "middle_inf"], ["Center Field", "middle_inf"],
    ["First Base", "corner"], ["3B", "corner"], ["Outfield", "corner"], ["OF/1B", "corner"], ["OF/3B", "corner"], ["OF/INF", "corner"],
    ["Pitcher", "rhp"], ["RHP", "rhp"], ["P", "rhp"], ["OF/RHP", "rhp"], ["LHP", "lhp"], ["Left-Handed Pitcher", "lhp"], ["C", "catcher"], ["Catcher", "catcher"],
    ["INF", null], ["", null],
  ])("%s is %s", (position, group) => {
    expect(baseballPositionGroup(position)).toBe(group);
  });

  it("a position the score has no group for is named, not called missing", () => {
    expect(scoreAthletic(athlete({ position: "INF" }), school()).warnings[0]).toMatch(/Position "INF"/);
    expect(scoreAthletic(athlete({ position: undefined }), school()).warnings[0]).toMatch(/Position not set/);
  });
});

describe("LAW: one rule says whether a school plays the sport", () => {
  it("reads the sport, not the spelling, and an empty list as unknown", () => {
    expect(sponsorsSport(["Men's Baseball", "Soccer"], "baseball")).toBe(true);
    expect(sponsorsSport(["Baseball"], "Basketball")).toBe(false);
    expect(sponsorsSport([], "Baseball")).toBe(true);
    expect(sponsorsSport(null, "Baseball")).toBe(true);
    expect(scoreAthletic(athlete(), school({ sportsSponsored: ["Men's Baseball"] })).veto).toBe(false);
    expect(scoreAthletic(athlete(), school({ sportsSponsored: ["Basketball"] })).veto).toBe(true);
  });
});

describe("LAW: a need for a class is filled by that class (contract section 3)", () => {
  const boosted = (a: Athlete, gradYear?: number) => scoreFit(a, school(), { positionalNeed: [{ position: "SS", gradYear }] }).reasons.some((r) => /This program needs/.test(r));
  it("not by another year, not by no year, not by a transfer; an undated need takes any", () => {
    expect(boosted(athlete(), 2028)).toBe(true);
    expect(boosted(athlete(), 2027)).toBe(false);
    expect(boosted(athlete({ detail: { kind: "hs" } as never }), 2027)).toBe(false);
    expect(boosted(athlete({ detail: { kind: "hs" } as never }))).toBe(true);
  });
});

describe("LAW: a GPA is read as it is, and a floor is named for what it is", () => {
  it("0.00 is a GPA; a missing one is not", () => {
    expect(scoreAcademic(athlete({ gpa: 0 }), school()).confidence).not.toBe("unknown");
    expect(scoreAcademic(athlete({ gpa: undefined }), school()).confidence).toBe("unknown");
  });
  it("a school with an average and no minimum never claims the division's as its own", () => {
    const r = scoreAcademic(athlete({ gpa: 1.5 }), school({ academics: { gpaAvg: 3.6 } }));
    expect(r.reasons[0]).toMatch(/typical D1 minimum/);
    expect(r.confidence).toBe("low");
    expect(scoreAcademic(athlete({ gpa: 1.5 }), school({ academics: { gpaMin: 2.5 } })).reasons[0]).toMatch(/below the minimum of 2\.5 here/);
  });
});

describe("LAW: a school profile is stale at 90 days, as of today (contract section 3)", () => {
  it("nothing is said before then, and the count is today's", () => {
    const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
    expect(STALE_PROFILE_DAYS).toBe(90);
    expect(staleProfileWarning("2026-01-01T00:00:00Z", day(89))).toBeNull();
    expect(staleProfileWarning("2026-01-01T00:00:00Z", day(90))).toMatch(/90 days old/);
    expect(staleProfileWarning(null, day(400))).toBeNull();
  });

  it("the age is never stored, and a stored one is replaced by today's on read", async () => {
    await recomputeFitsForAthlete(client(), org(), IDS.athlete);
    const mine = data.athlete_school_fits!.filter((f) => f.athlete_id === IDS.athlete);
    expect(JSON.stringify(mine)).not.toMatch(/days old/);
    const dated = data.schools!.find((s) => s.profile_date)!;
    const row = mine.find((f) => f.school_id === dated.id)!;
    row.warnings = ["School profile is 73 days old: consider refreshing"];
    const at = new Date(new Date(dated.profile_date as string).getTime() + 200 * 86_400_000);
    const read = (await loadFitsForAthlete(client(), org(), IDS.athlete, at)).find((f) => f.school_id === dated.id)!;
    expect(read.warnings).toEqual(["School profile is 200 days old: refresh recommended"]);
  });
});

describe("LAW: a recompute writes what changed, and only that", () => {
  it("the same inputs write nothing, so an old match is never news again", async () => {
    const then = new Date("2026-12-01T12:00:00Z");
    await recomputeFitsForOrg(client(), org(), then);
    const before = data.athlete_school_fits!.filter((f) => f.athlete_id === IDS.athlete).map((f) => f.computed_at);
    expect(before.length).toBeGreaterThan(0);
    writes.length = 0;
    await recomputeFitsForAthlete(client(), org(), IDS.athlete, new Date("2026-12-22T12:00:00Z"));
    expect(writes.filter((w) => w.table === "athlete_school_fits")).toEqual([]);
    data.athletes!.find((a) => a.id === IDS.athlete)!.gpa = 2.2;
    await recomputeFitsForAthlete(client(), org(), IDS.athlete, new Date("2026-12-22T12:00:00Z"));
    expect(writes.some((w) => w.table === "athlete_school_fits" && w.op === "upsert")).toBe(true);
  });

  it("a school edited out of an athlete's region takes its match with it", async () => {
    Object.assign(data.athletes!.find((a) => a.id === IDS.athlete)!, { match_region: "northeast" });
    const s = data.schools!.find((x) => x.id === IDS.school)!;
    Object.assign(s, { state: "CT", location: null });
    await recomputeFitsForSchools(client(), [IDS.school]);
    const has = () => data.athlete_school_fits!.some((f) => f.athlete_id === IDS.athlete && f.school_id === IDS.school);
    expect(has()).toBe(true);
    s.state = "TX";
    await recomputeFitsForSchools(client(), [IDS.school]);
    expect(has()).toBe(false);
  });

  it("a failed read is an error and leaves every stored match alone", async () => {
    await recomputeFitsForAthlete(client(), org(), IDS.athlete);
    const before = data.athlete_school_fits!.length;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = createFakeClient(data, { userId: OWNER_ID, failOn: (table: string, op: string) => (table === "schools" && op === "select" ? "lost" : null) } as never) as { from: (t: string) => unknown };
    const real = failing.from.bind(failing);
    const broken = { ...failing, from: (t: string) => (t === "schools" ? { select: () => ({ order: () => ({ range: async () => ({ data: null, error: { message: "lost" } }) }) }) } : real(t)) };
    Object.assign(data.athletes!.find((a) => a.id === IDS.athlete)!, { match_region: "northeast" });
    expect(await recomputeFitsForAthlete(broken as never, org(), IDS.athlete)).toEqual({ error: "lost", count: 0 });
    expect(data.athlete_school_fits!.length).toBe(before);
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
  });
});

describe("LAW: schools scored are the ones with something to score on", () => {
  it("a school with no overall is counted as not enough data, on the profile, the family's page and Matches alike", async () => {
    const base = data.athlete_school_fits![0]!;
    const [a, b] = data.schools!.slice(0, 2) as [Record<string, unknown>, Record<string, unknown>];
    for (const s of data.schools!) s.sports_sponsored = [];
    const nothing = { academic: { score: 50, confidence: "unknown", veto: false, reasons: [], warnings: [] }, athletic: { score: 50, confidence: "unknown", veto: false, reasons: [], warnings: [] }, financial: { score: 50, confidence: "unknown", veto: false, reasons: [], warnings: [] }, counted: [] };
    data.athlete_school_fits = [
      { ...base, id: "f1", athlete_id: IDS.athlete, school_id: a.id, score: 80, tag: "Safety", partial: false, dimensions: { ...nothing, academic: { ...nothing.academic, score: 80, confidence: "high" }, counted: ["academic"] } },
      { ...base, id: "f2", athlete_id: IDS.athlete, school_id: b.id, score: 0, tag: "Unknown", partial: true, dimensions: nothing },
    ];
    expect(await words("@/app/org/[slug]/roster/[id]/page", { id: IDS.athlete })).toMatch(/1 School Scored for This Athlete/);
    const matches = await words("@/app/org/[slug]/roster/[id]/matches/page", { id: IDS.athlete });
    expect(matches).toMatch(/1 match for .*? of 1 school scored/);
    expect(matches).toMatch(/1 school has not enough data to score/);
    currentUser = FAMILY_ID;
    if (!data.athlete_guardians!.some((g) => g.user_id === FAMILY_ID && g.athlete_id === IDS.athlete)) data.athlete_guardians!.push({ org_id: org(), athlete_id: IDS.athlete, user_id: FAMILY_ID, relationship: "parent" });
    expect(await words("@/app/org/[slug]/family/[id]/page", { id: IDS.athlete })).toMatch(/1 School Scored for This Athlete/);
  });

  it("the target page and the board say the same thing about a pair with no score", async () => {
    data.athlete_school_fits = [];
    const t = data.recruiting_targets!.find((x) => x.id === IDS.target)!;
    expect(data.athletes!.find((a) => a.id === t.athlete_id)!.status).toBe("Active");
    expect(await words("@/app/org/[slug]/targets/page", {})).toMatch(/Not Scored Yet/);
    expect(await words("@/app/org/[slug]/targets/[id]/page", { id: IDS.target })).toMatch(/Not Scored Yet/);
  });
});

// Dave's ruling, 2026-12-23: "YES. A school counts as a match on GPA
// alone." docs/MATCHING_CONTRACT.md, amendment of that date.
describe("LAW: a school counts as a match on GPA alone (Dave, 2026-12-23)", () => {
  const gpaOnly = (gpa: number) => athlete({ gpa, position: undefined });

  it("the engine calls it a match, marks it partial, and names what is missing", () => {
    for (const division of ["D1", "D2", "D3", "NAIA", "JUCO D1"]) {
      const r = scoreFit(gpaOnly(3.4), school({ division }));
      expect(r.counted, division).toEqual(["academic"]);
      expect(r.partial, division).toBe(true);
      expect(r.score, division).toBeGreaterThanOrEqual(BANDS.reach);
      expect(isMatchTag(r.tag), division).toBe(true);
      expect(r.warnings.join(" "), division).toMatch(/No athletic or financial data/);
    }
  });

  it("the other rules still stand: under the NCAA floor is a conflict, and no GPA and nothing else is no score", () => {
    expect(scoreFit(gpaOnly(1.9), school()).tag).toBe("Conflict");
    expect(scoreFit(athlete({ gpa: undefined, position: undefined }), school()).tag).toBe("Unknown");
  });

  it("it is listed and counted on Matches, the profile, the family's screens and Today", async () => {
    const base = data.athlete_school_fits![0]!;
    const s = data.schools![0]!;
    s.sports_sponsored = [];
    const r = scoreFit(gpaOnly(3.4), school());
    const row = { ...base, id: "g1", athlete_id: IDS.athlete, school_id: s.id, score: r.score, tag: r.tag, partial: true, computed_at: new Date().toISOString(), dimensions: { academic: r.academic, athletic: r.athletic, financial: r.financial, counted: r.counted } };
    data.athlete_school_fits = [row];
    data.recruiting_targets = data.recruiting_targets!.filter((t) => t.athlete_id !== IDS.athlete);
    expect(r.score).toBeGreaterThanOrEqual(BANDS.target);

    const matches = await words("@/app/org/[slug]/roster/[id]/matches/page", { id: IDS.athlete });
    expect(matches).toMatch(/1 match for .*? of 1 school scored/);
    expect(matches).toContain(s.name as string);
    const profile = await words("@/app/org/[slug]/roster/[id]/page", { id: IDS.athlete });
    expect(profile).toContain(s.name as string);
    expect(profile).toMatch(/Partial · 1 of 3 scored/);
    expect(await words("@/app/org/[slug]/page", {})).toMatch(/1 Strong Matches/);

    currentUser = FAMILY_ID;
    if (!data.athlete_guardians!.some((g) => g.user_id === FAMILY_ID && g.athlete_id === IDS.athlete)) data.athlete_guardians!.push({ org_id: org(), athlete_id: IDS.athlete, user_id: FAMILY_ID, relationship: "parent" });
    expect(await words("@/app/org/[slug]/family/[id]/matches/page", { id: IDS.athlete })).toContain(s.name as string);
    expect(await words("@/app/org/[slug]/family/[id]/page", { id: IDS.athlete })).toContain(s.name as string);
  });
});
