// Athletic fit dimension. Replaces Bridge's calcAthleticFitTag +
// _calcAthleticFitNonBaseball (bffsa-site/index.html ~line 11325 and
// ~11448), which were two separate functions with two separate scoring
// styles (tier-lookup for baseball/softball, tier-multiplier for
// everything else) glued together with an if-sport-is-baseball branch.
// Here both paths run through the same evaluateChecks() so a "veto" and
// a "score" mean the same thing regardless of sport.

import type { Athlete, DimensionResult, School } from "./types";
import { BASEBALL_SOFTBALL_POSITIONS, tierFor } from "./benchmarks";
import { clampScore } from "./bands";
import { GRADE_KEYS, GRADE_WEIGHT, GRADE_WEIGHT_DEFAULT, NEAR_FACTOR, POP_TIME_FLOOR_GRACE, STRIKE_PCT_TARGET, gradeToScore, normalizeSport } from "./contract";
import { combinedConfidence } from "./metrics";


// Abbreviations as whole words, and the words themselves: a bare P at the
// end of a word made a "Shortstop" a pitcher (2026-12-22).
export function baseballPositionGroup(position: string | undefined): string | null {
  const pos = (position || "").toUpperCase();
  if (/\bLHP\b|\bLEFT[- ]?HANDED PITCHER/.test(pos)) return "lhp";
  if (/\b(RHP|SP|RP|P)\b|PITCHER/.test(pos)) return "rhp";
  if (/\b(SS|2B|CF|MIF)\b|SHORT ?STOP|SECOND BASE|CENTER ?FIELD|MIDDLE INFIELD/.test(pos)) return "middle_inf";
  if (/\b(1B|3B|LF|RF|DH|OF)\b|FIRST BASE|THIRD BASE|OUTFIELD|LEFT ?FIELD|RIGHT ?FIELD|DESIGNATED HITTER/.test(pos)) return "corner";
  if (/\bC\b|CATCH/.test(pos)) return "catcher";
  return null;
}

// Does a school play this sport. A school that lists none is unknown, not
// a no. The engine and every screen that filters by sport ask here: the
// screens compared the words exactly, so "Men's Baseball" was scored and
// then hidden.
export function sponsorsSport(sponsored: readonly string[] | null | undefined, sport: string | null | undefined): boolean {
  const want = normalizeSport(sport ?? undefined);
  if (!want || !sponsored || sponsored.length === 0) return true;
  return sponsored.some((s) => normalizeSport(s) === want);
}

interface CheckResult {
  score: number; // 0 (conflict), 1 (near), or 2 (meets/exceeds)
  label: string;
  conflict: boolean;
}

function runCheck(actual: number | undefined, threshold: number, lowerIsBetter: boolean, label: string, unit: string, nearFactor = NEAR_FACTOR): CheckResult | null {
  if (actual === undefined || actual === null || Number.isNaN(actual)) return null;
  const pass = lowerIsBetter ? actual <= threshold : actual >= threshold;
  const near = lowerIsBetter ? actual <= threshold * (2 - nearFactor) : actual >= threshold * nearFactor;
  if (pass) return { score: 2, label: `${label} ${actual}${unit} meets target (${threshold.toFixed(1)}${unit})`, conflict: false };
  if (near) return { score: 1, label: `${label} ${actual}${unit} near target (${threshold.toFixed(1)}${unit})`, conflict: false };
  return { score: 0, label: `${label} ${actual}${unit} below target (${threshold.toFixed(1)}${unit})`, conflict: true };
}

// Non-baseball benchmarks, ported from _calcAthleticFitNonBaseball. Tier
// multiplier scales a base (mid_d1-equivalent) threshold per division tier,
// same as the original: elite_d1 stricter, juco more permissive.
const TIER_MULTIPLIER: Record<string, number> = { elite_d1: 1.1, mid_d1: 1.0, d2_naia: 0.92, juco: 0.85 };

type SportCheckSpec = { key: string; threshold: number; lowerIsBetter: boolean; label: string; unit: string };

