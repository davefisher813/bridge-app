// What reading documents has cost this month: the total against the
// cap, the number of calls, and each call with the document it read.
// B9, 2026-11-29: every call, worked and failed; the total is the sum of
// the list under it; and the AI's health is stated, driven by the record.
// The Master Account only. The same numbers More summarizes in one line; an owner
// still sets the cap there.
//
// Calm redesign (Dave's Dec 16, 2026 order): AI Health and Rate Limit
// used to be a Card per line; both are quiet rows now, with a red
// Chip carrying the one real status (a failing key, a limit actually
// hit), never decorative colour elsewhere.

import { notFound } from "next/navigation";
import { getOrgBySlug } from "@/lib/org/membership";
import { managesAccess } from "@/lib/org/master";
import { requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/server";
import { isStubbedModel } from "@/lib/actions/documents";
import { dollars, loadLastCalls, loadMonthCalls, loadMonthSpend, loadRecentCalls, MONTH_CALLS_CEILING, RATE_LIMITS } from "@/lib/data/docaiUsage";
import { displayError, FAILURES_RECORDED_FROM_LABEL, healthFrom, listedCents, monthLine, summarizeMonth } from "@/lib/ops/docaiHealth";
import { Body, Card, Chevron, Chip, EmptyState, Label, Notice, Row, Screen, Section, Stack } from "@/components/kit";

export const dynamic = "force-dynamic";

// What kind of reading it was, never the model's own identifier (live test V4).
function readingKind(model: string | null | undefined): string {
  const m = (model ?? "").toLowerCase();
  if (m.includes("haiku")) return "Quick check";
  if (m.includes("sonnet")) return "Standard reading";
  if (m.includes("opus") || m.includes("fable")) return "Detailed reading";
  return "Reading";
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
}

function dateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
}

export default async function DocAiSpendingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const org = await getOrgBySlug(slug);
  if (!org) notFound();
  const user = await requireRole(org.id, STAFF_ROLES);
  // Cost telemetry is the Master Account's (Alfred, 2026-10-15).
  if (!managesAccess(org.masterUserId, user.id)) notFound();

  const supabase = await createClient();
  const [spend, calls, stubbed, recent, last] = await Promise.all([
    loadMonthSpend(supabase, org.id),
    loadMonthCalls(supabase, org.id),
    isStubbedModel(),
    loadRecentCalls(supabase, org.id),
    loadLastCalls(supabase, org.id),
  ]);
  // The header is the sum of the list under it, to the cent (B9) - true
  // for every real month, since the list is cut off only past
  // MONTH_CALLS_CEILING (loadMonthCalls), a ceiling a month at the
  // default budget never approaches. Found 2026-12-19: past that
  // ceiling the header quietly undercounted against loadMonthSpend's own
  // uncapped total, which More already shows uncapped. Past it, the
  // header switches to that uncapped total and says so, rather than
  // silently disagreeing with More.
  const truncated = calls.length >= MONTH_CALLS_CEILING;
  const month = truncated ? { totalCents: spend.listedCents, calls: spend.calls, worked: spend.calls - spend.failed, failed: spend.failed } : summarizeMonth(calls);
  const health = healthFrom(last.lastWorked, last.lastFailed, month.failed, dateTime);
  // The rate limit (backend audit F-05), shown as it stands right now.
  const now = Date.now();
  const windows = RATE_LIMITS.map(({ minutes, max }) => ({ minutes, max, used: recent.filter((t) => t >= now - minutes * 60_000).length }));

  return (
    <Screen title="Doc AI Spending" back={{ href: `/org/${slug}/more`, label: "More" }} lede={monthLine(month, spend.capCents)}>
      {stubbed && (
        <Notice tone="info" title="No AI Model Is Connected Yet">
          Reading is simulated and free until one is.
        </Notice>
      )}
      {spend.exhausted && !stubbed && (
        <Notice tone="warning" title="Budget Used Up">
          Documents are not read again until next month or a higher budget.
        </Notice>
      )}
      {truncated && (
        <Notice tone="warning" title={`Showing the Newest ${MONTH_CALLS_CEILING.toLocaleString()} Calls`}>
          The total above is still every call this month; older calls past this many are not listed below.
        </Notice>
      )}

      <Section label="AI Health" role="neutral">
        <Notice tone={health.tone} title={health.title}>
          {`Last call of any kind: ${health.lastCall}.`}
        </Notice>
        <Card isStatic>
          <Stack gap={2}>
            <div>
              <Label>Last Successful Read</Label>
              <Body>{health.lastWorked}</Body>
            </div>
            <div>
              <Label>Last Failure</Label>
              <div className="flex items-start justify-between gap-3">
                <Body>{health.lastFailure}</Body>
                {health.state === "failing" && <Chip label="Failing" kind="warning" role="danger" />}
              </div>
            </div>
            <div>
              <Label>Key</Label>
              <div className="flex items-start justify-between gap-3">
                <Body>{health.key}</Body>
                {health.state === "failing" && <Chip label="Failing" kind="warning" role="danger" />}
              </div>
            </div>
            <Label>{`Failures recorded since ${FAILURES_RECORDED_FROM_LABEL}. A call that failed before then left no record.`}</Label>
          </Stack>
        </Card>
      </Section>

      <Section label="Rate Limit" role="neutral">
        <Card isStatic>
          <Stack gap={2}>
            {windows.map((w) => (
              <div key={w.minutes} className="flex items-center justify-between gap-3">
                <Body weight="semibold">{w.minutes === 60 ? "This Hour" : `In ${w.minutes} Minutes`}</Body>
                <div className="flex items-center gap-2">
                  {w.used >= w.max && <Chip label="Limit" kind="warning" role="danger" />}
                  <Body weight="semibold" numeric>
                    {w.used} of {w.max}
                  </Body>
                </div>
              </div>
            ))}
          </Stack>
        </Card>
      </Section>

      <Section label="This Month" role="contact" kind="money">
        {calls.length === 0 ? (
          <EmptyState kind="money" title="No Calls Yet" />
        ) : (
          calls.map((c) => {
            const failed = c.outcome === "failed";
            const meta = `${shortDate(c.createdAt)} · ${readingKind(c.model)}${failed ? ` · Failed: ${displayError(c.error)}` : ""}`;
            const title = `${c.documentName ?? "A Document Since Deleted"} · ${dollars(listedCents(c.costCents))}${failed ? " · Failed" : ""}`;
            return c.documentId && c.documentName ? (
              <Row key={c.id} href={`/org/${slug}/documents/${c.documentId}`} kind="money" role="contact" title={title} meta={meta} trailing={<Chevron />} wrap />
            ) : (
              <Row key={c.id} kind="money" role="contact" title={title} meta={meta} wrap />
            );
          })
        )}
      </Section>
    </Screen>
  );
}
