// B1, 2026-11-28: matching can be trusted. Dave's rulings (B0 picks 1 to
// 4, Nov 22, 2026): the overall follows the active preset with the
// formula shown; Safety 75 to 100, Target 55 to 74, Reach 40 to 54, under
// 40 not a match, the cutoffs in one place; national matching with a
// per-athlete region; one standard 4.0 grading scale for every school.
//
// Verified these laws bite: set BAND_SAFETY_MIN to 80 and watched "the
// cutoffs are Dave's numbers" fail; made explainOverall skip the divide
// by the counted weight and watched the hand-math law fail on partial
// rows; put the flat 50 back in score.ts and watched "no part, no
// overall" fail; reverted each.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { scoreFit } from "@/lib/fit/score";
import { explainOverall, partIsCounted } from "@/lib/fit/formula";
import { scoreToTag, isMatchTag, bandForStored } from "@/lib/fit/bands";
import { BANDS, BAND_REACH_MIN, BAND_SAFETY_MIN, BAND_TARGET_MIN, PRESETS, type AthleteGoal, type ScoringPreset } from "@/lib/fit/contract";
import { inMatchRegion, parseMatchRegion, schoolState, statesInMatchRegion } from "@/lib/fit/regions";
import { standardScaleProblem, STANDARD_SCALE_NAME } from "@/lib/fit/ncaa/gradingScale";
import type { Athlete, School } from "@/lib/fit/types";

const src = (p: string) => readFileSync(p, "utf8");

function athlete(over: Partial<Athlete> = {}): Athlete {
  return { id: "a", orgId: "o", recruitType: "hs", name: "Law Athlete", sport: "baseball", detail: { kind: "hs", gradYear: 2027 }, ...over };
}
function school(over: Partial<School> = {}): School {
  return { id: "s", name: "Law University", division: "D2", sportsSponsored: ["baseball"], ...over };
}

describe("LAW: the bands are Dave's numbers, in one place (B1)", () => {
  it("the cutoffs are Dave's numbers", () => {
    expect([BAND_SAFETY_MIN, BAND_TARGET_MIN, BAND_REACH_MIN]).toEqual([75, 55, 40]);
    expect(BANDS).toEqual({ safety: 75, target: 55, reach: 40 });
  });
  it("each score lands in the band the table says", () => {
    for (let s = 0; s <= 100; s++) {
      const want = s >= 75 ? "Safety" : s >= 55 ? "Target" : s >= 40 ? "Reach" : "Not a Match";
      expect(scoreToTag(s)).toBe(want);
    }
  });
  it("under 40 and a veto are not matches; Reach and up are", () => {
    expect(isMatchTag("Safety")).toBe(true);
    expect(isMatchTag("Target")).toBe(true);
    expect(isMatchTag("Reach")).toBe(true);
    expect(isMatchTag("Not a Match")).toBe(false);
    expect(isMatchTag("Conflict")).toBe(false);
    expect(isMatchTag("Unknown")).toBe(false);
    expect(bandForStored(90, true)).toBe("Conflict");
  });
  it("no screen or module writes a cutoff of its own", () => {
    for (const f of ["src/lib/fit/bands.ts", "src/app/org/[slug]/page.tsx", "src/app/org/[slug]/roster/[id]/matches/page.tsx"]) {
      expect(src(f)).not.toMatch(/>= ?(75|55|40)\b/);
    }
  });
});

describe("LAW: the overall is the formula the screen shows (B1)", () => {
  const presets = Object.keys(PRESETS) as ScoringPreset[];
  const goals: AthleteGoal[] = ["education", "balanced", "development"];
  const cases: { a: Athlete; s: School }[] = [];
  const gpas = [undefined, 2.4, 3.1, 3.6, 3.95];
  const costs = [undefined, 18000, 42000, 70000];
  const sixty = [undefined, 6.6, 7.1, 7.6];
  for (const gpa of gpas)
    for (const cost of costs)
      for (const t of sixty)
        cases.push({
          a: athlete({ gpa, position: t ? "SS" : undefined, measurables: t ? { sixty: t } : {}, familyBudgetCents: 3000000 }),
          s: school({ academics: { gpaMin: 2.8, gpaAvg: 3.3 }, financials: cost ? { outstateTotal: cost, avgMeritAid: 9000 } : {} }),
        });

  it("hand math from the shown part scores and weights equals the overall, for every preset and goal", () => {
    let checked = 0;
    for (const preset of presets)
      for (const goal of goals)
        for (const { a, s } of cases) {
          const fit = scoreFit({ ...a, goal }, s, { preset });
          const f = explainOverall({ academic: fit.academic, athletic: fit.athletic, financial: fit.financial }, { preset, goal });
          if (fit.tag === "Conflict" || f.empty) continue;
          // The hand math, from what the screen prints: each counted part
          // times its shown percent, divided by the counted percent.
          const counted = f.parts.filter((p) => p.counted);
          const hand = counted.reduce((t, p) => t + (p.score as number) * p.weightPct, 0) / counted.reduce((t, p) => t + p.weightPct, 0);
          expect(Math.round(hand)).toBe(fit.score);
          expect(f.overall).toBe(fit.score);
          expect(f.sentence).toContain(`Overall ${fit.score} = `);
          checked++;
        }
    expect(checked).toBeGreaterThan(200);
  });

  it("switching the preset moves the overall by exactly what the formula predicts", () => {
    const a = athlete({ gpa: 3.6, position: "SS", measurables: { sixty: 6.9 }, familyBudgetCents: 2500000 });
    const s = school({ academics: { gpaMin: 2.8, gpaAvg: 3.3 }, financials: { outstateTotal: 42000, avgMeritAid: 9000 } });
    const money = scoreFit(a, s, { preset: "money_first" });
    const acad = scoreFit(a, s, { preset: "academics_first" });
    const predict = (p: ScoringPreset) => {
      const w = PRESETS[p].weights;
      return Math.round(money.academic.score * w.academic + money.athletic.score * w.athletic + money.financial.score * w.financial);
    };
    expect(money.score).toBe(predict("money_first"));
    expect(acad.score).toBe(predict("academics_first"));
  });

  it("the Money First sentence reads the way the order wrote it", () => {
    const f = explainOverall(
      { academic: { score: 89, confidence: "high" }, athletic: { score: 50, confidence: "medium" }, financial: { score: 50, confidence: "medium" } },
      { preset: "money_first" },
    );
    // The order wrote "about 63"; the exact figure is 61.7, which is 62.
    expect(f.sentence).toBe("Overall 62 = Academic 89 × 30% + Athletic 50 × 30% + Financial 50 × 40% (Money First preset)");
  });
});

