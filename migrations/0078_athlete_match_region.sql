-- B1, 2026-11-28 (Dave's B0 pick 3): matching is national, with a
-- per-athlete region setting. One nullable column on athletes: null is
-- National, the default, and scores every school; the five others score
-- only schools whose state falls in that region (src/lib/fit/regions.ts,
-- the one state-to-region mapping). The values are checked here because
-- a region nobody can pick in the app is never a valid setting.
--
-- athletes is already org-scoped with RLS keyed off org_members; a new
-- column inherits those policies, so nothing else changes. Reversible:
-- scripts/down/0078_athlete_match_region_down.sql drops the column.

alter table athletes add column if not exists match_region text
  check (match_region is null or match_region in ('northeast', 'mid_atlantic', 'south', 'midwest', 'west'));

comment on column athletes.match_region is 'Matching region for this athlete. Null is National (every school). B1, 2026-11-28.';
