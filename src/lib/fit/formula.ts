// The overall score, written out so a person can check it by hand.
// Dave's ruling, 2026-11-22 (B0 pick 1): the overall follows the active
// preset mix, with the formula shown. B1 (2026-11-28) builds it: every
// match shows its part scores, the weights that produced the overall,
// and the preset they came from, in plain words.
//
// The arithmetic is the combiner's own (src/lib/fit/score.ts): a part
// with no real inputs is left out and the rest are divided by the share
// of weight that is left, so a placeholder never drags a school to the
// middle. This file only states that arithmetic; it never scores.

import { blendWeights, GOAL_LABEL, POSITIONAL_NEED_BOOST, PRESETS, type AthleteGoal, type ScoringPreset } from "./contract";
import { clampScore } from "./bands";

export type PartKey = "academic" | "athletic" | "financial" | "eligibility";

export const PART_LABEL: Record<PartKey, string> = {
  academic: "Academic",
  athletic: "Athletic",
  financial: "Financial",
  eligibility: "Eligibility",
};

// The words shown in place of a number for a part with no real inputs.
export const NOT_ENOUGH_DATA = "Not enough data";

interface PartIn {
  score?: number;
  confidence?: string;
  veto?: boolean;
}

export interface FormulaPart {
  key: PartKey;
  label: string;
  // Null when the part has no real inputs: shown as "Not enough data".
  score: number | null;
  // The preset share for this part, as a whole percent.
  weightPct: number;
  counted: boolean;
  veto: boolean;
}

export interface Formula {
  parts: FormulaPart[];
  overall: number;
  presetLabel: string;
  goalLabel: string | null;
  // The share of weight the counted parts carry, as a whole percent.
  countedPct: number;
  needBoost: number;
  veto: FormulaPart | null;
  // True when no part has data: there is no overall to show.
  empty: boolean;
  // The formula in one plain sentence.
  sentence: string;
  // Which parts were left out, in plain words, or null.
  leftOut: string | null;
}

const pct = (w: number) => Math.round(w * 1000) / 10;
const fmtPct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}%`;

export function partIsCounted(d: PartIn | undefined): boolean {
  return !!d && typeof d.score === "number" && d.confidence !== "unknown";
}

// dims: the stored dimensions object of a fit row (or a FitResult).
// needBoosted: the row's reasons say a positional need applied.
export function explainOverall(
  dims: Partial<Record<PartKey, PartIn | undefined>>,
  opts: { preset: ScoringPreset; goal?: AthleteGoal | null; isTransfer?: boolean; needBoosted?: boolean },
): Formula {
  const goal = (opts.goal ?? "balanced") as AthleteGoal;
  const isTransfer = !!opts.isTransfer && !!dims.eligibility;
  const w = blendWeights(opts.preset, goal, isTransfer);
  const keys: PartKey[] = isTransfer ? ["academic", "athletic", "financial", "eligibility"] : ["academic", "athletic", "financial"];
  const parts: FormulaPart[] = keys.map((key) => {
    const d = dims[key];
    const counted = partIsCounted(d);
    return {
      key,
      label: PART_LABEL[key],
      score: counted ? (d!.score as number) : null,
      weightPct: pct(w[key]),
      counted,
      veto: !!d?.veto,
    };
  });
  const presetLabel = PRESETS[opts.preset]?.label ?? PRESETS.money_first.label;
  const goalLabel = goal !== "balanced" ? GOAL_LABEL[goal] : null;
  const mix = `${presetLabel} preset${goalLabel ? `, shifted for the athlete's ${goalLabel} goal` : ""}`;
  const counted = parts.filter((p) => p.counted);
  const countedW = counted.reduce((s, p) => s + w[p.key], 0);
  const countedPct = pct(countedW);
  const missing = parts.filter((p) => !p.counted);
  const leftOut = missing.length > 0 ? `${missing.map((p) => p.label).join(" and ")} ${missing.length === 1 ? "has" : "have"} not enough data and ${missing.length === 1 ? "is" : "are"} left out` : null;

  const vetoPart = parts.find((p) => p.veto) ?? null;
  if (vetoPart) {
    const vetoScore = Math.min(...parts.filter((p) => p.veto).map((p) => (dims[p.key]?.score as number) ?? 0));
    return {
      parts,
      overall: clampScore(vetoScore),
      presetLabel,
      goalLabel,
      countedPct,
      needBoost: 0,
      veto: vetoPart,
      empty: false,
      sentence: `Overall ${clampScore(vetoScore)}: ${vetoPart.label} is a hard conflict, which overrides the blend`,
      leftOut,
    };
  }

  if (counted.length === 0) {
    return { parts, overall: 0, presetLabel, goalLabel, countedPct: 0, needBoost: 0, veto: null, empty: true, sentence: `No overall: no part has enough data (${mix})`, leftOut };
  }

  // The combiner's own arithmetic: whole tenths of a percent.
  const permille = (x: number) => Math.round(x * 1000);
  const blended = counted.reduce((s, p) => s + (p.score as number) * permille(w[p.key]), 0) / counted.reduce((s, p) => s + permille(w[p.key]), 0);
  const needBoost = opts.needBoosted ? POSITIONAL_NEED_BOOST : 0;
  const overall = clampScore(Math.min(100, blended + needBoost));
  const terms = counted.map((p) => `${p.label} ${p.score} × ${fmtPct(p.weightPct)}`).join(" + ");
  const whole = Math.abs(countedW - 1) < 1e-9;
  const body = whole ? terms : `(${terms}) ÷ ${fmtPct(countedPct)}`;
  const boost = needBoost ? ` + ${needBoost} for a position this program needs` : "";
  return {
    parts,
    overall,
    presetLabel,
    goalLabel,
    countedPct,
    needBoost,
    veto: null,
    empty: false,
    sentence: `Overall ${overall} = ${body}${boost} (${mix})`,
    leftOut,
  };
}

// The reasons a combiner writes when a positional need applied.
export function reasonsShowNeedBoost(reasons: string[] | null | undefined): boolean {
  return (reasons ?? []).some((r) => /^This program needs a /.test(r));
}
