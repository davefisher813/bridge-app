// One loader for everything the target screens need.
//
// Same reasoning as loadEligibility, and the same failure it is guarding
// against. Three screens want the same thing now: the target read view,
// one fit dimension in full, and the contact log. The fit call is sixty
// lines of adapters and signals, and a screen that grew its own copy
// would be one visit count or one transfer window away from showing a
// different score for the same target on two pages, with nothing
// failing anywhere.
//
// The score comes from athlete_school_fits, stored and recomputed by the
// action that changed an input (docs/MATCHING_CONTRACT.md). It is only
// computed here when no row exists yet, which happens for data written
// before the store existed; Recalculate All under More fills those. The
// recruiting signals (offer, visits, messages) are attached for the
// chips and never change the score.

import { createClient } from "@/lib/supabase/server";
import {
  athleteRowToFitAthlete,
  communicationsToSignals,
  schoolRowToFitSchool,
  targetOfferToSignal,
  transferWindowRowToFit,
  visitsToVisitCount,
  type AthleteRow,
  type SchoolRow,
  type TransferWindowRow,
} from "@/lib/data/fitAdapters";
import { scoreFit } from "@/lib/fit/score";
import { loadFitForPair } from "@/lib/data/fits";
import type { Athlete, FitResult, School } from "@/lib/fit/types";
import { isScoredStatus } from "@/lib/placement";
import { statusOf } from "@/lib/data/athleteStatus";

export interface CommunicationRow {
  target_id: string;
  kind: string;
  notes: string | null;
  // occurred_ON, per migration 0004. It was written as occurred_at here
  // and on the target page, which is a column neither table has, so
  // PostgREST would have errored on every load of both screens.
  // src/laws/schemaLaws.test.ts found it on its first run.
  occurred_on: string | null;
}

export interface VisitRow {
  target_id: string;
  visit_type: string;
  impression: string | null;
  // visit_date, per migration 0006. A visit has a date rather than a
  // timestamp because that is what anybody actually records.
  visit_date: string | null;
}

export interface TargetBundle {
  target: {
    id: string;
    status: string;
    coachName: string | null;
    offerType: string | null;
    offerScholarshipPercent: number | null;
    athleteId: string;
    schoolId: string;
  };
  // The athlete's effective status, so a screen can tell a placed athlete
  // (isPlacedStatus) apart and show their status instead of the fit.
  athleteStatus: string;
  athlete: Athlete;
  school: School;
  // Null when the athlete is not being recruited (placed or Inactive):
  // nothing scores for them, so nothing is computed, even with no stored
  // row to read. The target page and every list say the same.
  fit: FitResult | null;
  communications: CommunicationRow[];
  visits: VisitRow[];
}

function unwrap<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

type LoadedAthleteRow = AthleteRow & { status: string; first_full_time_enrollment: string | null; deleted_at?: string | null };

