// The people who may advise an athlete: an org's Admins, with the name
// and email to show, for the Advisor picker on Add, the Advisors screen
// and the advisor's row on the athlete pages. The list itself comes from
// src/lib/org/advisors.ts, where the one rule for who advises lives.
//
// A family login may read these users rows too (migration 0031, the
// family's staff clause), so the loader is safe on either side.

import { advisingCounts } from "@/lib/counts/attention";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrgRole } from "@/lib/auth/guard";
import { cleanTitle } from "@/lib/org/roleLabels";
import { loadAdvisorChoices } from "@/lib/org/advisors";
import { effectiveStatus, placementAthlete, type PlacementTarget } from "@/lib/placement";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = SupabaseClient<any, any, any>;

export interface StaffPerson {
  id: string;
  // Their full name, or their email when no name is on file yet.
  name: string;
  email: string;
  role: OrgRole;
  // Their Title here (migration 0041), or null. Display only.
  title: string | null;
  // Has signed in at least once; the rest are invited, as on Members.
  signedIn: boolean;
  // Their photo here (migration 0049), or null.
  photoPath: string | null;
}

// The org's Admins, A to Z. The rule for who that is lives in
// src/lib/org/advisors.ts and is asked there, not spelled again here
// (src/laws/advisorLaws.test.ts).
export async function loadStaff(supabase: Client, orgId: string): Promise<StaffPerson[]> {
  const choices = await loadAdvisorChoices(supabase, orgId);
  return choices.map((c) => ({ id: c.id, name: c.name, email: c.email, role: c.role, title: c.title, signedIn: c.signedIn, photoPath: c.photoPath })).sort((a, b) => a.name.localeCompare(b.name));
}

// How many athletes each Admin advises, for the Advisors screen under
// More (Stage 5, Phase 3). Only an athlete still being recruited counts
// (Active or Transferring, SCORED_STATUSES in src/lib/placement.ts), the
// same rule as the check-in reminders, so the number here agrees with
// the reminder on Today. `unassigned` is the same count for athletes
// with nobody. Removed athletes are excluded by the caller's query
// (deleted_at null), so a row that reaches here is on the roster.
//
// `status` is the athlete's effective status (src/lib/placement.ts): an
// athlete whose row still says Active but who has a Committed target is
// placed, not recruiting. The Advisor Hub and the roster's ?advisor=none
// read it that way, and this count read the raw column, so the three
// disagreed about the same athlete.
// B10, 2026-11-29: counted by the one counts module
// (src/lib/counts/attention.ts). byAdvisor is the still-being-recruited
// count, allByAdvisor every athlete a person advises (My Athletes' list),
// so Advisors can show both with words that tell them apart.
export interface AdvisorCounts {
  byAdvisor: Map<string, number>;
  allByAdvisor: Map<string, number>;
  unassigned: number;
}

export function countByAdvisor(rows: { advisor_id: string | null; status: string }[]): AdvisorCounts {
  const c = advisingCounts(rows.map((r) => ({ advisor_id: r.advisor_id, effective: r.status })));
  return { byAdvisor: c.recruiting, allByAdvisor: c.all, unassigned: c.unassignedRecruiting };
}

type CountRow = { id: string; advisor_id: string | null; status: string; recruit_type: string; first_full_time_enrollment: string | null; detail?: unknown; draft_team?: string | null; draft_round?: number | null; draft_year?: number | null };

export async function loadAdvisorCounts(supabase: Client, orgId: string): Promise<AdvisorCounts> {
  const [{ data }, { data: committedRows }] = await Promise.all([
    supabase.from("athletes").select("id, advisor_id, status, recruit_type, first_full_time_enrollment, detail, draft_team, draft_round, draft_year").eq("org_id", orgId).is("deleted_at", null),
    supabase.from("recruiting_targets").select("id, athlete_id, status").eq("org_id", orgId).eq("status", "Committed"),
  ]);
  const committedByAthlete = new Map<string, PlacementTarget[]>();
  for (const t of (committedRows ?? []) as { id: string; athlete_id: string; status: string }[]) {
    committedByAthlete.set(t.athlete_id, [...(committedByAthlete.get(t.athlete_id) ?? []), { id: t.id, status: t.status, schoolName: null }]);
  }
  return countByAdvisor(((data ?? []) as CountRow[]).map((a) => ({ advisor_id: a.advisor_id, status: effectiveStatus(placementAthlete(a), committedByAthlete.get(a.id) ?? []) })));
}

// The Advisor picker's option label: "Name, Title" when a Title is set,
// then the email so two people with the same name can be told apart (the
// Members screen shows it the same way). When the name on file is the
// email itself, it is not said twice.
export function advisorOptionLabel(p: { name: string; email?: string | null; title?: string | null }): string {
  const t = cleanTitle(p.title);
  const base = t ? `${p.name}, ${t}` : p.name;
  return p.email && p.email !== p.name ? `${base} (${p.email})` : base;
}
