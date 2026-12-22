// One school, many names (Dec 4, 2026 finish order, item 1). A student's
// list says "Columbia University", "University of Connecticut" or "St.
// John's University"; the directory keeps "Columbia", "UConn" and "St.
// John's". This decides which school on file a name means, in one place.
//
// The order, safest first:
//   1. the exact name (ignoring case and spacing);
//   2. a known other name for the name on file (the acronyms the
//      directory uses, a common short form, a former name), only when
//      that school is on file;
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

// The directory files some schools under a longer name than anyone writes
// ("University of Texas at Austin"), and one under a new name (the
// University of New Orleans became LSU New Orleans on July 1, 2026). A
// list that uses the common or the old name means that one school, so it
// must not come back as not on file and be added a second time. Only names
// with one possible owner belong here: "USC" is claimed by two states and
// is left out on purpose. Checked against the directory 2026-12-22.
export const OTHER_NAMES: Record<string, string> = {
  "university of new orleans": "LSU New Orleans",
  "university of texas": "University of Texas at Austin",
  "university of arkansas": "University of Arkansas, Fayetteville",
  "university of south carolina": "University of South Carolina, Columbia",
  "university of missouri": "University of Missouri, Columbia",
  "university of tennessee": "University of Tennessee, Knoxville",
  "university of north carolina": "University of North Carolina, Chapel Hill",
  "university of illinois": "University of Illinois Urbana-Champaign",
  "university of minnesota": "University of Minnesota, Twin Cities",
  "university of nebraska": "University of Nebraska, Lincoln",
  "university of maryland": "University of Maryland, College Park",
  "university of massachusetts": "University of Massachusetts, Amherst",
  "umass amherst": "University of Massachusetts, Amherst",
  "university of hawaii": "University of Hawaii, Manoa",
  "university of pennsylvania": "Penn",
  "university of miami": "University of Miami (Florida)",
  "miami university": "Miami University (Ohio)",
  "indiana university": "Indiana University, Bloomington",
  "rutgers university": "Rutgers, The State Univ. of New Jersey, New Brunswick",
  rutgers: "Rutgers, The State Univ. of New Jersey, New Brunswick",
  "penn state": "Pennsylvania State University",
  "penn state university": "Pennsylvania State University",
  "virginia tech": "Virginia Polytechnic Institute and State University",
  "georgia tech": "Georgia Institute of Technology",
  "ole miss": "University of Mississippi",
  "cal poly": "California Polytechnic State University",
  "fresno state": "California State University, Fresno",
  "sacramento state": "California State University, Sacramento",
  "cal state fullerton": "California State University, Fullerton",
  "cal state northridge": "California State University, Northridge",
  "uc berkeley": "University of California, Berkeley",
  "uc davis": "University of California, Davis",
  "uc irvine": "University of California, Irvine",
  "uc riverside": "University of California, Riverside",
  "uc san diego": "University of California, San Diego",
  "uc santa barbara": "University of California, Santa Barbara",
  lsu: "Louisiana State University",
  ucla: "University of California, Los Angeles",
  tcu: "Texas Christian University",
  byu: "Brigham Young University",
  ucf: "University of Central Florida",
  uab: "University of Alabama at Birmingham",
  unlv: "University of Nevada, Las Vegas",
  utsa: "University of Texas at San Antonio",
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
    const official = OFFICIAL_NAMES[exactKey(name)] ?? OTHER_NAMES[exactKey(name)];
    const viaOfficial = official ? (byExact.get(exactKey(official)) ?? []) : [];
    if (viaOfficial.length === 1) return { school: viaOfficial[0]!, how: "official" };
    const core = coreKey(name);
    const viaCore = core ? (byCore.get(core) ?? []) : [];
    if (viaCore.length === 1) return { school: viaCore[0]!, how: "core" };
    if (viaCore.length > 1) return { school: null, reason: "ambiguous", candidates: viaCore };
    return { school: null, reason: "none", candidates: [] };
  };
}
