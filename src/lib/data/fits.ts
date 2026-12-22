// Stored fits. docs/MATCHING_CONTRACT.md: "A match is stored, not
// recomputed on view." Every athlete by school score lives in
// athlete_school_fits with its dimensions, reasons, warnings, a hash of
// the inputs and a timestamp. It is recomputed here, inside the server
// action that changed an input, and screens read the rows.
//
// The engine (src/lib/fit/) is pure and cheap: fifty athletes by three
// hundred schools is fifteen thousand calls that finish in well under a
// second, so a recompute runs inline in the action rather than in a job.

import type { SupabaseClient } from "@supabase/supabase-js";
import { scoreFit } from "@/lib/fit/score";
import { inMatchRegion } from "@/lib/fit/regions";
import { bandForStored } from "@/lib/fit/bands";
import { rankFits } from "@/lib/fit/rank";
import { SCORED_STATUSES, isScoredStatus } from "@/lib/placement";
import type { Athlete, FitResult, KnownAid, School, TransferWindow } from "@/lib/fit/types";
import { DEFAULT_PRESET, type AthleteGoal, type ScoringPreset } from "@/lib/fit/contract";
import { explainOverall, reasonsShowNeedBoost } from "@/lib/fit/formula";
import {
  ATHLETE_FIT_COLUMNS,
  SCHOOL_FIT_COLUMNS,
  athleteRowToFitAthlete,
  noteRowToPositionalNeed,
  schoolRowToFitSchool,
  targetAidToKnownAid,
  transferWindowRowToFit,
  type AthleteRow,
  type MetricRow,
  type OrgSchoolNoteRow,
  type SchoolRow,
  type TransferWindowRow,
} from "@/lib/data/fitAdapters";
import { chunks, readAll } from "@/lib/data/readAll";

// Bumped when the engine's meaning changes so old rows recompute.
// 3: net_cost stored on the row (migration 0042), 2026-09-27.
// 4: B1 bands, region scope, no flat 50 when nothing is scored, school
// state read from location (2026-11-28).
export const FIT_ENGINE_VERSION = 4;

// Any client: the user's (RLS-scoped) for one org, the admin client for
// a shared school across every org.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = SupabaseClient<any, any, any>;

export interface FitRow {
  id?: string;
  org_id: string;
  athlete_id: string;
  school_id: string;
  score: number;
  tag: string;
  partial: boolean;
  dimensions: Record<string, unknown>;
  reasons: string[];
  warnings: string[];
  // Whole dollars a year, or null when the school carries no cost.
  net_cost: number | null;
  inputs_hash: string;
  computed_at: string;
}