export async function loadTarget(orgId: string, targetId: string): Promise<TargetBundle | null> {
  const supabase = await createClient();

  const [{ data: target }, { data: windowRows }, { data: commRows }, { data: visitRows }] = await Promise.all([
    supabase
      .from("recruiting_targets")
      .select(
        "id, status, coach_name, offer_type, offer_scholarship_percent, athlete_id, school_id, athletes(id, org_id, recruit_type, name, sport, position, status, first_full_time_enrollment, deleted_at, gpa, gpa_verified, detail, measurables, is_international, toefl_score, ielts_score, f1_visa_status, ncaa_eligibility_status), schools(id, name, division, conference, sports_sponsored, academics, financials, athletics, conflicts, profile_date)",
      )
      .eq("id", targetId)
      .eq("org_id", orgId)
      .single(),
    supabase.from("transfer_windows").select("sport, division, season_year, window_label, opens_on, closes_on"),
    supabase
      .from("target_communications")
      .select("target_id, kind, notes, occurred_on")
      .eq("target_id", targetId)
      .eq("org_id", orgId)
      .order("occurred_on", { ascending: false }),
    supabase
      .from("target_visits")
      .select("target_id, visit_type, impression, visit_date")
      .eq("target_id", targetId)
      .eq("org_id", orgId)
      .order("visit_date", { ascending: false }),
  ]);

  if (!target) return null;

  const row = target as {
    id: string;
    status: string;
    coach_name: string | null;
    offer_type: string | null;
    offer_scholarship_percent: number | null;
    athlete_id: string;
    school_id: string;
    athletes: LoadedAthleteRow | LoadedAthleteRow[] | null;
    schools: SchoolRow | SchoolRow[] | null;
  };

  // A removed athlete's targets are gone with them: every target screen
  // is a 404, the same as a target that was never there.
  const athleteRow = unwrap(row.athletes);
  const schoolRow = unwrap(row.schools);
  if (!athleteRow || athleteRow.deleted_at || !schoolRow) return null;

  const athlete = athleteRowToFitAthlete(athleteRow);
  const school = schoolRowToFitSchool(schoolRow);
  const communications = (commRows ?? []) as CommunicationRow[];
  const visits = (visitRows ?? []) as VisitRow[];

  const signals = {
    ...communicationsToSignals(communications.map((c) => ({ target_id: c.target_id, kind: c.kind }))),
    visitCount: visitsToVisitCount(visits.map((v) => ({ target_id: v.target_id }))),
    offer: targetOfferToSignal(row),
  };

  const athleteStatus = await statusOf(supabase, orgId, athleteRow);
  const fit: FitResult | null = !isScoredStatus(athleteStatus)
    ? null
    : (await loadFitForPair(supabase, orgId, athlete.id, school.id, signals)) ??
    // Nothing stored and nothing loadable (a row that vanished between
    // the two reads): the bare engine with what this screen has.
    scoreFit(athlete, school, {
      isPlaced: row.status === "Committed",
      transferWindows: ((windowRows ?? []) as TransferWindowRow[]).map(transferWindowRowToFit),
      signals,
    });

  return {
    target: {
      id: row.id,
      status: row.status,
      coachName: row.coach_name,
      offerType: row.offer_type,
      offerScholarshipPercent: row.offer_scholarship_percent,
      athleteId: row.athlete_id,
      schoolId: row.school_id,
    },
    athleteStatus,
    athlete,
    school,
    fit,
    communications,
    visits,
  };
}

// The check every target write and every target screen that does not go
// through loadTarget makes first: the target is this org's, and its
// athlete is still on the roster. A removed athlete (deleted_at set)
// takes their targets with them, so a write aimed at one changes nothing
// and a screen for one is a 404. The athlete's status comes along for
// the writes that depend on it (deleteTarget and a placed athlete).
export interface LiveTarget {
  id: string;
  status: string;
  athleteId: string;
  schoolId: string;
  athleteStatus: string;
  aid: unknown;
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

export async function loadLiveTarget(supabase: Supabase, orgId: string, targetId: string): Promise<LiveTarget | null> {
  const { data } = await supabase.from("recruiting_targets").select("id, status, athlete_id, school_id, aid, athletes(id, status, recruit_type, first_full_time_enrollment, deleted_at)").eq("id", targetId).eq("org_id", orgId).maybeSingle();
  const row = data as { id: string; status: string; athlete_id: string; school_id: string; aid: unknown; athletes: AthleteLife | AthleteLife[] | null } | null;
  if (!row) return null;
  const athlete = unwrap(row.athletes);
  if (!athlete || athlete.deleted_at) return null;
  return { id: row.id, status: row.status, athleteId: row.athlete_id, schoolId: row.school_id, athleteStatus: await statusOf(supabase, orgId, athlete), aid: row.aid };
}

interface AthleteLife {
  id: string;
  status: string;
  recruit_type: string;
  first_full_time_enrollment: string | null;
  deleted_at: string | null;
}

// For a screen that reads the target's embedded athlete itself: true
// when that athlete has been removed.
export function isRemovedAthlete(embed: { deleted_at?: string | null } | { deleted_at?: string | null }[] | null | undefined): boolean {
  const a = Array.isArray(embed) ? (embed[0] ?? null) : (embed ?? null);
  return !a || !!a.deleted_at;
}