describe("LAW: no silent flat 50 anywhere in matching (B1)", () => {
  it("a part with no real inputs is not counted and says not enough data", () => {
    const fit = scoreFit(athlete({ gpa: 3.5 }), school({ academics: { gpaMin: 3.0 } }));
    expect(fit.athletic.confidence).toBe("unknown");
    expect(partIsCounted(fit.athletic)).toBe(false);
    const f = explainOverall({ academic: fit.academic, athletic: fit.athletic, financial: fit.financial }, { preset: "money_first" });
    expect(f.parts.find((p) => p.key === "athletic")!.score).toBeNull();
    expect(f.leftOut).toMatch(/Athletic .* not enough data/);
  });
  it("no part, no overall: the school is not scored, not given 50", () => {
    const fit = scoreFit(athlete(), school());
    expect(fit.counted).toEqual([]);
    expect(fit.score).not.toBe(50);
    expect(fit.tag).toBe("Unknown");
    expect(isMatchTag(fit.tag)).toBe(false);
  });
  it("every How the Score Is Built screen prints Not enough data instead of a placeholder", () => {
    for (const f of ["src/app/org/[slug]/board/[id]/page.tsx", "src/app/org/[slug]/family/[id]/matches/[schoolId]/page.tsx", "src/app/org/[slug]/family/colleges/[id]/page.tsx"]) {
      expect(src(f)).toContain("counted ? d.score : NOT_ENOUGH_DATA");
    }
  });
});

describe("LAW: national matching with a per-athlete region (B1)", () => {
  it("reads the state from location when the row has none", () => {
    expect(schoolState(null, "Adrian, MI")).toBe("MI");
    expect(schoolState(null, "GA")).toBe("GA");
    expect(schoolState("CT", "Elsewhere, NY")).toBe("CT");
    expect(schoolState(null, null)).toBeNull();
    expect(schoolState(null, "Somewhere")).toBeNull();
  });
  it("National takes every school, including one whose state cannot be read", () => {
    expect(inMatchRegion("national", null)).toBe(true);
    expect(inMatchRegion("national", "TX")).toBe(true);
  });
  it("a region takes its states and nothing else", () => {
    expect(inMatchRegion("northeast", "NY")).toBe(true);
    expect(inMatchRegion("northeast", "PA")).toBe(false);
    expect(inMatchRegion("mid_atlantic", "PA")).toBe(true);
    expect(inMatchRegion("south", "GA")).toBe(true);
    expect(inMatchRegion("south", "TX")).toBe(true);
    expect(inMatchRegion("midwest", "MI")).toBe(true);
    expect(inMatchRegion("west", "CA")).toBe(true);
    expect(inMatchRegion("west", null)).toBe(false);
    expect(statesInMatchRegion("northeast")).toContain("CT");
  });
  it("an unknown setting is National", () => {
    expect(parseMatchRegion(undefined)).toBe("national");
    expect(parseMatchRegion("mars")).toBe("national");
  });
  it("the scorer skips schools outside the athlete's region and clears rows left outside it", () => {
    const fits = src("src/lib/data/fits.ts");
    expect(fits).toContain("if (!inMatchRegion(region, school.state)) continue;");
    expect(fits).toContain("clearOutsideRegion(client, orgId, athletes, rows)");
  });
  it("the school adapter reads state from location, and Matches names the region in force", () => {
    expect(src("src/lib/data/fitAdapters.ts")).toContain("schoolState(row.state, row.location)");
    expect(src("src/app/org/[slug]/roster/[id]/matches/page.tsx")).toMatch(/Region: National, every school on file is scored\./);
  });
});

describe("LAW: one standard 4.0 grading scale is on file for every school (B1)", () => {
  it("the standard scale is usable", () => {
    expect(standardScaleProblem()).toBeNull();
    expect(STANDARD_SCALE_NAME).toBe("Standard 4.0 Scale");
  });
  it("Grading Scales lists it, and Matches warns if it ever stops being usable", () => {
    expect(src("src/app/org/[slug]/grading-scales/page.tsx")).toContain("title={STANDARD_SCALE_NAME}");
    expect(src("src/app/org/[slug]/roster/[id]/matches/page.tsx")).toMatch(/No Grading Scale on File/);
  });
});
