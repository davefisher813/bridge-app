// The same money and the same count, wherever they are printed
// (Dave, 2026-12-22: "if two pages add the same thing up two ways, make it
// one way").
//
// Verified these laws bite, each planted and reverted: summed the seats'
// give/get into the board's committed again (the board row, the board
// page, Every Seat and the member's Giving all left the header behind);
// passed every pledge to the year section of Fundraising (2025 showed
// 2026's promises); put evaluated.length back in the family's See All;
// dropped the recruiting test from Schools (a committed athlete's college
// read as being recruited); let Advisors count an athlete with no advisor
// as due.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildFixture, FAMILY_ID, IDS, MEMBER_ID, ORG_WITH_MODULES, OWNER_ID } from "@/testing/fixture";
import { createFakeClient, type Dataset } from "@/testing/fakeSupabase";
import { campaignYears, percentOf, type Gift } from "@/lib/fundraising/rollup";
import { isMatchTag } from "@/lib/fit/bands";

let currentUser: string | null = OWNER_ID;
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
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => createFakeClient(data, { userId: currentUser }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => createFakeClient(data, { userId: currentUser }) }));

beforeEach(() => {
  currentUser = OWNER_ID;
  data = buildFixture();
});

const P = (v: Record<string, string>) => Promise.resolve(v);
async function words(modulePath: string, params: Record<string, string> = {}, search: Record<string, string> = {}): Promise<string> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const mod = (await import(/* @vite-ignore */ modulePath)) as { default: (p: Record<string, unknown>) => Promise<unknown> };
  const html = renderToStaticMarkup((await mod.default({ params: P({ slug: ORG_WITH_MODULES, ...params }), searchParams: P(search) })) as never);
  return html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&middot;/g, "·").replace(/\s+/g, " ");
}
const YEAR = 2026;

