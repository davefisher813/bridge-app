import { BANDS } from "@/lib/fit/contract";
import { Greeting } from "@/components/Greeting";
import { orgToday } from "@/lib/datetime/today";
import { notFound, redirect } from "next/navigation";
import { getOrgBySlug } from "@/lib/org/membership";
import { getCurrentUser, requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/server";
import { Body, Chevron, Row, Screen, Section, Stat, StatRow } from "@/components/kit";
import { effectiveStatus, isPlacedStatus, placementAthlete, type PlacementTarget } from "@/lib/placement";
import { readAll } from "@/lib/data/readAll";
import { latestByAthlete } from "@/lib/checkins";
import { advisingCounts, isDueForCheckin } from "@/lib/counts/attention";
import { loadStaff } from "@/lib/data/staff";
import { formatMoneyShort, resolveYearBudgetCents, summarize, percentOf } from "@/lib/fundraising/rollup";
import { toBudgetLines, toGifts, toPledges, type BudgetRow, type GiftRow, type PledgeRow } from "@/lib/data/fundraisingAdapters";
import { STRONG_MATCH_DAYS } from "@/lib/fit/contract";
import { loadOrgAssignments, partitionOrgAssignments, todayIso as orgCalendarDay } from "@/lib/data/assignments";

// The Today screen. Minimalist by design (Dave, 2026-12-14 and
// 2026-12-15): one calm summary of what needs attention, as counts, no
// repeated assignment cards and no colour except the one red number
// when something is actually overdue. Nothing that used to be here is
// gone - the athlete breakdown moved to Roster, assignments have their
// own screen, targets have theirs. See docs/DECISIONS.md and
// docs/reports/session-2026-12-15.md. Every number below still comes
// from a real query; nothing here is a placeholder stat.

interface AthleteRow {
  id: string;
  name: string;
  advisor_id: string | null;
  status: string;
  recruit_type: string;
  first_full_time_enrollment: string | null;
  detail: unknown;
  draft_team: string | null;
  draft_round: number | null;
  draft_year: number | null;
}

interface TargetRow {
  id: string;
  status: string;
  athlete_id: string;
  school_id: string;
}

interface StrongFitRow {
  athlete_id: string;
  school_id: string;
  computed_at: string;
}

const OPEN_STATUSES = ["Target", "In Contact", "Visit", "Offer"];

export default async function TodayPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const org = await getOrgBySlug(slug);
  if (!org) notFound();
  // A family login has no Today: their athlete is home (Dave's pick,
  // 2026-09-21). Sent there before the org-wide gate refuses them.
  const who = await getCurrentUser(org.id);
  if (who?.role === "family") redirect(`/org/${slug}/family`);
  // A member (Bridge: Board) has their own home too, since 2026-09-21.
  if (who?.role === "member") redirect(`/org/${slug}/member`);
  const user = await requireRole(org.id, STAFF_ROLES);

  const supabase = await createClient();
  const strongSince = new Date(Date.now() - STRONG_MATCH_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const [{ data: athleteRows }, { data: targets }, { data: strongRows }, { data: checkinRows }, staff, openAssignments, { count: schoolCount }] = await Promise.all([
    supabase.from("athletes").select("id, name, advisor_id, status, recruit_type, first_full_time_enrollment, detail, draft_team, draft_round, draft_year").eq("org_id", org.id).is("deleted_at", null),
    supabase.from("recruiting_targets").select("id, status, athlete_id, school_id").eq("org_id", org.id),
    // Every matching row, page by page: there are thousands, and the first
    // thousand belonged to two athletes.
    readAll((from, to) =>
      supabase
        .from("athlete_school_fits")
        .select("id, athlete_id, school_id, computed_at")
        .eq("org_id", org.id)
        // Target or better by score (B1 bands), never a veto.
        .gte("score", BANDS.target)
        .neq("tag", "Conflict")
        .gte("computed_at", strongSince)
        .order("id")
        .range(from, to),
    ),
    // The check-in log, for who is due, and the staff list, for who
    // still advises someone.
    supabase.from("athlete_checkins").select("athlete_id, occurred_on").eq("org_id", org.id).order("occurred_on", { ascending: false }),
    loadStaff(supabase, org.id),
    // The org's open assignments, for the Submitted and Overdue counts.
    // Admin only (this screen is), and removed athletes are dropped by
    // the loader.
    loadOrgAssignments(supabase, org.id, { openOnly: true }),
    supabase.from("schools").select("id", { count: "exact", head: true }),
  ]);

  // Only queried when the module is on. An org without fundraising does
  // not pay for three queries it will never render, and Elite Squad
  // never touches the tables at all.
  let fundraising: ReturnType<typeof summarize> | null = null;
  if (org.modules.donor_fundraising) {
    const todayIso = orgToday();
    const fiscalYear = Number(todayIso.slice(0, 4));
    const [{ data: giftRows }, { data: pledgeRows }, { data: budgetRows }, { data: yearBudgetRow }] = await Promise.all([
      supabase
        .from("gifts")
        .select("id, amount, received_on, category, method, donor_id, campaign_id, pledge_id")
        .eq("org_id", org.id),
      supabase.from("pledges").select("id, amount, promised_on, due_on, status, donor_id, campaign_id").eq("org_id", org.id),
      supabase.from("fundraising_budget").select("fiscal_year, category, amount").eq("org_id", org.id),
      // The year's one budget figure (B4, migration 0081), the same row
      // Fundraising reads: resolveYearBudgetCents is the one place that
      // decides it wins over the old category lines, so the two screens
      // cannot disagree (2026-12-14 sweep: this query was missing here).
      supabase.from("fundraising_year_budget").select("amount").eq("org_id", org.id).eq("fiscal_year", fiscalYear).maybeSingle(),
    ]);
    const gifts = toGifts(giftRows as GiftRow[] | null);
    const pledges = toPledges(pledgeRows as PledgeRow[] | null);
    // Null rather than a summary of nothing, so the screen shows an
    // empty state instead of a confident "$0 raised".
    if (gifts.length > 0 || pledges.length > 0) {
      fundraising = summarize({
        gifts,
        pledges,
        budget: toBudgetLines(budgetRows as BudgetRow[] | null),
        fiscalYear,
        today: todayIso,
      });
      fundraising = { ...fundraising, totalBudgetCents: resolveYearBudgetCents((yearBudgetRow as { amount: number | string } | null)?.amount, fundraising.totalBudgetCents) };
    }
  }

  // Only athletes still on the roster: a removed athlete's targets stay
  // in the table for the record and leave every count here.
  const onRoster = new Set(((athleteRows ?? []) as AthleteRow[]).map((a) => a.id));
  const rows = ((targets ?? []) as TargetRow[]).filter((r) => onRoster.has(r.athlete_id));

  // Committed targets decide an athlete's effective status (a Committed
  // target places an athlete whose own row still says Active); the
  // school's name plays no part in that decision (src/lib/placement.ts),
  // so it is never fetched here.
  const committedByAthlete = new Map<string, PlacementTarget[]>();
  for (const r of rows.filter((r) => r.status === "Committed")) {
    committedByAthlete.set(r.athlete_id, [...(committedByAthlete.get(r.athlete_id) ?? []), { id: r.id, status: r.status, schoolName: null }]);
  }
  let athleteTotal = 0;
  let activeCount = 0;
  const effectiveById = new Map<string, string>();
  for (const a of (athleteRows ?? []) as AthleteRow[]) {
    const status = effectiveStatus(placementAthlete(a), committedByAthlete.get(a.id) ?? []);
    effectiveById.set(a.id, status);
    if (status === "Active") activeCount += 1;
    athleteTotal += 1;
  }

  // Check-ins due: every athlete with an advisor still on staff who is
  // still being recruited and has had no check-in in time (Stage 3).
  const today = new Date();
  const lastCheckin = latestByAthlete((checkinRows ?? []) as { athlete_id: string; occurred_on: string | null }[]);
  const staffById = new Map(staff.map((s) => [s.id, s]));
  const advised = ((athleteRows ?? []) as AthleteRow[]).filter((a) => a.advisor_id && staffById.has(a.advisor_id));
  const checkinDueCount = advised.filter((a) => isDueForCheckin(effectiveById.get(a.id) ?? a.status, lastCheckin.get(a.id), today)).length;
  // Through the one counts module (B10), the same figure My Athletes and
  // Advisors read, so Today's single number can never drift from theirs.
  const mineCount = advisingCounts(advised.map((a) => ({ advisor_id: a.advisor_id, effective: effectiveById.get(a.id) ?? a.status }))).all.get(user.id) ?? 0;

  // Assignments (Phase 4). Overdue is computed from the due date and the
  // status here, every load; nothing stored says so.
  const assignmentDay = orgCalendarDay();
  const { submitted: toReview, overdue: overdueWork } = partitionOrgAssignments(openAssignments, assignmentDay);

  // The board's rule: a placed athlete's other targets are history, not
  // work, so they are not a follow-up here either.
  const openTargets = rows.filter((r) => OPEN_STATUSES.includes(r.status) && !isPlacedStatus(effectiveById.get(r.athlete_id) ?? ""));
  const followUpCount = checkinDueCount + openTargets.length;

  // Strong Matches. docs/MATCHING_CONTRACT.md section 2: a stored fit
  // computed in the last seven days, Safety or Fit (already filtered by
  // the query), for a school not yet on the board; one athlete counts
  // once no matter how many schools fit them.
  const onBoard = new Set(rows.map((r) => `${r.athlete_id}:${r.school_id}`));
  const strongMatchCount = new Set(
    ((strongRows ?? []) as StrongFitRow[])
      .filter((f) => onRoster.has(f.athlete_id) && !onBoard.has(`${f.athlete_id}:${f.school_id}`))
      .map((f) => f.athlete_id),
  ).size;

  const firstName = (user.full_name || user.email).split(" ")[0] || user.email;

  return (
    <Screen title={<Greeting name={firstName} />} besideMark>
      <Section label="Needs You" role="neutral">
        <StatRow>
          <Stat value={followUpCount} label="Follow-Up" href={`/org/${slug}/targets`} />
          <Stat value={toReview.length} label="Submitted" href={`/org/${slug}/assignments?show=submitted`} />
          <Stat value={overdueWork.length} label="Overdue" role={overdueWork.length > 0 ? "danger" : "neutral"} href={`/org/${slug}/assignments?show=overdue`} />
          <Stat value={strongMatchCount} label="Strong Matches" />
        </StatRow>
      </Section>

      <Section label="The Program" role="neutral">
        <Row
          href={`/org/${slug}/roster`}
          title="Athletes"
          meta={`${activeCount} active${mineCount > 0 ? ` · ${mineCount} ${mineCount === 1 ? "is" : "are"} yours` : ""}`}
          trailing={
            <Body weight="semibold" numeric>
              {athleteTotal}
            </Body>
          }
        />
        <Row href={`/org/${slug}/targets`} title="Targets" meta={openTargets.length > 0 ? `${openTargets.length} open` : "Nothing open right now"} trailing={<Chevron />} />
        <Row href={`/org/${slug}/schools`} title="Schools" meta={`${schoolCount ?? 0} on file`} trailing={<Chevron />} />
        {org.modules.donor_fundraising && (
          <Row
            href={`/org/${slug}/fundraising`}
            title="Fundraising"
            meta={
              fundraising === null
                ? "Nothing recorded yet"
                : [
                    fundraising.totalBudgetCents > 0 ? `${percentOf(fundraising.totalCashCents, fundraising.totalBudgetCents)}% of the year's target` : "No budget set for the year",
                    fundraising.outstandingPledgeCents > 0 ? `${formatMoneyShort(fundraising.outstandingPledgeCents)} promised, not received` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
            }
            trailing={
              fundraising ? (
                <Body weight="semibold" numeric>
                  {formatMoneyShort(fundraising.totalCashCents)}
                </Body>
              ) : (
                <Chevron />
              )
            }
          />
        )}
      </Section>
    </Screen>
  );
}
