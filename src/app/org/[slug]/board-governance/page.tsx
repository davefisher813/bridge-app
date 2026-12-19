// Every board, and how close each is to the commitment its seats carry.
//
// Gated on orgs.modules.board_governance, off by default, so Elite Squad
// never sees any of it. The gate is checked in the actions too.
//
// The structure is Bridge's own: five tiers with a give/get amount each,
// sport boards starting at three seats and growing to five. See
// src/lib/governance/giveGet.ts for the rules, all of which are about
// not misleading a board chair.

import { committedFromPledges } from "@/lib/fundraising/rollup";
import { notFound } from "next/navigation";
import { YearSwitch } from "@/components/YearSwitch";
import { getOrgBySlug } from "@/lib/org/membership";
import { requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { AddButton, Body, Chevron, EmptyState, LinkButton, Notice, Row, Screen, Section, Stat, StatRow } from "@/components/kit";
import { Note } from "@/components/EligibilityVerdict";
import { formatMoneyShort } from "@/lib/fundraising/rollup";
import { BOARD_KIND_LABEL } from "@/lib/governance/giveGet";
import { loadGovernance } from "@/lib/data/governanceView";
import { createClient } from "@/lib/supabase/server";
import { orgToday } from "@/lib/datetime/today";
import { longDate } from "@/lib/copy/dates";

export const dynamic = "force-dynamic";

// Calm redesign (Dave's Dec 16, 2026 order): each board used to be a
// Card with a progress Meter; now it is a quiet row with the same
// percent as plain text, so a page of many boards reads as a list, not
// a stack of bars. Never red either way. A board behind on its give/get
// is behind, not broken, and the locked catalog keeps red for the
// primary action.

export default async function BoardGovernancePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ year?: string; notice?: string; error?: string }>;
}) {
  const { slug } = await params;
  const { year, notice, error } = await searchParams;
  const org = await getOrgBySlug(slug);
  if (!org) notFound();
  if (!org.modules.board_governance) notFound();

  const user = await requireRole(org.id, STAFF_ROLES);
  const canEdit = (STAFF_ROLES as string[]).includes(user.role);

  const currentYear = Number(orgToday().slice(0, 4));
  const fiscalYear = Number(year) || currentYear;
  // The year rides along on every link inside give/get, so a chair
  // looking at last year stays in last year.
  const yq = fiscalYear === currentYear ? "" : `?year=${fiscalYear}`;
  const view = await loadGovernance(org.id, fiscalYear);
  // The next meeting, for the way into Meetings (migration 0050).
  const supabase = await createClient();
  const { data: nextRows } = await supabase.from("board_meetings").select("title, meets_on").eq("org_id", org.id).gte("meets_on", orgToday()).order("meets_on", { ascending: true }).limit(1);
  const next = ((nextRows ?? []) as { title: string; meets_on: string }[])[0];
  const meetingsRow = (
    <Row href={`/org/${slug}/board-governance/meetings`} kind="board" role="place" title="Meetings" meta={next ? `Next: ${next.title}, ${longDate(next.meets_on)}` : undefined} trailing={<Chevron />} wrap />
  );

  // Committed is the pledges on file, the same figure Fundraising shows
  // (B4, 2026-11-28): one source, no second copy to drift. Scoped to the
  // fiscal year the same way giveGetProgress scopes a seat's own pledges
  // (promised_on inside the period, view.pledges is already the org's
  // full unscoped set loadGovernance fetched), so it reads for the year
  // this page says it's showing, the same year "Delivered" is already
  // scoped to. Found 2026-12-19: before this, Committed summed every
  // pledge ever made org-wide, so a year fully met at 100% read as "48%
  // delivered" the moment a later year's pledges existed.
  const yearPledges = view.pledges.filter((p) => p.promisedOn >= view.periodStart && p.promisedOn <= view.periodEnd);
  const committedCents = committedFromPledges(yearPledges);
  const totals = view.boards.reduce(
    (acc, b) => {
      const s = view.summaryByBoard.get(b.id);
      if (!s) return acc;
      return {
        committed: acc.committed + s.committedCents,
        raised: acc.raised + s.raisedCents,
        seats: acc.seats + s.seatsFilled,
        meeting: acc.meeting + s.membersMeeting,
      };
    },
    { committed: 0, raised: 0, seats: 0, meeting: 0 },
  );
  totals.committed = committedCents;
  const overallPercent = totals.committed > 0 ? Math.round((totals.raised / totals.committed) * 100) : null;

  return (
    <Screen
      title="Boards" lede={`${fiscalYear}`}
      action={canEdit && view.boards.length > 0 ? <AddButton href={`/org/${slug}/board-governance/new`} label="Add" /> : undefined}
    >
      {(notice || error) && <Notice tone={error ? "danger" : "success"} title={error ?? notice} />}
      <YearSwitch year={fiscalYear} current={currentYear} hrefFor={(y) => `/org/${slug}/board-governance${y === currentYear ? "" : `?year=${y}`}`} />
      {meetingsRow}
      {view.boards.length === 0 ? (
        <>
          <EmptyState kind="governance" title="No Boards Yet" action={canEdit && <LinkButton href={`/org/${slug}/board-governance/new`}>Add the First Board</LinkButton>}
          />
        </>
      ) : (
        <>
          <StatRow>
            <Stat value={formatMoneyShort(totals.committed)} label="Committed" href={`/org/${slug}/fundraising/pledges`} />
            <Stat value={formatMoneyShort(totals.raised)} label="Delivered" href={`/org/${slug}/board-governance/members${yq}`} />
          </StatRow>

          <Note title={overallPercent === null ? "No Commitments Set" : `${overallPercent}% delivered`}>
            Across {totals.seats} active {totals.seats === 1 ? "seat" : "seats"}, {totals.meeting} of {totals.seats} fully met.
          </Note>

          <Section label="Boards" count={view.boards.length} role="neutral">
            {view.boards.map((b) => {
              const s = view.summaryByBoard.get(b.id)!;
              return (
                <Row
                  key={b.id}
                  href={`/org/${slug}/board-governance/${b.id}${yq}`}
                  title={b.name}
                  meta={`${formatMoneyShort(b.giveGetCents)} give/get · ${s.seatsFilled} of ${b.maxSeats} seats${s.belowMinimum ? ` · below the floor of ${b.minSeats} ${b.minSeats === 1 ? "seat" : "seats"} for ${BOARD_KIND_LABEL[b.kind].toLowerCase()}` : ""}`}
                  trailing={
                    <Body weight="semibold" numeric>
                      {s.percent === null ? "No Target" : `${s.percent}%`}
                    </Body>
                  }
                  wrap
                />
              );
            })}
          </Section>

          {/* Organized by board above, and by who is behind here. The
              second is the question a chair asks first, and answering it
              from the board list means opening every board in turn. */}
          <LinkButton href={`/org/${slug}/board-governance/members${yq}`} variant="secondary">
            Every Seat
          </LinkButton>
        </>
      )}
    </Screen>
  );
}