// FNV-1a over a stable JSON string. Not security; just "did an input
// change", so a recompute that would write the same row can skip it.
export function inputsHash(value: unknown): string {
  const s = JSON.stringify(value, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `v${FIT_ENGINE_VERSION}-${h.toString(16)}`;
}

export function fitToRow(orgId: string, athlete: Athlete, school: School, fit: FitResult, hash: string, now = new Date()): FitRow {
  return {
    org_id: orgId,
    athlete_id: athlete.id,
    school_id: school.id,
    score: fit.score,
    tag: fit.tag,
    partial: fit.partial,
    dimensions: {
      academic: fit.academic,
      athletic: fit.athletic,
      financial: fit.financial,
      ...(fit.eligibility ? { eligibility: fit.eligibility } : {}),
      counted: fit.counted,
    },
    reasons: fit.reasons,
    warnings: fit.warnings,
    net_cost: typeof fit.netCost === "number" && Number.isFinite(fit.netCost) ? Math.round(fit.netCost) : null,
    inputs_hash: hash,
    computed_at: now.toISOString(),
  };
}

// Rows stored before the subtext sweep (2026-10-17) still carry the old
// wording, and the screens print what is stored. The text is cleaned as it
// is read, so no recompute of every score is needed: the D3 scholarship
// reason and the "No cost or aid data for this D3 school" line are
// dropped, "Scored on X only: no Y data yet" becomes "No Y data", and the
// "enter ... for an accurate ... fit" advice is cut off.
export function tidyFitText(lines: string[] | null | undefined): string[] {
  const out: string[] = [];
  for (const raw of lines ?? []) {
    if (/^D3 school: athletic scholarships are not allowed/i.test(raw)) continue;
    if (/^No cost or aid data for this D3 school$/i.test(raw)) continue;
    // "Scored on only: no ..." is what a fit with nothing scored stored
    // (an empty list between the words); there is nothing to say then.
    const scored = raw.match(/^Scored on\s*(.*?)\s*only: no (.+) data yet$/i);
    if (scored) {
      if (scored[1]) out.push(`No ${scored[2]} data`);
      continue;
    }
    out.push(raw.replace(/^(No GPA on file|No measurables on file): enter .+ for an accurate .+ fit$/i, "$1"));
  }
  return out;
}

export function tidyFitRow<T extends FitRow>(row: T): T {
  const d = (row.dimensions ?? {}) as Record<string, unknown>;
  const dimensions: Record<string, unknown> = { ...d };
  for (const [k, v] of Object.entries(d)) {
    if (v && typeof v === "object" && !Array.isArray(v) && ("reasons" in v || "warnings" in v)) {
      const dim = v as { reasons?: string[]; warnings?: string[] };
      dimensions[k] = { ...dim, reasons: tidyFitText(dim.reasons), warnings: tidyFitText(dim.warnings) };
    }
  }
  // The band is derived from the score on every read, so rows stored
  // under the old cutoffs show the B1 bands without a recompute.
  const vetoed = Object.values(d).some((v) => !!v && typeof v === "object" && !Array.isArray(v) && (v as { veto?: boolean }).veto === true);
  const nothing = row.tag === "Unknown" || ["academic", "athletic", "financial"].every((k) => ((d[k] as { confidence?: string } | undefined)?.confidence ?? "unknown") === "unknown");
  const tag = nothing && !vetoed ? "Unknown" : bandForStored(row.score, vetoed);
  return { ...row, tag, dimensions, reasons: tidyFitText(row.reasons), warnings: tidyFitText(row.warnings) };
}

// A stored row back into the shape the screens already render.
export function rowToFit(row: FitRow): FitResult {
  const d = (row.dimensions ?? {}) as Record<string, FitResult["academic"] | string[] | undefined>;
  const dim = (k: string): FitResult["academic"] => (d[k] as FitResult["academic"]) ?? { score: 50, confidence: "unknown", veto: false, reasons: [], warnings: [] };
  return {
    tag: row.tag as FitResult["tag"],
    score: row.score,
    academic: dim("academic"),
    athletic: dim("athletic"),
    financial: dim("financial"),
    eligibility: d.eligibility ? (d.eligibility as FitResult["academic"]) : undefined,
    reasons: row.reasons ?? [],
    warnings: row.warnings ?? [],
    partial: row.partial,
    counted: (d.counted as string[]) ?? [],
    netCost: typeof row.net_cost === "number" ? row.net_cost : undefined,
  };
}

interface OrgContext {
  orgId: string;
  preset: ScoringPreset;
  windows: TransferWindow[];
  needBySchool: Map<string, ReturnType<typeof noteRowToPositionalNeed>>;
  targetStatusByPair: Map<string, string>;
  // An applied award letter per athlete and school pair.
  aidByPair: Map<string, KnownAid>;
}

async function loadOrgContext(client: Client, orgId: string): Promise<OrgContext> {
  const [{ data: org }, { data: windowRows }, { data: noteRows }, { data: targetRows }] = await Promise.all([
    client.from("orgs").select("scoring_preset").eq("id", orgId).maybeSingle(),
    client.from("transfer_windows").select("sport, division, season_year, window_label, opens_on, closes_on"),
    client.from("org_school_notes").select("school_id, coach_name, coach_email, positions_of_need, notes").eq("org_id", orgId),
    client.from("recruiting_targets").select("athlete_id, school_id, status, aid").eq("org_id", orgId),
  ]);
  const needBySchool = new Map<string, ReturnType<typeof noteRowToPositionalNeed>>();
  for (const n of (noteRows ?? []) as OrgSchoolNoteRow[]) needBySchool.set(n.school_id, noteRowToPositionalNeed(n));
  const targetStatusByPair = new Map<string, string>();
  const aidByPair = new Map<string, KnownAid>();
  for (const t of (targetRows ?? []) as { athlete_id: string; school_id: string; status: string; aid?: unknown }[]) {
    targetStatusByPair.set(`${t.athlete_id}:${t.school_id}`, t.status);
    const aid = targetAidToKnownAid(t.aid);
    if (aid) aidByPair.set(`${t.athlete_id}:${t.school_id}`, aid);
  }
  const preset = ((org as { scoring_preset?: string } | null)?.scoring_preset ?? DEFAULT_PRESET) as ScoringPreset;
  return { orgId, preset, windows: ((windowRows ?? []) as TransferWindowRow[]).map(transferWindowRowToFit), needBySchool, targetStatusByPair, aidByPair };
}

// Only an athlete who is actively recruiting is scored (Active or
// Transferring, src/lib/placement.ts). A placed or inactive athlete is
// left out of every recompute here and has their stored rows deleted by
// clearFitsForAthlete, so no screen needs its own rule to go quiet.
async function loadAthletes(client: Client, orgId: string, athleteId?: string): Promise<Athlete[]> {
  let q = client.from("athletes").select(ATHLETE_FIT_COLUMNS).eq("org_id", orgId).is("deleted_at", null).in("status", [...SCORED_STATUSES]);
  if (athleteId) q = q.eq("id", athleteId);
  const { data: rows } = await q;
  const ids = ((rows ?? []) as AthleteRow[]).map((r) => r.id);
  if (ids.length === 0) return [];
  const { data: metricRows } = await client.from("athlete_metrics").select("id, athlete_id, metric, value, measured_on, source").in("athlete_id", ids);
  const byAthlete = new Map<string, MetricRow[]>();
  for (const m of (metricRows ?? []) as (MetricRow & { athlete_id: string })[]) {
    const list = byAthlete.get(m.athlete_id) ?? [];
    list.push(m);
    byAthlete.set(m.athlete_id, list);
  }
  return ((rows ?? []) as AthleteRow[]).map((r) => athleteRowToFitAthlete(r, byAthlete.get(r.id) ?? []));
}

async function loadSchools(client: Client, schoolId?: string): Promise<School[]> {
  const { data: rows } = await readAll<SchoolRow>((from, to) => {
    const q = client.from("schools").select(SCHOOL_FIT_COLUMNS).order("id").range(from, to);
    return schoolId ? q.eq("id", schoolId) : q;
  });
  return ((rows ?? []) as SchoolRow[]).map(schoolRowToFitSchool);
}

function computeRows(ctx: OrgContext, athletes: Athlete[], schools: School[], now: Date): FitRow[] {
  const out: FitRow[] = [];
  for (const athlete of athletes) {
    const region = athlete.matchRegion ?? "national";
    for (const school of schools) {
      // An athlete with a region set is scored only against schools in
      // it (B1, 2026-11-28). National scores every school.
      if (!inMatchRegion(region, school.state)) continue;
      const positionalNeed = ctx.needBySchool.get(school.id) ?? [];
      const status = ctx.targetStatusByPair.get(`${athlete.id}:${school.id}`);
      const aid = ctx.aidByPair.get(`${athlete.id}:${school.id}`);
      const inputs = { athlete, school, positionalNeed, preset: ctx.preset, windows: ctx.windows, isPlaced: status === "Committed", aid };
      const fit = scoreFit(athlete, school, { preset: ctx.preset, positionalNeed, transferWindows: ctx.windows, isPlaced: status === "Committed", today: now, aid });
      out.push(fitToRow(ctx.orgId, athlete, school, fit, inputsHash(inputs), now));
    }
  }
  return out;
}

async function store(client: Client, rows: FitRow[]): Promise<{ error: string | null }> {
  if (rows.length === 0) return { error: null };
  // Batches, so a big import never sends one giant statement.
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await client.from("athlete_school_fits").upsert(rows.slice(i, i + 500), { onConflict: "athlete_id,school_id" });
    if (error) return { error: error.message };
  }
  return { error: null };
}

