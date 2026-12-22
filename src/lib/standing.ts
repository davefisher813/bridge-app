import { orgToday } from "@/lib/datetime/today";
import { RECRUIT_TYPES } from "@/lib/validation/athlete";

// What level an athlete is at: in high school, out of it, in college,
// done with college, or in the transfer portal.
//
// Dave, 2026-12-22: "the app says some guys are in high school who are
// in college." Three screens and the export each printed the recruit
// type, which is how an athlete was recruited when they were added and
// never changes when they enroll, so everyone recruited out of high
// school read High School for good. The level is worked out here and
// nowhere else, from three facts in this order: the status every screen
// reads (effectiveStatus in src/lib/placement.ts), the recruit type, and
// the class year. Held by src/laws/standingLaws.test.ts.

export const RECRUIT_TYPE_LABEL: Record<string, string> = Object.fromEntries(RECRUIT_TYPES.map((r) => [r.value, r.label]));

export interface LevelFacts {
  recruitType: string;
  gradYear: number | null;
}

// A high school class leaves on June 30 of its year: the same July 1
// school year src/lib/fit/transfer.ts uses.
export function leftHighSchool(gradYear: number | null, today: string = orgToday()): boolean {
  return gradYear !== null && today.slice(0, 10) >= `${gradYear}-07-01`;
}

// `status` is the effective status, never the raw column.
export function levelOf(a: LevelFacts, status: string, today: string = orgToday()): string {
  if (status === "Drafted") return "Drafted";
  if (status === "Graduated") return "College Graduate";
  if (status === "Enrolled") return "College";
  if (a.recruitType !== "hs") return RECRUIT_TYPE_LABEL[a.recruitType] ?? a.recruitType;
  return leftHighSchool(a.gradYear, today) ? "High School Graduate" : "High School";
}

// The class year on file is always the high school class. It is said
// outright once they are past high school, so "Class of 2022" never sits
// beside a college as if it were the college class.
export function classLine(a: LevelFacts, status: string, today: string = orgToday()): string | null {
  if (a.gradYear === null) return null;
  return levelOf(a, status, today) === "High School" ? `Class of ${a.gradYear}` : `High School Class of ${a.gradYear}`;
}

// The stored graduation year, if the athlete's detail has one.
export function gradYearOf(detail: unknown): number | null {
  const v = (detail as { gradYear?: unknown } | null | undefined)?.gradYear;
  return typeof v === "number" && Number.isInteger(v) ? v : null;
}
