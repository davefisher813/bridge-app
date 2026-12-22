import { loadFamilyTargets } from "@/lib/data/familyReads";
import { isMatchTag } from "@/lib/fit/bands";
import { closedSentence, committedByAthlete, effectiveStatus, isScoredStatus, placementAthlete } from "@/lib/placement";
import { notFound } from "next/navigation";
import { getOrgBySlug } from "@/lib/org/membership";
import { createClient } from "@/lib/supabase/server";
import { requireFamily, requireFamilyAthlete } from "@/lib/data/family";
import { loadFitsForAthlete } from "@/lib/data/fits";
import { parseFitSort, partialLabelFor, rankFits } from "@/lib/fit/rank";
import { StatusPill } from "@/components/StatusPill";
import { SearchField } from "@/components/SearchField";
import { MatchSort } from "@/components/MatchSort";
import { PROGRAM_TIERS } from "@/lib/fit/contract";
import type { FitTag } from "@/lib/fit/types";
import { Body, EmptyState, Label, LinkButton, Notice, Row, Score, Screen, Section, Stack } from "@/components/kit";
import { readAll } from "@/lib/data/readAll";

export const dynamic = "force-dynamic";

// Every school on file, ranked for one athlete, as the family reads it.
// Same stored rows the staff screen reads, the same ranking rule
// (src/lib/fit/rank.ts: fully scored first, then partial, each by score),
// the same search and sort, no filters and no Add Target: each row opens
// the full reasoning. Every link stays under /family/.

const TAG_TONE: Record<FitTag, "committed" | "ink" | "muted" | "danger"> = {
  Safety: "committed",
  Target: "ink",
  "Not a Match": "muted",
  Reach: "muted",
  Conflict: "danger",
  Unknown: "muted",
};

interface SchoolFacts {
  id: string;
  state: string | null;
  program_tier: string | null;
  sports_sponsored: string[] | null;
}

function pick(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.trim() ? s.trim() : undefined;
}

export default async function FamilyMatchesPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug, id } = await params;
  const sp = searchParams ? await searchParams : {};
  const org = await getOrgBySlug(slug);
  if (!org) notFound();
  const user = await requireFamily(org.id);
  const { athlete } = await requireFamilyAthlete(org.id, user.id, id);
  const here = `/org/${slug}/family/${id}`;

  const supabase = await createClient();
  const targetRows = await loadFamilyTargets(supabase, org.id, [id]);
  const status = effectiveStatus(placementAthlete(athlete), committedByAthlete(targetRows.map((t) => ({ ...t, athlete_id: id }))).get(id) ?? []);
  if (!isScoredStatus(status)) {
    // Only an athlete who is actively recruiting is scored. Placed or
    // inactive, there is nothing to rank against. Dave, 2026-09-26.
    return (
      <Screen title={athlete.name} back={{ href: here, label: "Back" }}>
        <EmptyState kind="target" title={status} action={<LinkButton href={here}>Back to {athlete.name}</LinkButton>}>
          {closedSentence(status, athlete.name)}
        </EmptyState>
      </Screen>
    );
  }

  const [fits, { data: schoolRows }] = await Promise.all([
    loadFitsForAthlete(supabase, org.id, id),
    readAll((from, to) => supabase.from("schools").select("id, state, program_tier, sports_sponsored").order("id").range(from, to)),
  ]);

  const facts = new Map(((schoolRows ?? []) as SchoolFacts[]).map((s) => [s.id, s]));
  const targetBySchool = new Map(((targetRows ?? []) as { id: string; school_id: string; status: string }[]).map((t) => [t.school_id, t]));
  const sport = athlete.sport.toLowerCase();
  const sponsors = (s: SchoolFacts | undefined) => {
    const list = (s?.sports_sponsored ?? []).map((x) => x.toLowerCase());
    return list.length === 0 || list.includes(sport);
  };
  // Matches only: Reach or better, no veto (B1 bands, 2026-11-28).
  const all = fits.filter((f) => sponsors(facts.get(f.school_id)) && isMatchTag(f.tag));

  // Search by school name and the sort both live in the address. The
  // rows are ranked here, after the search, so the order is the helper's
  // whatever the database returned them in.
  const q = pick(sp.q);
  const sort = parseFitSort(sp.sort);
  const term = q?.toLowerCase();
  const found = term ? all.filter((f) => f.school.name.toLowerCase().includes(term)) : all;
  const ranked = rankFits(found, sort);
  const tierLabel = (key: string | null | undefined) => PROGRAM_TIERS.find((t) => t.key === key)?.label;

  const matchRow = (f: (typeof fits)[number], dim: boolean) => {
    const s = facts.get(f.school_id);
    const target = targetBySchool.get(f.school_id);
    // Where a full score says its first reason, a partial one says what
    // it is in plain words ("Partial · 1 of 3 scored"). The division
    // stays the lead fact so the two kinds of row read the same way.
    const detail = [f.school.division, s?.state, tierLabel(s?.program_tier)].filter(Boolean).join(" · ");
    const line = dim ? (f.warnings[0] ?? f.reasons[0] ?? "Blocked") : f.partial ? partialLabelFor(f) : (f.reasons[0] ?? f.warnings[0] ?? "");
    const meta = `${detail} · ${line}`;
    return (
      <Stack key={f.school_id} gap={2}>
        <Row
          href={`${here}/matches/${f.school_id}`}
          kind="school"
          role={dim ? "danger" : f.tag === "Safety" ? "committed" : "place"}
          title={dim ? <Body tone="muted" weight="semibold">{f.school.name}</Body> : f.school.name}
          meta={meta}
          wrap
          trailing={
            <>
              <Score score={f.score} />
              <Label tone={TAG_TONE[f.tag as FitTag] ?? "muted"}>{f.tag}</Label>
            </>
          }
        />
        {target && (
          <div className="flex items-center justify-between gap-3">
            <StatusPill status={target.status} />
            <Label>On the list</Label>
          </div>
        )}
      </Stack>
    );
  };

  return (
    <Screen title="Matches" back={{ href: here, label: athlete.name }} lede={`${all.length} ${all.length === 1 ? "match" : "matches"} for ${athlete.name}${term ? ` · ${found.length} ${found.length === 1 ? "matches" : "match"} the search` : ""}`}>
      {all.length === 0 ? (
        <EmptyState kind="target" title="No Matches Yet" />
      ) : (
        <>
          {/* Stacked, not side by side: a search box with its button and
              a select do not share 320px. */}
          <Stack gap={3}>
            <SearchField initial={q ?? ""} label="Search" placeholder="School name" />
            <MatchSort value={sort} />
          </Stack>

          <Section label="Ranked" count={ranked.length} role="place" kind="target">
            {ranked.length === 0 ? (
              <EmptyState kind="target" title="No School Matches" />
            ) : (
              ranked.map((f) => matchRow(f, false))
            )}
          </Section>

          {ranked.some((f) => f.partial) && (
            <Notice tone="info" title="Some Scores Are Partial">
              A dimension with nothing on file is left out and the rest are reweighted. The score fills in once the missing numbers are logged.
            </Notice>
          )}

        </>
      )}
    </Screen>
  );
}
