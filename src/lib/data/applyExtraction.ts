// What each document type does to the record when it is applied, and
// how each one is put back.
//
// A transcript is handled in src/lib/actions/documents.ts, where it was
// built first. The other four arrive here: test scores go onto the
// athlete's detail, an offer letter onto the recruiting target for that
// school, an award letter's numbers onto the same target as the aid the
// financial score reads, a recommendation letter becomes a contact.
// Every apply records what it changed and what was there before, so a
// discard can restore a value only while it still holds what the
// document put there.
//
// No "use server" here: these are plain functions over a client the
// action hands in, so they can be exercised from a test.

import type { SupabaseClient } from "@supabase/supabase-js";
import { parseAthleteDetail } from "@/lib/fit/schema";
import { METRICS, normalizeSport } from "@/lib/fit/contract";
import { metricPlausible } from "@/lib/docai/plausibility";
import { daysAhead, isRealDate } from "@/lib/docai/lenient";
import { resolveHighSchool } from "@/lib/data/lookups";
import { sameJsonValue } from "@/lib/data/undoPlan";
import { readAll } from "@/lib/data/readAll";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = SupabaseClient<any, any, any>;

export interface FieldChange {
  before: unknown;
  after: unknown;
}

export interface TargetChange {
  id: string;
  // True when the document created the target; an undo removes it.
  created: boolean;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

export interface ApplyPart {
  warnings: string[];
  // athletes.detail keys this apply wrote (satTotal, actComposite, and a
  // transcript's highSchool and highSchoolId).
  detail?: Record<string, FieldChange>;
  // The recruiting target an offer letter or an award letter touched.
  target?: TargetChange;
  // The contact a recommendation letter added.
  contactId?: string | null;
  // The athlete_metrics rows a metrics report logged.
  metricIds?: string[];
  // True when the stored matches for the athlete should be rescored.
  recompute?: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

// The school a letter names, on the shared schools table. Exact after
// normalising, then one name containing the other, then nothing: a
// guess at "State" would put an offer on the wrong school.
export async function matchSchool(client: Client, name: string): Promise<{ id: string; name: string } | null> {
  const wanted = norm(name);
  if (!wanted) return null;
  const { data } = await readAll((from, to) => client.from("schools").select("id, name").order("id").range(from, to));
  const rows = (data ?? []) as { id: string; name: string }[];
  const exact = rows.find((s) => norm(s.name) === wanted);
  if (exact) return exact;
  const loose = rows.filter((s) => {
    const have = norm(s.name);
    return have.includes(wanted) || wanted.includes(have);
  });
  return loose.length === 1 ? loose[0]! : null;
}

// ── Test scores ──────────────────────────────────────────────────────
export async function applyTestScores(client: Client, orgId: string, athleteId: string, extracted: Record<string, unknown>): Promise<ApplyPart> {
  const warnings: string[] = [];
  const tests = Array.isArray(extracted.tests) ? (extracted.tests as { type?: string; totalScore?: number | null; breakdown?: Record<string, unknown> }[]) : [];
  // A report that prints the sections but not the total, or where the
  // total was the value that did not read, still carries the total: an
  // SAT is math plus reading and writing, an ACT composite is the
  // rounded mean of its four sections.
  const totalOf = (t: { type?: string; totalScore?: number | null; breakdown?: Record<string, unknown> }): number | null => {
    if (typeof t.totalScore === "number") return t.totalScore;
    const b = t.breakdown ?? {};
    const n = (k: string) => (typeof b[k] === "number" ? (b[k] as number) : null);
    if (t.type === "SAT" && n("math") !== null && n("ebrw") !== null) return n("math")! + n("ebrw")!;
    if (t.type === "ACT") {
      const parts = ["english", "math", "reading", "science"].map(n);
      if (parts.every((p) => p !== null)) return Math.round(parts.reduce((a, p) => a + (p as number), 0) / 4);
    }
    return null;
  };
  const best = (type: string, min: number, max: number): number | undefined => {
    const scores = tests
      .filter((t) => t.type === type)
      .map(totalOf)
      .filter((v): v is number => v !== null && v >= min && v <= max);
    return scores.length ? Math.max(...scores) : undefined;
  };
  const satTotal = best("SAT", 400, 1600);
  const actComposite = best("ACT", 1, 36);
  if (satTotal === undefined && actComposite === undefined) {
    warnings.push("No SAT or ACT total was read off this, so the athlete's record was left alone. The scores it did read stay on the document.");
    return { warnings };
  }

  const { data: row } = await client.from("athletes").select("detail").eq("id", athleteId).eq("org_id", orgId).single();
  const detail = ((row as { detail?: unknown } | null)?.detail ?? {}) as Record<string, unknown>;
  if (detail.kind !== "hs") {
    warnings.push("SAT and ACT scores are kept on a high school athlete's record. This athlete is a transfer, so the scores stay on the document only.");
    return { warnings };
  }

  const next: Record<string, unknown> = { ...detail };
  const changes: Record<string, FieldChange> = {};
  if (satTotal !== undefined && detail.satTotal !== satTotal) {
    changes.satTotal = { before: detail.satTotal ?? null, after: satTotal };
    next.satTotal = satTotal;
  }
  if (actComposite !== undefined && detail.actComposite !== actComposite) {
    changes.actComposite = { before: detail.actComposite ?? null, after: actComposite };
    next.actComposite = actComposite;
  }
  if (Object.keys(changes).length === 0) {
    warnings.push("The scores read are already on the athlete's record.");
    return { warnings };
  }
  try {
    parseAthleteDetail(next);
  } catch (e) {
    warnings.push(`The scores could not be placed on the record: ${(e as Error).message}`);
    return { warnings };
  }
  const { error } = await client.from("athletes").update({ detail: next }).eq("id", athleteId).eq("org_id", orgId);
  if (error) {
    warnings.push(`Could not write the scores to the athlete's record: ${error.message}`);
    return { warnings };
  }
  return { warnings, detail: changes, recompute: true };
}

// An athlete profile (Oct 11). Self-reported, so it only fills blanks:
// a class year, a high school or a major nobody has typed. Never a GPA
// or a score, which stay on the document, and never over a value that
// is already there. Recorded per key, so a discard takes them back off.
export async function applyAthleteProfile(client: Client, orgId: string, athleteId: string, extracted: Record<string, unknown>): Promise<ApplyPart> {
  const warnings: string[] = ["A profile is self-reported: its GPA and scores stay on the document and were not put on the record."];
  const { data: row } = await client.from("athletes").select("detail").eq("id", athleteId).eq("org_id", orgId).single();
  const detail = ((row as { detail?: unknown } | null)?.detail ?? {}) as Record<string, unknown>;
  const next: Record<string, unknown> = { ...detail };
  const changes: Record<string, FieldChange> = {};
  const fill = (key: string, value: unknown) => {
    if (value === null || value === undefined || value === "") return;
    if (detail[key] !== undefined && detail[key] !== null && detail[key] !== "") return;
    changes[key] = { before: detail[key] ?? null, after: value };
    next[key] = value;
  };
  if (typeof extracted.gradYear === "number") fill("gradYear", extracted.gradYear);
  if (typeof extracted.desiredMajor === "string") fill("desiredMajor", extracted.desiredMajor.trim());
  if (detail.kind === "hs" && typeof extracted.school === "string") fill("highSchool", extracted.school.trim());
  if (Object.keys(changes).length === 0) {
    warnings.push("Nothing on the record was blank that this profile could fill.");
    return { warnings };
  }
  try {
    parseAthleteDetail(next);
  } catch (e) {
    warnings.push(`The profile could not be placed on the record: ${(e as Error).message}`);
    return { warnings };
  }
  const { error } = await client.from("athletes").update({ detail: next }).eq("id", athleteId).eq("org_id", orgId);
  if (error) {
    warnings.push(`Could not write the profile to the athlete's record: ${error.message}`);
    return { warnings };
  }
  // Class year and major are both read by the engine.
  return { warnings, detail: changes, recompute: true };
}

// What each athletes.detail key an apply can write is called on screen.
// Every key gets its own label: until Stage 4 anything that was not
// satTotal read back as "ACT", which was wrong the moment a transcript
// could fill the high school.
export const DETAIL_LABEL: Record<string, string> = {
  satTotal: "SAT",
  actComposite: "ACT",
  highSchool: "high school",
  highSchoolId: "high school directory link",
  gradYear: "class year",
  desiredMajor: "desired major",
};

function detailLabel(key: string): string {
  return DETAIL_LABEL[key] ?? key.replace(/([A-Z])/g, " $1").toLowerCase();
}

// Puts back the detail keys an apply wrote, each only while it still
// holds what the document put there.
export async function undoDetail(client: Client, orgId: string, athleteId: string, changes: Record<string, FieldChange>): Promise<string[]> {
  const done: string[] = [];
  const { data: row } = await client.from("athletes").select("detail").eq("id", athleteId).eq("org_id", orgId).single();
  const detail = ((row as { detail?: unknown } | null)?.detail ?? {}) as Record<string, unknown>;
  const next: Record<string, unknown> = { ...detail };
  const restored: string[] = [];
  const kept: string[] = [];
  for (const [key, change] of Object.entries(changes)) {
    if (detail[key] === change.after) {
      if (change.before === null || change.before === undefined) delete next[key];
      else next[key] = change.before;
      restored.push(detailLabel(key));
    } else {
      kept.push(detailLabel(key));
    }
  }
  if (restored.length) {
    const { error } = await client.from("athletes").update({ detail: next }).eq("id", athleteId).eq("org_id", orgId);
    if (error) done.push(`Could not put back the previous ${restored.join(" and ")}: ${error.message}`);
    else done.push(`Put back the athlete's previous ${restored.join(" and ")}.`);
  }
  if (kept.length) done.push(`Left the ${kept.join(" and ")} alone, because it has been changed since this was applied.`);
  return done;
}

// The old name, kept for callers written before the labels were general.
export const undoTestScores = undoDetail;

// ── Transcript: the high school ──────────────────────────────────────
// A high school transcript prints its school in the header. When a high
// school athlete's High School is blank, that fills it, and the
// directory row it names (migration 0040) when exactly one matches in
// the athlete's home state. Never overwrites a school somebody typed, and
// records what it wrote so a discard takes it back off.
export async function fillHighSchoolFromTranscript(client: Client, orgId: string, athleteId: string, extracted: Record<string, unknown>): Promise<ApplyPart> {
  const warnings: string[] = [];
  const school = typeof extracted.school === "string" ? extracted.school.trim().slice(0, 200) : "";
  if (!school) return { warnings };
  const { data: row } = await client.from("athletes").select("detail, home_state").eq("id", athleteId).eq("org_id", orgId).single();
  const athlete = (row ?? {}) as { detail?: unknown; home_state?: string | null };
  const detail = (athlete.detail ?? {}) as Record<string, unknown>;
  if (detail.kind !== "hs") return { warnings };
  if (typeof detail.highSchool === "string" && detail.highSchool.trim() !== "") return { warnings };

  const next: Record<string, unknown> = { ...detail, highSchool: school };
  const changes: Record<string, FieldChange> = { highSchool: { before: detail.highSchool ?? null, after: school } };
  if (!detail.highSchoolId) {
    const hit = await resolveHighSchool(client, school, athlete.home_state ?? null);
    if (hit) {
      next.highSchoolId = hit.id;
      changes.highSchoolId = { before: null, after: hit.id };
    }
  }
  try {
    parseAthleteDetail(next);
  } catch (e) {
    warnings.push(`The high school read off this could not be placed on the record: ${(e as Error).message}`);
    return { warnings };
  }
  const { error } = await client.from("athletes").update({ detail: next }).eq("id", athleteId).eq("org_id", orgId);
  if (error) {
    warnings.push(`Could not fill in the athlete's high school: ${error.message}`);
    return { warnings };
  }
  return { warnings, detail: changes };
}

// ── Offer letter ─────────────────────────────────────────────────────
const OFFER_TYPE: Record<string, string | null> = {
  verbal: "verbal",
  written: "written",
  scholarship: "scholarship",
  walk_on: "walk_on",
  preferred_walk_on: "preferred_walk_on",
  admission_only: "admission_only",
  other: null,
};

// Stages an offer moves past. Committed and Not Interested are decisions
// and a letter does not undo one.
const BEFORE_OFFER = new Set(["Target", "In Contact", "Visit"]);

interface TargetRow {
  id: string;
  status: string;
  offer_type: string | null;
  offer_scholarship_percent: number | null;
  coach_name: string | null;
  aid: unknown;
}

async function findTarget(client: Client, orgId: string, athleteId: string, schoolId: string): Promise<TargetRow | null> {
  const { data } = await client
    .from("recruiting_targets")
    .select("id, status, offer_type, offer_scholarship_percent, coach_name, aid")
    .eq("org_id", orgId)
    .eq("athlete_id", athleteId)
    .eq("school_id", schoolId)
    .maybeSingle();
  return (data as TargetRow | null) ?? null;
}

export async function applyOfferLetter(client: Client, orgId: string, athleteId: string, extracted: Record<string, unknown>): Promise<ApplyPart> {
  const warnings: string[] = [];
  const college = typeof extracted.college === "string" ? extracted.college : "";
  const school = college ? await matchSchool(client, college) : null;
  if (!school) {
    warnings.push(`No school on file named "${college || "(none read)"}". Add it under Schools, then apply this again.`);
    return { warnings };
  }
  const offerType = OFFER_TYPE[String(extracted.offerType ?? "")] ?? null;
  if (!offerType) warnings.push("The letter's offer type could not be mapped, so the target keeps its offer type.");
  // A printed percentage is kept whatever the letter called the offer:
  // a "written" offer at 50% is a scholarship offer by another name.
  const percent = typeof extracted.scholarshipPercent === "number" && extracted.scholarshipPercent > 0 ? Math.round(extracted.scholarshipPercent) : null;
  const coach = typeof extracted.coachName === "string" && extracted.coachName.trim() ? extracted.coachName.trim() : null;

  const existing = await findTarget(client, orgId, athleteId, school.id);
  if (!existing) {
    const row: Record<string, unknown> = { org_id: orgId, athlete_id: athleteId, school_id: school.id, status: "Offer", offer_type: offerType, offer_scholarship_percent: percent, coach_name: coach };
    const { data, error } = await client.from("recruiting_targets").insert(row).select("id").single();
    if (error || !data) {
      warnings.push(`Could not add ${school.name} as a target: ${error?.message ?? "no row came back"}.`);
      return { warnings };
    }
    return { warnings, target: { id: (data as { id: string }).id, created: true, before: {}, after: row }, recompute: true };
  }

  const after: Record<string, unknown> = {};
  if (offerType) after.offer_type = offerType;
  if (percent !== null || offerType === "scholarship") after.offer_scholarship_percent = percent;
  if (coach && !existing.coach_name) after.coach_name = coach;
  if (BEFORE_OFFER.has(existing.status)) after.status = "Offer";
  if (Object.keys(after).length === 0) {
    warnings.push(`${school.name} already carries this offer.`);
    return { warnings };
  }
  const before: Record<string, unknown> = {};
  for (const k of Object.keys(after)) before[k] = (existing as unknown as Record<string, unknown>)[k] ?? null;
  const { error } = await client.from("recruiting_targets").update(after).eq("id", existing.id).eq("org_id", orgId);
  if (error) {
    warnings.push(`Could not update the ${school.name} target: ${error.message}`);
    return { warnings };
  }
  return { warnings, target: { id: existing.id, created: false, before, after }, recompute: true };
}

// ── Financial aid ────────────────────────────────────────────────────
const AID_DOC_LABEL: Record<string, string> = {
  fafsa_sar: "FAFSA report",
  css_profile: "CSS Profile",
  efc_report: "EFC report",
  other: "financial document",
};

export async function applyFinancialAid(client: Client, orgId: string, athleteId: string, extracted: Record<string, unknown>, documentId: string | null): Promise<ApplyPart> {
  const warnings: string[] = [];
  const kind = String(extracted.documentType ?? "other");
  if (kind !== "award_letter") {
    warnings.push(`A ${AID_DOC_LABEL[kind] ?? "financial document"} is kept on file. Only an award letter from a school changes that school's numbers.`);
    return { warnings };
  }
  const college = typeof extracted.college === "string" ? extracted.college : "";
  const school = college ? await matchSchool(client, college) : null;
  if (!school) {
    warnings.push(`No school on file named "${college || "(none read)"}". Add it under Schools, then apply this again.`);
    return { warnings };
  }
  const awards = Array.isArray(extracted.awards) ? (extracted.awards as { type?: string; name?: string; amount?: number; renewable?: boolean | null }[]) : [];
  const total = typeof extracted.totalCostOfAttendance === "number" ? extracted.totalCostOfAttendance : null;
  let netCost = typeof extracted.netCost === "number" ? extracted.netCost : null;
  if (netCost === null && total !== null) {
    // Gift aid only: a loan is money the family still pays.
    const gift = awards.filter((a) => a.type === "grant" || a.type === "scholarship").reduce((s, a) => s + (typeof a.amount === "number" ? a.amount : 0), 0);
    netCost = Math.max(0, total - gift);
  }
  if (netCost === null) warnings.push("No net cost or cost of attendance was read, so the award is on file but does not change the match score.");
  const aid = {
    academicYear: typeof extracted.academicYear === "string" ? extracted.academicYear : null,
    totalCostOfAttendance: total,
    netCost,
    efc: typeof extracted.efc === "number" ? extracted.efc : null,
    sai: typeof extracted.sai === "number" ? extracted.sai : null,
    awards: awards.map((a) => ({ type: a.type ?? "other", name: a.name ?? "", amount: typeof a.amount === "number" ? a.amount : 0, renewable: a.renewable ?? null })),
    documentId,
  };

  const existing = await findTarget(client, orgId, athleteId, school.id);
  if (!existing) {
    const row: Record<string, unknown> = { org_id: orgId, athlete_id: athleteId, school_id: school.id, status: "Target", aid };
    const { data, error } = await client.from("recruiting_targets").insert(row).select("id").single();
    if (error || !data) {
      warnings.push(`Could not add ${school.name} as a target: ${error?.message ?? "no row came back"}.`);
      return { warnings };
    }
    return { warnings, target: { id: (data as { id: string }).id, created: true, before: {}, after: row }, recompute: true };
  }
  const { error } = await client.from("recruiting_targets").update({ aid }).eq("id", existing.id).eq("org_id", orgId);
  if (error) {
    warnings.push(`Could not record the award on ${school.name}: ${error.message}`);
    return { warnings };
  }
  return { warnings, target: { id: existing.id, created: false, before: { aid: existing.aid ?? null }, after: { aid } }, recompute: true };
}

export async function undoTarget(client: Client, orgId: string, change: TargetChange): Promise<string[]> {
  const done: string[] = [];
  const { data } = await client
    .from("recruiting_targets")
    .select("id, status, offer_type, offer_scholarship_percent, coach_name, aid")
    .eq("id", change.id)
    .eq("org_id", orgId)
    .maybeSingle();
  const current = data as TargetRow | null;
  if (!current) {
    done.push("The college this document touched is no longer a target.");
    return done;
  }
  if (change.created) {
    const { error } = await client.from("recruiting_targets").delete().eq("id", change.id).eq("org_id", orgId);
    done.push(error ? `Could not remove the college this document added as a target: ${error.message}` : "Removed the college this document had added as a target.");
    return done;
  }
  const restore: Record<string, unknown> = {};
  const kept: string[] = [];
  for (const [k, after] of Object.entries(change.after)) {
    const now = (current as unknown as Record<string, unknown>)[k] ?? null;
    // Order-insensitive: Postgres hands jsonb back with its keys reordered.
    if (sameJsonValue(now, after)) restore[k] = change.before[k] ?? null;
    else kept.push(k.replace(/_/g, " "));
  }
  if (Object.keys(restore).length) {
    const { error } = await client.from("recruiting_targets").update(restore).eq("id", change.id).eq("org_id", orgId);
    done.push(error ? `Could not put the college back the way it was: ${error.message}` : `Put back the college's previous ${Object.keys(restore).map((k) => k.replace(/_/g, " ")).join(", ")}.`);
  }
  if (kept.length) done.push(`Left the college's ${kept.join(", ")} alone, because it has been changed since this was applied.`);
  return done;
}

// ── Metrics report ───────────────────────────────────────────────────
// Every number on the report becomes a dated entry in the log, with
// the source that sets its trust. The ids are recorded so a discard
// removes exactly those rows and nothing typed by hand.
export async function applyMetricsReport(client: Client, orgId: string, athleteId: string, extracted: Record<string, unknown>, enteredBy: string | null): Promise<ApplyPart> {
  const warnings: string[] = [];
  const items = Array.isArray(extracted.metrics) ? (extracted.metrics as { key?: string; value?: number }[]) : [];
  // Only keys the engine scores. The schema refuses others at
  // extraction time; a row applied later is checked again here, since
  // what is stored on the document is not re-validated on apply.
  const known = new Map(METRICS.map((m) => [m.key, m]));
  const implausible: string[] = [];
  const wrongSport: string[] = [];
  // A basketball sheet applied to a baseball player logs numbers the
  // engine never scores for that sport and the log never shows. That
  // is a mismatch, not a reading, so those rows are left out and named.
  const { data: athleteRow } = await client.from("athletes").select("sport").eq("id", athleteId).eq("org_id", orgId).maybeSingle();
  const sport = normalizeSport((athleteRow as { sport?: string } | null)?.sport ?? undefined);
  const rows = items
    .filter((m) => typeof m.key === "string" && known.has(m.key) && typeof m.value === "number" && Number.isFinite(m.value) && m.value >= 0)
    .filter((m) => {
      const spec = known.get(m.key as string)!;
      if (!sport || spec.sports.includes(sport)) return true;
      wrongSport.push(`${spec.label} ${m.value}`);
      return false;
    })
    .filter((m) => {
      // The pipeline drops these before the document is stored; a row
      // applied from an older document is checked again here.
      if (metricPlausible(m.key as string, m.value as number)) return true;
      implausible.push(`${m.key} ${m.value}`);
      return false;
    })
    .map((m) => ({ metric: m.key as string, value: m.value as number }));
  if (implausible.length) warnings.push(`Left out ${implausible.join(", ")}: not a plausible reading.`);
  if (wrongSport.length) warnings.push(`Left out ${wrongSport.join(", ")}: not a ${sport} metric. Check this report is the right athlete's.`);
  if (rows.length === 0) {
    warnings.push("No metric the engine knows was read off this, so nothing was logged. Anything it did read stays on the document.");
    return { warnings };
  }
  const raw = typeof extracted.measuredOn === "string" ? extracted.measuredOn : "";
  const measuredOn = /^\d{4}-\d{2}$/.test(raw) ? `${raw}-01` : raw;
  if (!isRealDate(measuredOn)) {
    warnings.push("The report carries no usable date, so nothing was logged: a metric without a date cannot be ranked.");
    return { warnings };
  }
  if (daysAhead(measuredOn) > 1) {
    warnings.push(`The report is dated ${measuredOn}, which is in the future, so nothing was logged. Fix the date on the report and read it again.`);
    return { warnings };
  }
  const source = typeof extracted.source === "string" ? extracted.source : "event";
  const detail = typeof extracted.eventName === "string" && extracted.eventName.trim() ? extracted.eventName.trim() : null;
  const { data, error } = await client
    .from("athlete_metrics")
    .insert(rows.map((r) => ({ org_id: orgId, athlete_id: athleteId, metric: r.metric, value: r.value, measured_on: measuredOn, source, source_detail: detail, entered_by: enteredBy })))
    .select("id");
  if (error) {
    warnings.push(`Could not log the metrics: ${error.message}`);
    return { warnings };
  }
  return { warnings, metricIds: ((data ?? []) as { id: string }[]).map((r) => r.id), recompute: true };
}

export async function undoMetrics(client: Client, orgId: string, metricIds: string[]): Promise<string[]> {
  if (metricIds.length === 0) return [];
  const { data } = await client.from("athlete_metrics").select("id").eq("org_id", orgId).in("id", metricIds);
  const present = ((data ?? []) as { id: string }[]).map((r) => r.id);
  if (present.length === 0) return ["The metric entries this document logged had already been removed."];
  const { error } = await client.from("athlete_metrics").delete().eq("org_id", orgId).in("id", present);
  if (error) return [`Could not remove the ${present.length} metric ${present.length === 1 ? "entry" : "entries"} this document logged: ${error.message}`];
  return [`Removed the ${present.length} metric ${present.length === 1 ? "entry" : "entries"} this document logged.`];
}

// ── Recommendation ───────────────────────────────────────────────────
const RECOMMENDER_ROLE: Record<string, string> = {
  Coach: "hs_coach",
  Teacher: "other",
  Counselor: "advisor",
  Mentor: "advisor",
  Other: "other",
};

export async function applyRecommendation(client: Client, orgId: string, athleteId: string, extracted: Record<string, unknown>): Promise<ApplyPart> {
  const warnings: string[] = [];
  const name = typeof extracted.recommenderName === "string" ? extracted.recommenderName.trim() : "";
  if (!name) {
    warnings.push("No recommender's name was read, so no contact was added. The letter stays on file.");
    return { warnings };
  }
  const { data: rows } = await client.from("contacts").select("id, name").eq("athlete_id", athleteId).eq("org_id", orgId);
  const exists = ((rows ?? []) as { id: string; name: string }[]).some((c) => norm(c.name) === norm(name));
  if (exists) {
    warnings.push(`${name} is already one of the athlete's contacts. The letter stays on file.`);
    return { warnings, contactId: null };
  }
  const parts = [
    `Recommendation letter`,
    [extracted.recType, extracted.tone].filter((x) => typeof x === "string" && x).join(", "),
    typeof extracted.letterDate === "string" ? extracted.letterDate : "",
  ].filter(Boolean);
  const org = typeof extracted.recommenderOrg === "string" && extracted.recommenderOrg.trim() ? ` at ${extracted.recommenderOrg.trim()}` : "";
  const notes = `${parts.join(" · ")}${org}. ${typeof extracted.summary === "string" ? extracted.summary : ""}`.trim();
  const { data, error } = await client
    .from("contacts")
    .insert({ org_id: orgId, athlete_id: athleteId, name, role: RECOMMENDER_ROLE[String(extracted.recommenderTitle ?? "Other")] ?? "other", school_id: null, email: null, phone: null, notes })
    .select("id")
    .single();
  if (error || !data) {
    warnings.push(`Could not add ${name} as a contact: ${error?.message ?? "no row came back"}.`);
    return { warnings };
  }
  return { warnings, contactId: (data as { id: string }).id };
}

export async function undoContact(client: Client, orgId: string, contactId: string): Promise<string[]> {
  const { data } = await client.from("contacts").select("id, name").eq("id", contactId).eq("org_id", orgId).maybeSingle();
  const row = data as { id: string; name: string } | null;
  if (!row) return ["The contact this document added had already been removed."];
  const { error } = await client.from("contacts").delete().eq("id", contactId).eq("org_id", orgId);
  return [error ? `Could not remove the contact ${row.name}: ${error.message}` : `Removed ${row.name} from the athlete's contacts.`];
}
