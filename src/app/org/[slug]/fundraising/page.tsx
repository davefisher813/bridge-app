// Fundraising for one org, for one fiscal year.
//
// Gated on orgs.modules.donor_fundraising, which is off by default, so
// Elite Squad never sees any of this. The gate is checked in the server
// actions too: a page that does not render is not the same thing as an
// endpoint that cannot be called.
//
// Two rules the screen keeps, both from src/lib/fundraising/rollup.ts,
// and both of which make a board report quietly wrong if they slip:
//
//   - A pledge is never inside a total, only beside it.
//   - An in-kind gift is support, never cash.
//
// Calm redesign (Dave's Dec 16, 2026 order): the old page stacked eight
// sections (two stat rows, a Card per year, a Card-with-Meter per
// category, In Kind, embedded campaign cards, a Supporters note, and a
// Records list) all visible at once. Every figure is unchanged; Campaigns,
// Donors, Grants and Budget already have their own pages, so they are
// quiet nav rows here, not repeated in full. By Year and By Category stay
// on this page (nowhere else shows them) as plain rows instead of Cards
// with progress bars.

import { supporterCounts, supportersLine } from "@/lib/counts/attention";
import { orgToday } from "@/lib/datetime/today";
import { notFound } from "next/navigation";
import { getOrgBySlug } from "@/lib/org/membership";
import { requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/server";
import { Body, Chevron, EmptyState, LinkButton, Notice, Row, Screen, Section, Stack, Stat, StatRow } from "@/components/kit";
import { formatMoney, formatMoneyShort, resolveYearBudgetCents, summarize, yearlyRollup, percentOf, pledgesPromisedIn } from "@/lib/fundraising/rollup";
import { toBudgetLines, toGifts, toPledges, type BudgetRow, type GiftRow, type PledgeRow } from "@/lib/data/fundraisingAdapters";

export const dynamic = "force-dynamic";

export default async function FundraisingPage({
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
  // Not a 403: an org without the module has no fundraising screen at
  // all, the same way it has no board-governance screen.
  if (!org.modules.donor_fundraising) notFound();

  const user = await requireRole(org.id, STAFF_ROLES);
  const canEdit = (STAFF_ROLES as string[]).includes(user.role);

  const today = orgToday();
  const currentYear = Number(today.slice(0, 4));
  const fiscalYear = Number(year) || currentYear;

  const supabase = await createClient();
  const [{ data: giftRows }, { data: pledgeRows }, { data: budgetRows }, { count: campaignCount }, { data: donorIdRows }] = await Promise.all([
    supabase
      .from("gifts")
      .select("id, amount, received_on, category, method, donor_id, campaign_id, pledge_id")
      .eq("org_id", org.id),
    supabase.from("pledges").select("id, amount, promised_on, due_on, status, donor_id, campaign_id").eq("org_id", org.id),
    supabase.from("fundraising_budget").select("fiscal_year, category, amount").eq("org_id", org.id),
    supabase.from("campaigns").select("id", { count: "exact", head: true }).eq("org_id", org.id),
    // The supporters on file, so this screen and Donors count them alike (B10).
    supabase.from("donors").select("id").eq("org_id", org.id).is("deleted_at", null),
  ]);
  // The year's budget as one figure (B4, migration 0081). Before 0081 is on
  // the database the read fails quietly and the category budget stands.
  const { data: yearBudgetRow } = await supabase.from("fundraising_year_budget").select("amount, source_note").eq("org_id", org.id).eq("fiscal_year", fiscalYear).maybeSingle();
  const yearBudget = yearBudgetRow as { amount: number | string; source_note: string | null } | null;

  const gifts = toGifts(giftRows as GiftRow[] | null);
  const pledges = toPledges(pledgeRows as PledgeRow[] | null);
  const budget = toBudgetLines(budgetRows as BudgetRow[] | null);
  const campaigns = campaignCount ?? 0;

  // The year's own pledges: this section is headed by the year, and showed
  // every pledge ever made under all of them (2026-12-22). All Years, below,
  // carries the lot.
  const s = summarize({ gifts, pledges: pledgesPromisedIn(pledges, fiscalYear), budget, fiscalYear, today });
  // Every year at once, and all of them together, so the top of the page
  // cannot read zero while an earlier year holds real money.
  const all = yearlyRollup(gifts, pledges, currentYear);
  const budgetCents = resolveYearBudgetCents(yearBudget?.amount, s.totalBudgetCents);
  const budgetPercent = percentOf(s.totalCashCents, budgetCents);

  if (gifts.length === 0 && pledges.length === 0) {
    return (
      <Screen title="Fundraising">
        {(notice || error) && <Notice tone={error ? "danger" : "success"} title={error ?? notice} />}
        <EmptyState kind="money" title="Nothing Recorded Yet" />
        {canEdit && (
          <Stack>
            <LinkButton href={`/org/${slug}/fundraising/gifts/new`}>Add Gift</LinkButton>
            <LinkButton href={`/org/${slug}/fundraising/campaigns`} variant="secondary">
              Campaigns
            </LinkButton>
            <LinkButton href={`/org/${slug}/fundraising/pledges`} variant="secondary">
              Pledges
            </LinkButton>
            <LinkButton href={`/org/${slug}/fundraising/donors`} variant="secondary">
              Donors
            </LinkButton>
            <LinkButton href={`/org/${slug}/fundraising/budget?year=${fiscalYear}`} variant="secondary">
              Set the Budget
            </LinkButton>
          </Stack>
        )}
      </Screen>
    );
  }

  const supporters = supportersLine(supporterCounts(((donorIdRows ?? []) as { id: string }[]).map((d) => d.id), gifts));

  return (
    <Screen title="Fundraising">
      {(notice || error) && <Notice tone={error ? "danger" : "success"} title={error ?? notice} />}

      <Section label={`${fiscalYear}`} role="neutral">
        <StatRow>
          <Stat value={formatMoneyShort(s.totalCashCents)} label="Raised" href={`/org/${slug}/fundraising/gifts?year=${fiscalYear}`} />
          {budgetCents > 0 && budgetPercent !== null && <Stat value={`${budgetPercent}%`} label="Of Budget" href={`/org/${slug}/fundraising/budget?year=${fiscalYear}`} />}
          {s.outstandingPledgeCents > 0 && <Stat value={formatMoney(s.outstandingPledgeCents)} label="Promised" role="offer" href={`/org/${slug}/fundraising/pledges`} />}
        </StatRow>
        {budgetCents === 0 && <Row title="Budget" meta={`No budget is set for ${fiscalYear}.`} href={canEdit ? `/org/${slug}/fundraising/budget?year=${fiscalYear}` : undefined} trailing={canEdit ? <Chevron /> : undefined} />}
        {yearBudget?.source_note && <Row title="Budget Note" meta={yearBudget.source_note} />}
        {s.overduePledgeCents > 0 && <Row href={`/org/${slug}/fundraising/pledges`} title="Past Due" meta={`${formatMoney(s.overduePledgeCents)} of the promised total`} trailing={<Chevron />} />}

        {s.byCategory.length > 1 &&
          s.byCategory.map((c) => (
            <Row
              key={c.category}
              href={`/org/${slug}/fundraising/gifts?category=${c.category}&year=${fiscalYear}`}
              title={c.label}
              meta={`${formatMoneyShort(c.receivedCents)}${c.budgetCents > 0 ? ` of ${formatMoneyShort(c.budgetCents)}` : ""}${c.inKindCents > 0 ? ` · ${formatMoneyShort(c.inKindCents)} in kind` : ""}`}
              trailing={
                c.percentOfBudget !== null ? (
                  <Body weight="semibold" numeric>
                    {c.percentOfBudget}%
                  </Body>
                ) : (
                  <Chevron />
                )
              }
            />
          ))}

        {s.totalInKindCents > 0 && (
          <Row
            href={`/org/${slug}/fundraising/gifts?method=in_kind&year=${fiscalYear}`}
            title="In Kind"
            meta={`${formatMoney(s.totalInKindCents)} donated in goods and services`}
            trailing={<Chevron />}
          />
        )}
      </Section>

      <Section label="All Years" role="neutral">
        <Row
          href={`/org/${slug}/fundraising/gifts`}
          title="Raised, All Years"
          meta={`${supporters} · ${all.years.length} ${all.years.length === 1 ? "year" : "years"}${all.inKindCents > 0 ? ` · ${formatMoneyShort(all.inKindCents)} in kind` : ""}`}
          trailing={
            <Body weight="semibold" numeric>
              {formatMoneyShort(all.cashCents)}
            </Body>
          }
        />
        {all.promisedCents > 0 && (
          <Row
            href={`/org/${slug}/fundraising/pledges`}
            title="Promised, Not Received"
            meta={`${formatMoney(all.promisedCents)} promised in total`}
            trailing={
              <Body weight="semibold" numeric>
                {formatMoney(all.outstandingPledgeCents)}
              </Body>
            }
          />
        )}
        {all.years.map((y) => (
          <Row
            key={y.year}
            href={`/org/${slug}/fundraising?year=${y.year}`}
            title={String(y.year)}
            meta={y.giftCount === 0 && y.promisedCents === 0 ? undefined : `${y.giftCount} ${y.giftCount === 1 ? "gift" : "gifts"} from ${y.donorCount} ${y.donorCount === 1 ? "supporter" : "supporters"}${y.inKindCents > 0 ? ` · ${formatMoneyShort(y.inKindCents)} in kind` : ""}`}
            trailing={
              y.cashCents > 0 ? (
                <Body weight="semibold" numeric>
                  {formatMoneyShort(y.cashCents)}
                </Body>
              ) : (
                <Chevron />
              )
            }
          />
        ))}
      </Section>

      <Section label="Records" role="neutral">
        <Row
          href={`/org/${slug}/fundraising/campaigns`}
          title="Campaigns"
          meta={campaigns === 0 ? "None yet" : undefined}
          trailing={
            campaigns > 0 ? (
              <Body weight="semibold" numeric>
                {campaigns}
              </Body>
            ) : (
              <Chevron />
            )
          }
        />
        <Row href={`/org/${slug}/fundraising/donors`} title="Donors" trailing={<Chevron />} />
        {canEdit && <Row href={`/org/${slug}/fundraising/grants`} title="Grants" trailing={<Chevron />} />}
        {canEdit && <Row href={`/org/${slug}/fundraising/budget?year=${fiscalYear}`} title="Budget" meta={budgetCents > 0 ? undefined : "Not Set"} trailing={<Chevron />} />}
      </Section>

      {canEdit && (
        <Stack>
          <LinkButton href={`/org/${slug}/fundraising/gifts/new`}>Add Gift</LinkButton>
          <LinkButton href={`/org/${slug}/fundraising/pledges/new`} variant="secondary">
            Add Pledge
          </LinkButton>
        </Stack>
      )}
    </Screen>
  );
}
