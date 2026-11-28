// One score-to-tag mapping, used everywhere a 0-100 dimension or overall
// score needs to become a FitTag. Bridge's calc*FitTag functions each
// invented their own thresholds (0.75/0.4 for athletic, +0.5/+0.2 GPA gaps
// for academic, a 4/2/0 point scale for financial) and then the combiner
// re-derived a *fourth* scale (scoreMap: Conflict 10, Reach 30, Fit 60,
// Safety 85) just for sorting. One band, reused everywhere, is the fix.
import type { FitTag } from "./types";
import { BANDS } from "./contract";

// Under the Reach cutoff is "Not a Match": the school is left out of the
// athlete's matches. "Conflict" is reserved for a veto (a hard conflict
// such as a sport the school does not sponsor), which the combiner sets
// itself; a low score alone is never called a conflict.
export function scoreToTag(score: number): FitTag {
  if (score >= BANDS.safety) return "Safety";
  if (score >= BANDS.target) return "Target";
  if (score >= BANDS.reach) return "Reach";
  return "Not a Match";
}

// The tag a stored row should show. Rows written before the B1 bands
// (2026-11-28) carry the old tag ("Fit", and the old cutoffs); the score
// is unchanged, so the tag is derived again from it on every read. A
// row whose dimensions carry a veto stays a Conflict.
export function bandForStored(score: number, vetoed: boolean): FitTag {
  return vetoed ? "Conflict" : scoreToTag(score);
}

// A match is a school at Reach or better with no veto. Anything else is
// left out of the matches list.
export function isMatchTag(tag: string): boolean {
  return tag === "Safety" || tag === "Target" || tag === "Reach";
}

export function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}
