// One school, many names (Dec 4, 2026 finish order, item 1). A student's
// list says "Columbia University", "University of Connecticut" or "St.
// John's University"; the directory keeps "Columbia", "UConn" and "St.
// John's". This decides which school on file a name means, in one place.
//
// The order, safest first:
//   1. the exact name (ignoring case and spacing);
//   2. a known official name for a short name on file (the acronyms the
//      directory uses), only when that short name is on file;
//   3. the name without its generic words ("University", "College of the",
//      "Saint" read as "St."), only when it points to exactly one school.
// Anything that points to two schools is never guessed: the caller says so.
//
// Pure: names in, a school or a reason out.

export interface NamedSchool {
  id: string;
  name: string;
  division: string | null;
}

// Official names for the short names the directory keeps (checked on
// production 2026-12-05: every short name below is a school on file).
export const OFFICIAL_NAMES: Record<string, string> = {
  "university of connecticut": "UConn",
  "long island university": "LIU",
  "central connecticut state university": "CCSU",
  "central connecticut state": "CCSU",
  "fairleigh dickinson university": "FDU",
  "massachusetts institute of technology": "MIT",
  "new jersey institute of technology": "NJIT",
  "rochester institute of technology": "RIT",
  "rensselaer polytechnic institute": "RPI",
  "southern new hampshire university": "SNHU",
  "the college of new jersey": "TCNJ",
  "college of new jersey": "TCNJ",
  "worcester polytechnic institute": "WPI",
};

const exactKey = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

const GENERIC = new Set(["university", "college", "the", "of", "at"]);

// The words that tell one school from another.
export function coreKey(name: string): string {
  return exactKey(name)
    .replace(/&/g, " and ")
    .replace(/[’`]/g, "'")
    .replace(/\bsaint\b/g, "st")
    .replace(/\bst\./g, "st")
    .replace(/[.,]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !GENERIC.has(w))
    .join(" ");
}

export type NameMatch = { school: NamedSchool; how: "exact" | "official" | "core" } | { school: null; reason: "none" | "ambiguous"; candidates: NamedSchool[] };

export function makeSchoolMatcher(schools: readonly NamedSchool[]): (name: string) => NameMatch {
  const byExact = new Map<string, NamedSchool[]>();
  const byCore = new Map<string, NamedSchool[]>();
  for (const s of schools) {
    byExact.set(exactKey(s.name), [...(byExact.get(exactKey(s.name)) ?? []), s]);
    const c = coreKey(s.name);
    if (c) byCore.set(c, [...(byCore.get(c) ?? []), s]);
  }
  return (name: string) => {
    const exact = byExact.get(exactKey(name)) ?? [];
    if (exact.length === 1) return { school: exact[0]!, how: "exact" };
    if (exact.length > 1) return { school: null, reason: "ambiguous", candidates: exact };
    const official = OFFICIAL_NAMES[exactKey(name)];
    const viaOfficial = official ? (byExact.get(exactKey(official)) ?? []) : [];
    if (viaOfficial.length === 1) return { school: viaOfficial[0]!, how: "official" };
    const core = coreKey(name);
    const viaCore = core ? (byCore.get(core) ?? []) : [];
    if (viaCore.length === 1) return { school: viaCore[0]!, how: "core" };
    if (viaCore.length > 1) return { school: null, reason: "ambiguous", candidates: viaCore };
    return { school: null, reason: "none", candidates: [] };
  };
}
