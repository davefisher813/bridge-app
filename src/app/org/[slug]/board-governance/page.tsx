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
import { toPledges, type PledgeRow } from "@/lib/data/fundraisingAdapters";
import { notFound } from "next/navigation";
import { YearSwitch } from "@/components/YearSwitch";
import { getOrgBySlug } from "@/lib/org/membership";
import { requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { AddButton, Body, Card, Chevron, EmptyState, Label, LinkButton, Meter, Notice, Row, Screen, Section, Stack, Stat, StatRow } from "@/components/kit";
import { Note } from "@/components/EligibilityVerdict";
import { formatMoneyShort } from "@/lib/fundraising/rollup";
import { BOARD_KIND_LABEL } from "@/lib/governance/giveGet";
import { loadGovernance } from "@/lib/data/governanceView";
import { createClient } from "@/lib/supabase/server";
import { orgToday } from "@/lib/datetime/today";
import { longDate } from "@/lib/copy/dates";

export const dynamic = "force-dynamic";

// Never red. A board behind on its give/get is behind, not broken, and
// the locked catalog keeps red for the primary action.
function roleFor(percent: number | null): "committed" | "offer" | "target" {
  if (percent === null) return "target";
  return percent >= 75 ? "committed" : "offer";
}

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
  // (B4, 2026-11-28): one source, no second copy to drift.
  const { data: pledgeRows } = await supabase.from("pledges").select("id, amount, promised_on, due_on, status, donor_id, campaign_id").eq("org_id", org.id);
  const committedCents = committedFromPledges(toPledges(pledgeRows as PledgeRow[] | null));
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
            <Stat value={formatMoneyShort(totals.committed)} label="Committed" role="contact" kind="money" href={`/org/${slug}/fundraising/pledges`} />
            <Stat value={formatMoneyShort(totals.raised)} label="Delivered" role={roleFor(overallPercent)} kind="check" href={`/org/${slug}/board-governance/members${yq}`} />
          </StatRow>

          <Note title={overallPercent === null ? "No Commitments Set" : `${overallPercent}% delivered`}>
            Across {totals.seats} active {totals.seats === 1 ? "seat" : "seats"}, {totals.meeting} of {totals.seats} fully met.
          </Note>

          <Section label="Boards" count={view.boards.length} role="committed" kind="governance">
            {view.boards.map((b) => {
              const s = view.summaryByBoard.get(b.id)!;
              const role = roleFor(s.percent);
              return (
                <Card key={b.id} href={`/org/${slug}/board-governance/${b.id}${yq}`}>
                  <Stack gap={2}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <Body weight="bold" truncate>
                          {b.name}
                        </Body>
                        <Label>
                          {formatMoneyShort(b.giveGetCents)} give/get &middot; {s.seatsFilled} of {b.maxSeats} seats
                        </Label>
                      </div>
                      <Body weight="bold" numeric>
                        {s.percent === null ? "No Target" : `${s.percent}%`}
                      </Body>
                    </div>
                    {s.belowMinimum && (
                      <Label>
                        Below the floor of {b.minSeats} {b.minSeats === 1 ? "seat" : "seats"} for {BOARD_KIND_LABEL[b.kind].toLowerCase()}.
                      </Label>
                    )}
                    <Meter parts={[{ role, fraction: (s.percent ?? 0) / 100 }]} />
                  </Stack>
                </Card>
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
