// One spelling per conference (B2, 2026-11-28, audit Finding 7). The
// directory carried the same conference under two names ("America East"
// and "America East Conference"), so the Conference filter listed it
// twice and a filter on one spelling hid the schools filed under the
// other. The data was cleaned to the names on the right on 2026-11-28;
// this map keeps a save or an import from bringing the other spelling
// back. A conference with no second spelling on file is left as typed.

export const CONFERENCE_ALIASES: Record<string, string> = {
  "america east conference": "America East",
  "atlantic 10 conference": "Atlantic 10",
  "little east conference": "Little East",
  "mountain east conference": "Mountain East",
  "the ivy league": "Ivy League",
  njac: "New Jersey Athletic Conference",
  psac: "Pennsylvania State Athletic Conference",
  nec: "Northeast Conference",
  "mac freedom": "Middle Atlantic Conference Freedom",
  // The MAAC renamed itself on July 1, 2026. Nine schools were filed under
  // the old name and three under the new one until 2026-12-22.
  maac: "Metro Conference",
  "metro atlantic athletic conference": "Metro Conference",
  "the metro conference": "Metro Conference",
  newmac: "New England Women's and Men's Athletic Conference",
};

export function canonicalConference(c: string | null | undefined): string | null {
  const t = (c ?? "").trim().replace(/\s+/g, " ");
  if (!t) return null;
  return CONFERENCE_ALIASES[t.toLowerCase()] ?? t;
}
