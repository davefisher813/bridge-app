// Where a state sits, for the matches screen's region filter. Plain
// data, like the rest of the contract: the Census Bureau's four regions
// split into the divisions a family actually talks in ("the Northeast",
// "the Carolinas"). A school's state comes from the shared table; a
// region is derived here and never stored.

export const REGIONS = ["Northeast", "Mid-Atlantic", "Southeast", "Midwest", "South Central", "Mountain", "Pacific"] as const;
export type Region = (typeof REGIONS)[number];

export const REGION_OF_STATE: Record<string, Region> = {
  CT: "Northeast", ME: "Northeast", MA: "Northeast", NH: "Northeast", RI: "Northeast", VT: "Northeast", NY: "Northeast", NJ: "Northeast",
  PA: "Mid-Atlantic", DE: "Mid-Atlantic", MD: "Mid-Atlantic", DC: "Mid-Atlantic", VA: "Mid-Atlantic", WV: "Mid-Atlantic",
  NC: "Southeast", SC: "Southeast", GA: "Southeast", FL: "Southeast", AL: "Southeast", MS: "Southeast", TN: "Southeast", KY: "Southeast",
  OH: "Midwest", MI: "Midwest", IN: "Midwest", IL: "Midwest", WI: "Midwest", MN: "Midwest", IA: "Midwest", MO: "Midwest", ND: "Midwest", SD: "Midwest", NE: "Midwest", KS: "Midwest",
  TX: "South Central", OK: "South Central", AR: "South Central", LA: "South Central",
  MT: "Mountain", ID: "Mountain", WY: "Mountain", CO: "Mountain", NM: "Mountain", AZ: "Mountain", UT: "Mountain", NV: "Mountain",
  WA: "Pacific", OR: "Pacific", CA: "Pacific", AK: "Pacific", HI: "Pacific",
};

export function regionOf(state: string | null | undefined): Region | null {
  if (!state) return null;
  return REGION_OF_STATE[state.trim().toUpperCase()] ?? null;
}

// A school's state. 516 of the 638 school rows (checked 2026-11-28) carry
// no `state` and hold it only inside `location` ("Adrian, MI", or "GA"
// alone), so a region filter that read `state` saw 14 Northeast and
// Mid-Atlantic states and nothing else, which is what made matching
// look Northeast-only. The state is read from `state` first and from
// the end of `location` second, here, once.
export function schoolState(state: string | null | undefined, location?: string | null): string | null {
  const s = state?.trim().toUpperCase();
  // A recorded state always wins, even one outside the US table (a
  // Canadian province): location is only read when state is blank.
  if (s) return s;
  const loc = (location ?? "").trim();
  const m = loc.match(/(?:^|,\s*)([A-Za-z]{2})\.?\s*$/);
  const code = m?.[1]?.toUpperCase();
  return code && REGION_OF_STATE[code] ? code : null;
}

// The per-athlete matching region (B1, 2026-11-28, Dave's B0 pick 3:
// national, with a per-athlete region setting). National is the default
// and scores every school. The other five are groups of the divisions
// above, so there is still one state-to-region mapping (REGION_OF_STATE)
// and this only names which of its divisions each setting takes in.
export const MATCH_REGIONS = ["national", "northeast", "mid_atlantic", "south", "midwest", "west"] as const;
export type MatchRegion = (typeof MATCH_REGIONS)[number];

export const MATCH_REGION_LABEL: Record<MatchRegion, string> = {
  national: "National",
  northeast: "Northeast",
  mid_atlantic: "Mid-Atlantic",
  south: "South",
  midwest: "Midwest",
  west: "West",
};

const MATCH_REGION_DIVISIONS: Record<Exclude<MatchRegion, "national">, Region[]> = {
  northeast: ["Northeast"],
  mid_atlantic: ["Mid-Atlantic"],
  south: ["Southeast", "South Central"],
  midwest: ["Midwest"],
  west: ["Mountain", "Pacific"],
};

export function parseMatchRegion(v: unknown): MatchRegion {
  return typeof v === "string" && (MATCH_REGIONS as readonly string[]).includes(v) ? (v as MatchRegion) : "national";
}

// True when a school with this state is inside the athlete's region. A
// school whose state cannot be read is inside National only: it is never
// guessed into a region.
export function inMatchRegion(region: MatchRegion, state: string | null | undefined): boolean {
  if (region === "national") return true;
  const r = regionOf(state);
  return !!r && MATCH_REGION_DIVISIONS[region].includes(r);
}

// The states a setting takes in, for the screen that names it.
export function statesInMatchRegion(region: MatchRegion): string[] {
  if (region === "national") return Object.keys(REGION_OF_STATE).sort();
  return Object.entries(REGION_OF_STATE)
    .filter(([, r]) => MATCH_REGION_DIVISIONS[region].includes(r))
    .map(([s]) => s)
    .sort();
}