describe("LAW: the board's committed and delivered read the same on every screen", () => {
  // The seat's give/get is $10,000 and its pledge is set to $8,000, so a
  // screen that adds up seats and one that reads pledges cannot both pass.
  const setPledge = () => {
    data.pledges!.find((p) => p.id === "pl1")!.amount = 8000;
  };
  const Y = { year: String(YEAR) };

  it("the Boards header, the board's row, the board's page, Every Seat and the member's Giving", async () => {
    setPledge();
    const boards = await words("@/app/org/[slug]/board-governance/page", {}, Y);
    expect(boards).toMatch(/\$8,000 Committed/);
    expect(boards).toMatch(/\$5,000 Delivered/);
    expect(boards).toMatch(/63% delivered/);
    expect(boards).toMatch(/Fixture Executive Board .*? 63%/);
    expect(await words("@/app/org/[slug]/board-governance/[id]/page", { id: IDS.board }, Y)).toMatch(/\$5,000 of \$8,000 63%/);
    expect(await words("@/app/org/[slug]/board-governance/members/page", {}, Y)).toMatch(/\$5,000\.00 delivered of \$8,000\.00 committed\. \$3,000\.00 to go\./);
  });

  it("a year with no pledge says so on all of them, whatever the seats carry", async () => {
    const y = { year: "2024" };
    expect(await words("@/app/org/[slug]/board-governance/page", {}, y)).toMatch(/No Pledges This Year/);
    expect(await words("@/app/org/[slug]/board-governance/[id]/page", { id: IDS.board }, y)).toMatch(/No Pledges/);
    expect(await words("@/app/org/[slug]/board-governance/members/page", {}, y)).toMatch(/No pledges this year/);
  });

  it("the member's Giving prints the same board", async () => {
    setPledge();
    vi.useFakeTimers({ now: new Date("2026-12-22T17:00:00Z"), toFake: ["Date"] });
    try {
      currentUser = MEMBER_ID;
      const giving = await words("@/app/org/[slug]/member/giving/page");
      expect(giving).toMatch(/Fixture Executive Board 63%/);
      expect(giving).toMatch(/\$8,000 committed · \$5,000 in/);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("LAW: a section headed by a year holds that year's money", () => {
  it("Fundraising's Promised is the year's own pledges, and All Years holds them all", async () => {
    const y2026 = await words("@/app/org/[slug]/fundraising/page", {}, { year: "2026" });
    expect(y2026).toMatch(/\$10,000\.00 Promised/);
    const y2025 = await words("@/app/org/[slug]/fundraising/page", {}, { year: "2025" });
    expect(y2025).not.toMatch(/\$10,000\.00 Promised(?!,)/);
    expect(y2025).toMatch(/Promised, Not Received/);
  });

  it("a campaign's split by year is cash, so it adds up to what the campaign raised", () => {
    const g = (id: string, cents: number, on: string, method: string): Gift => ({ id, amountCents: cents, receivedOn: on, category: "individual", method, donorId: null, campaignId: "c", pledgeId: null }) as Gift;
    expect(campaignYears("c", [g("1", 100, "2025-01-01", "check"), g("2", 900, "2025-02-01", "in_kind"), g("3", 200, "2026-01-01", "cash")])).toEqual([
      { year: 2025, cents: 100, count: 1 },
      { year: 2026, cents: 200, count: 1 },
    ]);
  });

  it("nothing reads 100% with money still to go", () => {
    expect(percentOf(996_000, 1_000_000)).toBe(99);
    expect(percentOf(1_000_000, 1_000_000)).toBe(100);
    expect(percentOf(1_240_000, 1_000_000)).toBe(124);
    expect(percentOf(5, 0)).toBeNull();
  });
});

describe("LAW: a count is of the list it opens", () => {
  it("the family's See All counts matches, not schools scored", async () => {
    currentUser = FAMILY_ID;
    const id = data.athlete_guardians!.find((g) => g.user_id === FAMILY_ID && data.athletes!.some((a) => a.id === g.athlete_id && a.status === "Active"))!.athlete_id as string;
    const base = data.athlete_school_fits![0]!;
    const schools = data.schools!.slice(0, 3);
    for (const s of schools) s.sports_sponsored = [];
    data.athlete_school_fits = schools.map((s, i) => ({ ...base, id: `f${i}`, athlete_id: id, school_id: s.id, score: i === 0 ? 80 : 10, tag: i === 0 ? "Safety" : "Not a Match", partial: false }));
    expect(data.athlete_school_fits!.filter((f) => isMatchTag(f.tag as never))).toHaveLength(1);
    expect(await words("@/app/org/[slug]/family/[id]/page", { id })).toMatch(/See All 1 Matches/);
  });

  it("the family's Colleges badge and its row say one number", async () => {
    currentUser = FAMILY_ID;
    const id = data.athlete_guardians!.find((g) => g.user_id === FAMILY_ID && data.athletes!.some((a) => a.id === g.athlete_id && a.status === "Active"))!.athlete_id as string;
    const t = data.recruiting_targets!.find((x) => x.athlete_id === id)!;
    data.recruiting_targets = [{ ...t, id: "o1", status: "In Contact" }, { ...t, id: "o2", school_id: IDS.schoolD3, status: "Not Interested" }];
    expect(await words("@/app/org/[slug]/family/[id]/page", { id })).toMatch(/Colleges 1 .*?1 school on the list/);
  });

  it("You Are Recruiting Here holds only schools an athlete is still being recruited by", async () => {
    const t = data.recruiting_targets!.find((x) => x.athlete_id === IDS.athleteCommitted && x.status === "Committed")!;
    data.recruiting_targets = [t];
    expect(await words("@/app/org/[slug]/schools/page")).not.toMatch(/You Are Recruiting Here/);
    data.recruiting_targets = [{ ...t, id: "open", athlete_id: IDS.athlete, status: "In Contact" }];
    expect(await words("@/app/org/[slug]/schools/page")).toMatch(/You Are Recruiting Here 1/);
  });

  it("Advisors counts a check-in due only where there is an advisor to make it", async () => {
    for (const a of data.athletes!) a.advisor_id = null;
    data.athlete_checkins = [];
    const page = await words("@/app/org/[slug]/advisors/page");
    expect(page).toMatch(/0 Due/);
    expect(page).toMatch(/\d+ No Advisor/);
  });
});
