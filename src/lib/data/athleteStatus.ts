// The status of an athlete, for the code that has a row in hand and needs
// the Committed targets that go with it.
//
// The rule itself is effectiveStatus() in src/lib/placement.ts and only
// there. These two do the reading: a screen or an action that looked at
// athletes.status on its own could say Inactive or Active while the
// roster, which reads the board as well, said Committed (Dave's logic
// sweep, 2026-12-22). Held by src/laws/standingLaws.test.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import { committedByAthlete, effectiveStatus, placementAthlete, type CommittedTargetRow, type PlacementTarget, type StatusRow } from "@/lib/placement";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = SupabaseClient<any, any, any>;

export async function loadCommittedTargets(client: Client, orgId: string, athleteIds: readonly string[]): Promise<Map<string, PlacementTarget[]>> {
  const ids = [...new Set(athleteIds)];
  if (ids.length === 0) return new Map();
  const { data } = await client.from("recruiting_targets").select("id, athlete_id, status, schools(name)").eq("org_id", orgId).eq("status", "Committed").in("athlete_id", ids);
  return committedByAthlete((data ?? []) as CommittedTargetRow[]);
}

// One athlete's effective status. The row needs status, recruit_type and
// first_full_time_enrollment.
export async function statusOf(client: Client, orgId: string, athlete: StatusRow & { id: string }): Promise<string> {
  const committed = await loadCommittedTargets(client, orgId, [athlete.id]);
  return effectiveStatus(placementAthlete(athlete), committed.get(athlete.id) ?? []);
}
