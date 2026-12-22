"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Grid2, SelectField, Stack, TextLink } from "@/components/kit";

// The filters on the matches screen. docs/MATCHING_CONTRACT.md section
// 2: division, region, state, conference, major, cost ceiling,
// scholarship type, playing-time outlook, none on by default. Every
// change goes to the URL, so a filtered list can be shared and the
// server renders it. Whatever else is in the address stays there: the
// search (?q=), the sort (?sort=) and how many rows are shown (?show=)
// are never cleared by a filter, the same rule SchoolFilters follows.
// Until 2026-09-27 this rebuilt the address from its own values only
// and silently reset all three.

const KEYS = ["division", "region", "state", "conference", "major", "cost", "aid", "outlook"] as const;

export interface MatchFilterValues {
  division?: string;
  region?: string;
  state?: string;
  conference?: string;
  major?: string;
  cost?: string;
  aid?: string;
  outlook?: string;
}

export interface MatchFilterOptions {
  divisions: string[];
  regions: string[];
  states: string[];
  conferences: string[];
  majors: string[];
  outlooks: string[];
}

export const COST_CEILINGS = [20000, 30000, 40000, 50000, 60000, 75000];
export const AID_TYPES: { value: string; label: string }[] = [
  { value: "full", label: "Full Scholarships" },
  { value: "partial", label: "Partial Scholarships" },
  { value: "none", label: "No Athletic Aid" },
];
export const OUTLOOK_OPTIONS: { value: string; label: string }[] = [
  { value: "realistic", label: "Realistic" },
  { value: "competitive", label: "Competitive" },
  { value: "difficult", label: "Difficult" },
];

export function MatchFilters({ values, options }: { values: MatchFilterValues; options: MatchFilterOptions }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const set = (key: keyof MatchFilterValues, value: string) => {
    const next = new URLSearchParams(params?.toString() ?? "");
    if (value) next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  };

  const active = KEYS.some((k) => !!values[k]);
  // Clearing the filters keeps the search and the sort.
  const clearHref = (() => {
    const next = new URLSearchParams(params?.toString() ?? "");
    for (const k of KEYS) next.delete(k);
    const qs = next.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  })();

  return (
    <Stack gap={3}>
      <Grid2>
        <SelectField name="division" label="Division" value={values.division ?? ""} onChange={(e) => set("division", e.target.value)}>
          <option value="">Any Division</option>
          {options.divisions.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </SelectField>
        <SelectField name="region" label="Region" value={values.region ?? ""} onChange={(e) => set("region", e.target.value)}>
          <option value="">Any Region</option>
          {options.regions.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </SelectField>
        <SelectField name="state" label="State" value={values.state ?? ""} onChange={(e) => set("state", e.target.value)}>
          <option value="">Any State</option>
          {options.states.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </SelectField>
      </Grid2>
      <Grid2>
        <SelectField name="conference" label="Conference" value={values.conference ?? ""} onChange={(e) => set("conference", e.target.value)}>
          <option value="">Any Conference</option>
          {options.conferences.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </SelectField>
        {/* Only when the schools on file list majors (B2, 2026-11-28). */}
        {options.majors.length > 0 && (
          <SelectField name="major" label="Major" value={values.major ?? ""} onChange={(e) => set("major", e.target.value)}>
            <option value="">Any Major</option>
            {options.majors.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </SelectField>
        )}
      </Grid2>
      <Grid2>
        <SelectField name="cost" label="Cost Ceiling" hint="Cost of attendance before aid." value={values.cost ?? ""} onChange={(e) => set("cost", e.target.value)}>
          <option value="">Any Cost</option>
          {COST_CEILINGS.map((c) => (
            <option key={c} value={String(c)}>
              {`Under $${(c / 1000).toFixed(0)}k`}
            </option>
          ))}
        </SelectField>
        <SelectField name="aid" label="Scholarship Type" value={values.aid ?? ""} onChange={(e) => set("aid", e.target.value)}>
          <option value="">Any Type</option>
          {AID_TYPES.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </SelectField>
      </Grid2>
      {/* Only the outlooks the schools on file carry, the Major rule. */}
      {options.outlooks.length > 0 && (
        <SelectField name="outlook" label="Playing Time" value={values.outlook ?? ""} onChange={(e) => set("outlook", e.target.value)}>
          <option value="">Any Outlook</option>
          {OUTLOOK_OPTIONS.filter((o) => options.outlooks.includes(o.value)).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </SelectField>
      )}
      {active && <TextLink href={clearHref}>Clear Filters</TextLink>}
    </Stack>
  );
}