// Every stored row for one athlete, gone. The moment recruiting ends
// (a commitment, a close-out, Inactive) the board, the school page, the
// family's colleges and Today's strong matches all read nothing for
// them, with no per-screen logic.
export async function clearFitsForAthlete(client: Client, orgId: string, athleteId: string): Promise<{ error: string | null }> {
  const { error } = await client.from("athlete_school_fits").delete().eq("org_id", orgId).eq("athlete_id", athleteId);
  return { error: error ? error.message : null };
}

// One athlete against every school. After an athlete's profile, goal,
// budget, grades or a metric changes. For an athlete who is no longer
// scored this clears instead, whatever order the caller ran the status
// change and the recompute in.
export async function recomputeFitsForAthlete(client: Client, orgId: string, athleteId: string, now = new Date()): Promise<{ error: string | null; count: number }> {
  const { data: athleteRow } = await client.from("athletes").select("status").eq("id", athleteId).eq("org_id", orgId).maybeSingle();
  const status = (athleteRow as { status?: string } | null)?.status;
  if (typeof status === "string" && !isScoredStatus(status)) {
    const { error } = await clearFitsForAthlete(client, orgId, athleteId);
    return { error, count: 0 };
  }
  const [ctx, athletes, schools] = await Promise.all([loadOrgContext(client, orgId), loadAthletes(client, orgId, athleteId), loadSchools(client)]);
  const rows = computeRows(ctx, athletes, schools, now);
  const cleared = await clearOutsideRegion(client, orgId, athletes, rows);
  if (cleared.error) return { error: cleared.error, count: 0 };
  const { error } = await store(client, rows);
  return { error, count: rows.length };
}

