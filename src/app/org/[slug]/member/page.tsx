import { orgToday } from "@/lib/datetime/today";
import { notFound } from "next/navigation";
import { getOrgBySlug } from "@/lib/org/membership";
import { requireMember } from "@/lib/auth/guard";
import { isPlaced, loadGiving, loadProgram, wentToCollege } from "@/lib/data/member";
import { formatMoneyShort } from "@/lib/fundraising/rollup";
import { Body, Chevron, EmptyState, Row, Screen, Section, Stat, StatRow } from "@/components/kit";
import { SeatCard } from "@/components/SeatCard";

export const dynamic = "force-dynamic";

// Home for a member login (Bridge: Board). The program first, then
// their seat: Dave's pick in the Board Access catalog, 2026-09-21. The
// numbers are the org's; the seat is the one thing about them.
//
// Calm redesign (Dave's Dec 16, 2026 order): The Program and The Year
// used to show a Card or a short inline preview of names inline; both
// are now one quiet nav row each, since /program and /giving already
// show the full detail. Your Seat keeps its SeatCard, the same
// component Giving uses, since it is the one thing about this person
// and nowhere else shows it.

export default async function MemberHomePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const org = await getOrgBySlug(slug);
  if (!org) notFound();
  await requireMember(org.id);
  const base = `/org/${slug}/member`;

  const today = orgToday();
  const fiscalYear = Number(today.slice(0, 4));
  const [program, giving] = await Promise.all([loadProgram(org.id), org.modules.donor_fundraising ? loadGiving(org.id, fiscalYear, today) : Promise.resolve(null)]);

  const committed = program.filter(isPlaced);
  const offers = program.reduce((s, a) => s + a.offers, 0);
  const budgetPercent = giving && giving.summary.totalBudgetCents > 0 ? Math.round((giving.summary.totalCashCents / giving.summary.totalBudgetCents) * 100) : null;
  const seat = org.modules.board_governance ? giving?.seat ?? null : null;

  // An org without the board module has no seat to speak of, so the
  // lede does not promise one.
  const lede = org.modules.board_governance ? `The program, and your seat, for ${fiscalYear}` : "Where every athlete stands";

  return (
    <Screen title={org.name} lede={lede}>
      <StatRow>
        <Stat value={program.length} label="Athletes" role="people" kind="athlete" href={`${base}/program`} />
        <Stat value={committed.filter(wentToCollege).length} label="Committed" role="committed" kind="stage_committed" href={`${base}/program`} />
        <Stat value={offers} label="Offers" role="offer" kind="stage_offer" href={`${base}/program`} />
        {budgetPercent !== null && <Stat value={`${budgetPercent}%`} label="Of Budget" role="high" kind="money" href={`${base}/giving`} />}
      </StatRow>

      <Section label="Where to Look" role="neutral">
        <Row href={`${base}/schools`} title="Schools" trailing={<Chevron />} />
        <Row
          href={`${base}/program`}
          title="The Program"
          meta={program.length === 0 ? "No athletes yet" : `${program.length} ${program.length === 1 ? "athlete" : "athletes"}, each with their stage`}
          trailing={<Chevron />}
        />
        {org.modules.donor_fundraising && giving && (
          <Row
            href={`${base}/giving`}
            title="Giving"
            meta={budgetPercent === null ? "No budget set" : `${budgetPercent}% of the ${formatMoneyShort(giving.summary.totalBudgetCents)} budget`}
            trailing={
              <Body weight="semibold" numeric>
                {formatMoneyShort(giving.summary.totalCashCents)}
              </Body>
            }
          />
        )}
      </Section>

      {org.modules.board_governance && (
        <Section label="Your Seat" role="neutral">
          {seat ? (
            <SeatCard seat={seat} fiscalYear={fiscalYear} href={`${base}/giving`} />
          ) : (
            <EmptyState kind="money" title="No Seat Linked Yet">
              {`Your sign-in is not linked to a board seat. Ask ${org.name} to link it from your seat's page.`}
            </EmptyState>
          )}
        </Section>
      )}
    </Screen>
  );
}