export function positionGroupFor(sport: string, position: string | undefined): string {
  const pos = (position || "").toUpperCase();
  if (sport === "basketball") {
    if (/PG|POINT/.test(pos)) return "bb_pg";
    if (/SG|SHOOT/.test(pos)) return "bb_sg";
    if (/SF/.test(pos)) return "bb_sf";
    if (/PF/.test(pos)) return "bb_pf";
    if (/^C\b|CENTER/.test(pos)) return "bb_c";
    if (/G\b|GUARD/.test(pos)) return "bb_g";
    return "bb_g";
  }
  if (sport === "soccer") {
    if (/GK|GOALIE|KEEPER/.test(pos)) return "sc_gk";
    if (/CB|DEF|FULLBACK|FB|LB|RB|D\b/.test(pos)) return "sc_def";
    if (/ST|FW|WING|FORWARD|F\b|W\b/.test(pos)) return "sc_fw";
    return "sc_mid";
  }
  if (sport === "football") {
    if (/QB/.test(pos)) return "fb_qb";
    if (/RB|HB/.test(pos)) return "fb_rb";
    if (/WR|TE/.test(pos)) return "fb_wr";
    if (/OL|OT|OG|OC/.test(pos)) return "fb_ol";
    if (/DL|DE|DT|NT/.test(pos)) return "fb_dl";
    if (/LB/.test(pos)) return "fb_lb";
    if (/CB|DB|S\b|FS|SS/.test(pos)) return "fb_db";
    return "fb_skill";
  }
  return "";
}

function nonBaseballSpecs(sport: string, posGroup: string, m: Record<string, number>): SportCheckSpec[] {
  const specs: SportCheckSpec[] = [];
  if (sport === "basketball") {
    const heightTargets: Record<string, number> = { bb_pg: 72, bb_sg: 74, bb_sf: 78, bb_pf: 80, bb_c: 81, bb_g: 73 };
    if (heightTargets[posGroup] && (m.heightIn ?? m.height) !== undefined) specs.push({ key: "heightIn", threshold: heightTargets[posGroup], lowerIsBetter: false, label: "Height", unit: '"' });
    specs.push({ key: "ppg", threshold: posGroup === "bb_pg" || posGroup === "bb_sg" || posGroup === "bb_g" ? 18 : 12, lowerIsBetter: false, label: "PPG", unit: "" });
    specs.push({ key: "rpg", threshold: posGroup === "bb_c" || posGroup === "bb_pf" ? 8 : 4, lowerIsBetter: false, label: "RPG", unit: "" });
    specs.push({ key: "apg", threshold: posGroup === "bb_pg" ? 5 : 2, lowerIsBetter: false, label: "APG", unit: "" });
    if (m.threePtPct !== undefined) specs.push({ key: "threePtPct", threshold: 33, lowerIsBetter: false, label: "3PT%", unit: "%" });
  } else if (sport === "soccer") {
    if (posGroup === "sc_gk") {
      specs.push({ key: "cleanSheets", threshold: 4, lowerIsBetter: false, label: "Clean sheets", unit: "" });
      specs.push({ key: "savePct", threshold: 70, lowerIsBetter: false, label: "Save %", unit: "%" });
    } else if (posGroup === "sc_fw") {
      specs.push({ key: "goals", threshold: 10, lowerIsBetter: false, label: "Goals", unit: "" });
    } else if (posGroup === "sc_mid") {
      specs.push({ key: "assists", threshold: 5, lowerIsBetter: false, label: "Assists", unit: "" });
      specs.push({ key: "goals", threshold: 5, lowerIsBetter: false, label: "Goals", unit: "" });
    } else if (posGroup === "sc_def") {
      specs.push({ key: "cleanSheets", threshold: 4, lowerIsBetter: false, label: "Clean sheets", unit: "" });
    }
  } else if (sport === "football") {
    const fortyTargets: Record<string, number> = { fb_qb: 4.8, fb_rb: 4.55, fb_wr: 4.55, fb_ol: 5.3, fb_dl: 5.0, fb_lb: 4.7, fb_db: 4.55, fb_skill: 4.7 };
    const benchTargets: Record<string, number> = { fb_ol: 300, fb_dl: 300, fb_lb: 250, fb_rb: 225, fb_wr: 185, fb_qb: 185, fb_db: 200, fb_skill: 200 };
    specs.push({ key: "fortyTime", threshold: fortyTargets[posGroup] ?? 4.7, lowerIsBetter: true, label: "40 time", unit: "s" });
    if (m.bench !== undefined) specs.push({ key: "bench", threshold: benchTargets[posGroup] ?? 225, lowerIsBetter: false, label: "Bench", unit: "lb" });
  } else if (sport === "volleyball") {
    if ((m.heightIn ?? m.height) !== undefined) specs.push({ key: "heightIn", threshold: 73, lowerIsBetter: false, label: "Height", unit: '"' });
    specs.push({ key: "verticalJump", threshold: 26, lowerIsBetter: false, label: "Vertical", unit: '"' });
  } else if (sport === "lacrosse") {
    specs.push({ key: "goals", threshold: 15, lowerIsBetter: false, label: "Goals", unit: "" });
    specs.push({ key: "assists", threshold: 10, lowerIsBetter: false, label: "Assists", unit: "" });
  }
  return specs;
}