// A region change leaves stored rows for schools now outside it; they
// go, so no screen lists a school the athlete is no longer scored
// against. Only athletes with a region other than National can have any.
async function clearOutsideRegion(client: Client, orgId: string, athletes: Athlete[], rows: FitRow[]): Promise<{ error: string | null }> {
  for (const a of athletes) {
    if ((a.matchRegion ?? "national") === "national") continue;
    // Named by the rows to drop, a few at a time. Listing the ones to keep
    // put every school in the region into one URL, which production
    // refuses, and a refused delete stopped the rescore with it.
    const keep = new Set(rows.filter((r) => r.athlete_id === a.id).map((r) => r.school_id));
    const { data: stored, error: readError } = await readAll<{ school_id: string }>((from, to) =>
      client.from("athlete_school_fits").select("id, school_id").eq("org_id", orgId).eq("athlete_id", a.id).order("id").range(from, to),
    );
    if (readError) return { error: readError.message };
    for (const drop of chunks((stored ?? []).map((r) => r.school_id).filter((s) => !keep.has(s)))) {
      const { error } = await client.from("athlete_school_fits").delete().eq("org_id", orgId).eq("athlete_id", a.id).in("school_id", drop);
      if (error) return { error: error.message };
    }
  }
  return { error: null };
}

// Every athlete in one org against every school. After the org's preset
// changes, on Recalculate All, and after an import for the importing org.
// Also the self-heal: any stored row left on an athlete who is not scored
// any more is deleted first.
export async function recomputeFitsForOrg(client: Client, orgId: string, now = new Date()): Promise<{ error: string | null; count: number }> {
  const { data: statusRows } = await client.from("athletes").select("id, status, deleted_at").eq("org_id", orgId);
  // A removed athlete is never scored either (loadAthletes skips them).
  const stale = ((statusRows ?? []) as { id: string; status: string; deleted_at?: string | null }[]).filter((a) => a.deleted_at || !isScoredStatus(a.status)).map((a) => a.id);
  if (stale.length > 0) {
    const { error } = await client.from("athlete_school_fits").delete().eq("org_id", orgId).in("athlete_id", stale);
    if (error) return { error: error.message, count: 0 };
  }
  const [ctx, athletes, schools] = await Promise.all([loadOrgContext(client, orgId), loadAthletes(client, orgId), loadSchools(client)]);
  const rows = computeRows(ctx, athletes, schools, now);
  const cleared = await clearOutsideRegion(client, orgId, athletes, rows);
  if (cleared.error) return { error: cleared.error, count: 0 };
  const { error } = await store(client, rows);
  return { error, count: rows.length };
}

