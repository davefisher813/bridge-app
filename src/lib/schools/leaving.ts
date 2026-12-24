// The school a transfer is leaving stays out of their matches (2026-12-23,
// docs/MATCHING_CONTRACT.md). This says which school on file that is.
//
// The id is kept on the athlete when their Current School was picked or
// typed exactly. Older records hold only the name, so the name is read
// through the one school matcher, which never guesses between two schools:
// a name it cannot settle leaves every school in.
//
// Pure: an athlete and a matcher in, a school id or null out.

import type { Athlete } from "@/lib/fit/types";
import type { NameMatch, NamedSchool } from "./names";

export function leavingSchoolId(athlete: Pick<Athlete, "recruitType" | "detail">, schools: ReadonlyMap<string, NamedSchool>, match: (name: string) => NameMatch): string | null {
  const d = athlete.detail;
  if (athlete.recruitType === "hs" || d?.kind !== "transfer") return null;
  if (d.currentSchoolId && schools.has(d.currentSchoolId)) return d.currentSchoolId;
  return d.currentSchool?.trim() ? (match(d.currentSchool).school?.id ?? null) : null;
}