// The staff grades blended in with a weight per position group. With no
// grades on file the athletic score is metrics alone.
function gradeBlend(athlete: Athlete, posGroup: string | null): { score: number; weight: number; note: string } | null {
  const g = athlete.grades || {};
  const present = GRADE_KEYS.filter((k) => typeof g[k] === "number" && Number.isFinite(g[k]));
  if (present.length === 0) return null;
  const avg = present.reduce((sum, k) => sum + gradeToScore(g[k]), 0) / present.length;
  const weight = (posGroup ? GRADE_WEIGHT[posGroup] : undefined) ?? GRADE_WEIGHT_DEFAULT;
  const avgGrade = present.reduce((sum, k) => sum + g[k], 0) / present.length;
  return { score: avg, weight, note: `Staff grades average ${Math.round(avgGrade)} on the 20 to 80 scale (${Math.round(weight * 100)}% of the athletic score)` };
}

// The primary number under its floor is a hard conflict; everything else
// below target lowers the score and stays a warning.
function primaryFloor(posGroup: string, m: Record<string, number>, tierBm: { fbMin?: number; sixtyMax?: number; popTime?: number }): string | null {
  if (posGroup === "rhp" || posGroup === "lhp") {
    if (m.fbVelo !== undefined && tierBm.fbMin !== undefined && m.fbVelo < tierBm.fbMin) return `FB velo ${m.fbVelo} mph is under the ${tierBm.fbMin} mph floor for this level`;
    return null;
  }
  if (posGroup === "catcher") {
    if (m.popTime !== undefined && tierBm.popTime !== undefined && m.popTime > tierBm.popTime + POP_TIME_FLOOR_GRACE) return `Pop time ${m.popTime}s is over the ${(tierBm.popTime + POP_TIME_FLOOR_GRACE).toFixed(2)}s floor for this level`;
    return null;
  }
  if (m.sixty !== undefined && tierBm.sixtyMax !== undefined && m.sixty > tierBm.sixtyMax) return `60 time ${m.sixty}s is over the ${tierBm.sixtyMax.toFixed(1)}s floor for this level`;
  return null;
}