// Every athlete in one org against one school. After the org's overlay
// on that school changes (needs, notes).
export async function recomputeFitsForOrgSchool(client: Client, orgId: string, schoolId: string, now = new Date()): Promise<{ error: string | null; count: number }> {
  const [ctx, athletes, schools] = await Promise.all([loadOrgContext(client, orgId), loadAthletes(client, orgId), loadSchools(client, schoolId)]);
  const rows = computeRows(ctx, athletes, schools, now);
  const { error } = await store(client, rows);
  return { error, count: rows.length };
}

// Every athlete in every org against the given schools. After a shared
// school's facts change or an import lands. Needs the admin client,
// since one org's owner cannot write another org's rows.
export async function recomputeFitsForSchools(admin: Client, schoolIds: string[], now = new Date()): Promise<{ error: string | null; count: number }> {
  if (schoolIds.length === 0) return { error: null, count: 0 };
  const { data: orgRows } = await admin.from("orgs").select("id");
  let count = 0;
  for (const org of (orgRows ?? []) as { id: string }[]) {
    const [ctx, athletes, schoolsAll] = await Promise.all([loadOrgContext(admin, org.id), loadAthletes(admin, org.id), loadSchools(admin)]);
    const schools = schoolsAll.filter((s) => schoolIds.includes(s.id));
    const rows = computeRows(ctx, athletes, schools, now);
    const { error } = await store(admin, rows);
    if (error) return { error, count };
    count += rows.length;
  }
  return { error: null, count };
}

// Every athlete in every org against every school. After a transfer
// window is added, corrected or removed: windows are shared reference
// data and every stored eligibility answer was computed from them.
// Needs the admin client, for the same reason as the shared-school
// recompute above.
export async function recomputeFitsForAllOrgs(admin: Client, now = new Date()): Promise<{ error: string | null; count: number }> {
  const { data: orgRows } = await admin.from("orgs").select("id");
  let count = 0;
  for (const org of (orgRows ?? []) as { id: string }[]) {
    const { error, count: n } = await recomputeFitsForOrg(admin, org.id, now);
    if (error) return { error, count };
    count += n;
  }
  return { error: null, count };
}

export type LoadedFit = FitRow & { school: { id: string; name: string; division: string; conference: string | null; state: string | null } };