export function scoreAthletic(athlete: Athlete, school: School): DimensionResult {
  const sport = normalizeSport(athlete.sport);

  if (!sponsorsSport(school.sportsSponsored, athlete.sport)) {
    return { score: 0, confidence: "high", veto: true, reasons: [], warnings: [`School does not sponsor ${athlete.sport || "this sport"}`] };
  }

  const tier = tierFor(school);
  const m = athlete.measurables || {};
  const reasons: string[] = [];
  const warnings: string[] = [];
  let checks = 0;
  let rawScore = 0;
  let hasConflict = false;
  const used: string[] = [];
  // What this position is scored on, for the message when numbers are
  // logged but none of them is one of these.
  let scoredOn: string[] = [];

  const record = (r: CheckResult | null, key?: string) => {
    if (!r) return;
    checks++;
    rawScore += r.score;
    if (key) used.push(key);
    if (r.conflict) {
      hasConflict = true;
      warnings.push(r.label);
    } else if (r.score === 2) {
      reasons.push(r.label);
    } else {
      warnings.push(r.label);
    }
  };

  if (sport === "baseball" || sport === "softball") {
    const posGroup = baseballPositionGroup(athlete.position);
    if (!posGroup) {
      const why = athlete.position?.trim() ? `Position "${athlete.position.trim()}" is not one athletic fit is scored on: use one like SS, OF, RHP or C` : "Position not set: enter position to calculate athletic fit";
      return { score: 50, confidence: "unknown", veto: false, reasons, warnings: [why] };
    }
    const posData = BASEBALL_SOFTBALL_POSITIONS.find((p) => p.id === posGroup);
    const tierBm = posData?.metrics.find((bm) => bm.tier === tier);
    if (!tierBm) {
      return { score: 50, confidence: "unknown", veto: false, reasons, warnings: ["No benchmarks for this position/division"] };
    }
    scoredOn = posGroup === "rhp" || posGroup === "lhp" ? ["FB velo", "Strike %"] : posGroup === "catcher" ? ["60 time", "Exit velo", "Arm strength", "Pop time"] : ["60 time", "Exit velo", "Arm strength"];
    const floor = primaryFloor(posGroup, m, tierBm);
    if (floor) {
      return { score: 15, confidence: combinedConfidence(posGroup === "rhp" || posGroup === "lhp" ? ["fbVelo"] : posGroup === "catcher" ? ["popTime"] : ["sixty"], athlete.measurableConfidence ?? {}), veto: true, reasons, warnings: [floor] };
    }
    if (posGroup === "rhp" || posGroup === "lhp") {
      record(runCheck(m.fbVelo, tierBm.fbIdeal ?? 0, false, "FB velo", " mph", (tierBm.fbMin ?? 0) / (tierBm.fbIdeal || 1)), "fbVelo");
      record(runCheck(m.strikePct, STRIKE_PCT_TARGET, false, "Strike %", "%"), "strikePct");
    } else {
      // Near is within 8% of the target (docs/MATCHING_CONTRACT.md section
      // 3), the default. These three carried a narrower one of their own.
      record(runCheck(m.sixty, tierBm.sixtyMax ?? 0, true, "60 time", "s"), "sixty");
      if (tierBm.exitVelo) record(runCheck(m.exitVelo, tierBm.exitVelo, false, "Exit velo", " mph"), "exitVelo");
      // Bridge's original fell back to exitVelo when infieldVelo was
      // missing (armV = m.infieldVelo||m.exitVelo) - that reused one
      // measurable as a stand-in for an unrelated one. armVelo is the
      // logged metric; infieldVelo is read for rows written before the log.
      const armThresh = posGroup === "middle_inf" || posGroup === "corner" ? tierBm.armInf : tierBm.armOf ?? tierBm.armInf;
      if (armThresh) record(runCheck(m.armVelo ?? m.infieldVelo, armThresh, false, "Arm strength", " mph"), "armVelo");
      if (posGroup === "catcher" && tierBm.popTime) record(runCheck(m.popTime, tierBm.popTime, true, "Pop time", "s"), "popTime");
    }
  } else {
    const posGroup = positionGroupFor(sport, athlete.position);
    const mult = TIER_MULTIPLIER[tier] ?? 1.0;
    const specs = nonBaseballSpecs(sport, posGroup, m);
    if (specs.length === 0) {
      return { score: 50, confidence: "unknown", veto: false, reasons, warnings: [`Athletic benchmarks for ${sport || "this sport"} are not yet modeled: academic and financial fit still apply`] };
    }
    scoredOn = specs.map((spec) => spec.label);
    for (const spec of specs) {
      const actual = m[spec.key];
      record(runCheck(actual, spec.threshold * mult, spec.lowerIsBetter, spec.label, spec.unit), spec.key);
    }
  }

  const posGroupForGrades = sport === "baseball" || sport === "softball" ? baseballPositionGroup(athlete.position) : positionGroupFor(sport, athlete.position);
  const grades = gradeBlend(athlete, posGroupForGrades);

  if (checks === 0) {
    // Numbers can be logged and still not count: a pitcher's FB velo on
    // a position player, say. Say that, and what this position is scored
    // on, instead of claiming nothing is on file.
    const logged = Object.values(m).some((v) => Number.isFinite(v));
    const why = logged
      ? `The logged numbers are not ones this position is scored on${scoredOn.length ? ` (${scoredOn.join(", ")})` : ""}`
      : "No measurables on file";
    if (grades) {
      reasons.push(grades.note);
      return { score: clampScore(grades.score), confidence: "low", veto: false, reasons, warnings: [`${why}: the athletic score is the staff grades alone`] };
    }
    return { score: 50, confidence: "unknown", veto: false, reasons, warnings: [why] };
  }

  const metricScore = (rawScore / (checks * 2)) * 100;
  let score = metricScore;
  if (grades) {
    score = metricScore * (1 - grades.weight) + grades.score * grades.weight;
    reasons.push(grades.note);
  }
  // Below-target numbers lower the score and stay warnings; only the
  // primary floor above is a conflict (docs/MATCHING_CONTRACT.md).
  void hasConflict;
  const sourceConfidence = combinedConfidence(used, athlete.measurableConfidence ?? {});
  return {
    score: clampScore(score),
    confidence: sourceConfidence === "unknown" ? (checks >= 2 ? "high" : "medium") : sourceConfidence,
    veto: false,
    reasons,
    warnings,
  };
}

// The position group a screen orders metrics by: the baseball groups for
// baseball and softball, the sport's own groups otherwise. Null when
// baseball has no readable position, so the log form falls back to
// every metric under More.
export function positionGroupOf(sport: string, position: string | undefined): string | null {
  const s = normalizeSport(sport);
  if (s === "baseball" || s === "softball") return baseballPositionGroup(position);
  if (!s) return null;
  return positionGroupFor(s, position);
}