// Read side. Stored rows for one athlete, already in Best Fit order:
// fully scored first, then partial, each by score, A to Z on a tie
// (src/lib/fit/rank.ts). The database is not asked to order, so a
// screen cannot get an order the helper did not give it; a screen that
// offers another sort runs the same rows through rankFits with its key.
export async function loadFitsForAthlete(client: Client, orgId: string, athleteId: string): Promise<LoadedFit[]> {
  const { data } = await readAll((from, to) =>
    client
      .from("athlete_school_fits")
      .select("id, org_id, athlete_id, school_id, score, tag, partial, dimensions, reasons, warnings, net_cost, inputs_hash, computed_at, schools(id, name, division, conference, state)")
      .eq("org_id", orgId)
      .eq("athlete_id", athleteId)
      .order("id")
      .range(from, to),
  );
  const rows = ((data ?? []) as (FitRow & { schools: unknown })[])
    .map((r) => {
      const s = Array.isArray(r.schools) ? r.schools[0] : r.schools;
      if (!s) return null;
      const { schools: _drop, ...rest } = r;
      void _drop;
      return { ...tidyFitRow(rest), net_cost: rest.net_cost ?? null, school: s as LoadedFit["school"] };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);
  return rankFits(rows, "best");
}

// Stored rows for a set of athlete and school pairs, for the board.
export async function loadFitsForPairs(client: Client, orgId: string, pairs: { athleteId: string; schoolId: string }[]): Promise<Map<string, FitRow>> {
  const out = new Map<string, FitRow>();
  const athleteIds = [...new Set(pairs.map((p) => p.athleteId))];
  if (athleteIds.length === 0) return out;
  // By school as well as athlete: every fit of every athlete on the board
  // is hundreds of rows each, and only the paired ones are wanted.
  const wanted = new Set(pairs.map((p) => `${p.athleteId}:${p.schoolId}`));
  for (const schoolIds of chunks([...new Set(pairs.map((p) => p.schoolId))])) {
    const { data } = await readAll((from, to) =>
      client
        .from("athlete_school_fits")
        .select("id, org_id, athlete_id, school_id, score, tag, partial, dimensions, reasons, warnings, net_cost, inputs_hash, computed_at")
        .eq("org_id", orgId)
        .in("athlete_id", athleteIds)
        .in("school_id", schoolIds)
        .order("id")
        .range(from, to),
    );
    for (const r of (data ?? []) as FitRow[]) {
      const key = `${r.athlete_id}:${r.school_id}`;
      if (wanted.has(key)) out.set(key, tidyFitRow(r));
    }
  }
  return out;
}

// The one fit a target screen shows for one athlete and school: the
// stored row when there is one (what the lists, Matches and the
// dimension pages read), else a compute with the SAME inputs the stored
// rows are built from (logged metrics, grades, goal, the org's preset,
// positional need, an applied award letter, transfer windows). A screen
// that scored with fewer inputs showed 68 for a pair every list showed
// as 78. `signals` (offers, visits, comms) ride along either way; they
// are shown, never blended into the score.
export async function loadFitForPair(client: Client, orgId: string, athleteId: string, schoolId: string, signals?: FitResult["signals"], now = new Date()): Promise<FitResult | null> {
  const stored = (await loadFitsForPairs(client, orgId, [{ athleteId, schoolId }])).get(`${athleteId}:${schoolId}`);
  if (stored) return { ...rowToFit(stored), signals };
  const [ctx, { data: athleteRow }, schools] = await Promise.all([
    loadOrgContext(client, orgId),
    client.from("athletes").select(ATHLETE_FIT_COLUMNS).eq("id", athleteId).eq("org_id", orgId).maybeSingle(),
    loadSchools(client, schoolId),
  ]);
  const school = schools[0];
  if (!athleteRow || !school) return null;
  const { data: metricRows } = await client.from("athlete_metrics").select("id, athlete_id, metric, value, measured_on, source").eq("athlete_id", athleteId);
  const athlete = athleteRowToFitAthlete(athleteRow as AthleteRow, (metricRows ?? []) as MetricRow[]);
  const status = ctx.targetStatusByPair.get(`${athleteId}:${schoolId}`);
  const fit = scoreFit(athlete, school, {
    preset: ctx.preset,
    positionalNeed: ctx.needBySchool.get(school.id) ?? [],
    transferWindows: ctx.windows,
    isPlaced: status === "Committed",
    today: now,
    aid: ctx.aidByPair.get(`${athleteId}:${schoolId}`),
    signals,
  });
  return fit;
}

// The overall written out for one athlete's fit (B1, 2026-11-28): the
// preset the org runs and the athlete's own goal, which together set
// the weights the combiner used. Every "How the Score Is Built" screen
// reads its sentence here so the three of them cannot disagree.
export async function loadScoreFormula(client: Client, orgId: string, athleteId: string, fit: FitResult): Promise<string> {
  const [{ data: org }, { data: athlete }] = await Promise.all([
    client.from("orgs").select("scoring_preset").eq("id", orgId).maybeSingle(),
    client.from("athletes").select("goal, recruit_type").eq("id", athleteId).eq("org_id", orgId).maybeSingle(),
  ]);
  const preset = ((org as { scoring_preset?: string } | null)?.scoring_preset ?? DEFAULT_PRESET) as ScoringPreset;
  const a = (athlete ?? {}) as { goal?: string | null; recruit_type?: string | null };
  const formula = explainOverall(
    { academic: fit.academic, athletic: fit.athletic, financial: fit.financial, eligibility: fit.eligibility },
    { preset, goal: (a.goal ?? "balanced") as AthleteGoal, isTransfer: !!a.recruit_type && a.recruit_type !== "hs", needBoosted: reasonsShowNeedBoost(fit.reasons) },
  );
  return formula.leftOut ? `${formula.sentence}. ${formula.leftOut}.` : `${formula.sentence}.`;
}
