// One board seat: its give/get and the gifts behind the number.
//
// The board page prints a percentage per seat and nothing underneath it.
// A member who is told they are at 40% and cannot see which gifts got
// them there has no way to spot a missing one, and the person who has to
// answer for it is the board chair.
//
// So this screen shows every gift attached to the seat, including the
// ones that did not count, each saying why. A list filtered down to the
// counted gifts leaves a member asking where their January cheque went;
// an unfiltered list with no marking does not add up to the percentage
// above it. creditedGifts() in the pure module does the marking, and a
// test pins the counted rows to the same total giveGetProgress reports.

import { notFound } from "next/navigation";
import { YearSwitch } from "@/components/YearSwitch";
import { orgToday } from "@/lib/datetime/today";
import { getOrgBySlug } from "@/lib/org/membership";
import { requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { Avatar, Body, Button, Card, Chip, ConfirmButton, EmptyState, Form, Label, LinkButton, Meter, Notice, Row, Screen, Section, SelectField, Stack, Stat, StatRow } from "@/components/kit";
import { createClient } from "@/lib/supabase/server";
import { linkSeatSignIn } from "@/lib/actions/governance";
import { labelForRole, personLabel } from "@/lib/org/roleLabels";
import type { OrgRole } from "@/lib/auth/guard";
import { Note } from "@/components/EligibilityVerdict";
import type { RowKind } from "@/components/RowGlyph";
import { formatMoney, formatMoneyShort, CATEGORY_LABEL, METHOD_LABEL } from "@/lib/fundraising/rollup";
import { creditedGifts, type SeatStatus } from "@/lib/governance/giveGet";
import { loadGovernance } from "@/lib/data/governanceView";
import { idleSeatLine } from "@/lib/governance/giveGet";
import { visibleEmail } from "@/lib/org/noEmail";

export const dynamic = "force-dynamic";

// The glyph each seat status wears, since the pills no longer carry a
// fill. Prospect is a target because that is what it is: somebody the
// chair is recruiting.
const SEAT_KIND: Record<SeatStatus, RowKind> = {
  prospect: "stage_target",
  active: "check",
  emeritus: "clock",
  resigned: "stage_none",
};

const STATUS_LABEL: Record<SeatStatus, string> = {
  prospect: "Prospect",
  active: "Active",
  emeritus: "Emeritus",
  resigned: "Resigned",
};

const EXCLUSION_NOTE: Record<"in_kind" | "outside_period", string> = {
  in_kind: "In kind, so it does not count toward a cash commitment",
  outside_period: "Outside this year, so it counts toward the year it was received",
};

function shortDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

function roleFor(percent: number | null): "committed" | "offer" | "target" {
  if (percent === null) return "target";
  return percent >= 75 ? "committed" : "offer";
}

export default async function SeatPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string; memberId: string }>;
  searchParams: Promise<{ year?: string; notice?: string; error?: string }>;
}) {
  const { slug, id, memberId } = await params;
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

  const board = view.boards.find((b) => b.id === id);
  if (!board) notFound();

  const member = (view.membersByBoard.get(board.id) ?? []).find((m) => m.id === memberId);
  if (!member) notFound();

  const p = view.progressByMember.get(member.id)!;
  const credited = creditedGifts({
    member,
    gifts: view.gifts,
    pledges: view.pledges,
    solicitedBy: view.solicitedBy,
    pledgeSolicitedBy: view.pledgeSolicitedBy,
    periodStart: view.periodStart,
    periodEnd: view.periodEnd,
  });

  const role = member.status === "active" ? roleFor(p.percent) : "target";
  const countedCount = credited.filter((c) => c.counted).length;

  // Who can sign in as this seat. The org's people, minus family
  // logins, with the one already linked (if any) named first.
  const supabase = await createClient();
  const [{ data: peopleRows }, { data: donorRows }] = await Promise.all([
    supabase.from("org_members").select("user_id, role, title, users(email, full_name)").eq("org_id", org.id).in("role", ["owner", "staff", "member"]).order("created_at", { ascending: true }),
    supabase.from("donors").select("id, deleted_at").eq("org_id", org.id),
  ]);
  // Links into Fundraising only when that module is on (the Board module
  // can be on without it, and every /fundraising screen is Not Found
  // then), and never to a donor removed from the address book.
  const fundraising = org.modules.donor_fundraising;
  const removedDonors = new Set(((donorRows ?? []) as { id: string; deleted_at: string | null }[]).filter((d) => d.deleted_at).map((d) => d.id));
  const donorHref = (donorId: string | null) => (fundraising && donorId && !removedDonors.has(donorId) ? `/org/${slug}/fundraising/donors/${donorId}` : undefined);
  // Given and Brought In open the gifts they were counted from, for this
  // year, not the whole ledger.
  const givenHref = fundraising && member.donorId ? `/org/${slug}/fundraising/gifts?donor=${member.donorId}&year=${fiscalYear}` : undefined;
  const broughtInHref = fundraising ? `/org/${slug}/fundraising/gifts?by=${member.id}&year=${fiscalYear}` : undefined;
  const people = ((peopleRows ?? []) as { user_id: string; role: string; title?: string | null; users: { email: string; full_name: string | null } | { email: string; full_name: string | null }[] | null }[])
    .map((r) => ({ id: r.user_id, role: r.role as OrgRole, title: r.title ?? null, person: Array.isArray(r.users) ? (r.users[0] ?? null) : r.users }))
    .filter((r) => r.person?.email);
  const linked = member.userId ? (people.find((x) => x.id === member.userId) ?? null) : null;
  const linkAction = linkSeatSignIn.bind(null, slug, board.id, member.id);

  return (
    <Screen
      title={member.name}
      back={{ href: `/org/${slug}/board-governance/${board.id}${yq}`, label: board.name }}
      lede={`${member.roleTitle ?? "No role set"}, ${fiscalYear}`}
      action={<Chip label={STATUS_LABEL[member.status]} kind={SEAT_KIND[member.status]} role={member.status === "active" ? "committed" : "neutral"} />}
    >
      <YearSwitch year={fiscalYear} current={currentYear} hrefFor={(y) => `/org/${slug}/board-governance/${board.id}/seats/${member.id}${y === currentYear ? "" : `?year=${y}`}`} />
      <StatRow>
        <Stat value={formatMoneyShort(p.givenCents)} label="Given" role="committed" kind="money" href={givenHref} />
        <Stat value={formatMoneyShort(p.raisedCents)} label="Brought In" role="visit" kind="people" href={broughtInHref} />
      </StatRow>

      {/* Only an active seat carries a live commitment, so only an
          active seat gets a progress bar. A prospect shown at 0% reads
          as somebody who is behind rather than somebody who has not
          joined. */}
      {member.status === "active" ? (
        <Card>
          <Stack gap={2}>
            <div className="flex items-start justify-between gap-3">
              <Body weight="bold">
                {p.commitmentCents === 0
                  ? "No commitment on this seat"
                  : p.met
                    ? `Commitment met: ${formatMoney(p.totalCents)} of ${formatMoney(p.commitmentCents)}`
                    : `${formatMoney(p.remainingCents)} still to go`}
              </Body>
              <Body weight="bold" numeric>
                {p.percent === null ? "No Target" : `${p.percent}%`}
              </Body>
            </div>
            {p.commitmentCents > 0 && (
              <Label>
                {formatMoney(p.totalCents)} of {formatMoney(p.commitmentCents)} for {fiscalYear}. Giving and bringing in both count.
              </Label>
            )}
            {p.commitmentCents > 0 && <Meter parts={[{ role, fraction: (p.percent ?? 0) / 100 }]} />}
            {/* Beside the progress, never inside it. A promise does not
                discharge a commitment. */}
            {p.pledgedCents > 0 && <Label>{formatMoney(p.pledgedCents)} promised and not yet received. Not counted above.</Label>}
          </Stack>
        </Card>
      ) : (
        <Note>
          {idleSeatLine(member.status)}
        </Note>
      )}

      {member.donorId === null && (
        <Notice tone="warning" title="No Donor Record Linked">
          Their own giving cannot be found without one, so only gifts they are credited with bringing in are counted here.
        </Notice>
      )}

      {notice && (
        <Notice tone="success" title="Done">
          {notice}
        </Notice>
      )}
      {error && (
        <Notice tone="danger" title="Not Done">
          {error}
        </Notice>
      )}

      {canEdit && (
        <Section label="Sign-In" role="people" kind="people">
          {linked ? (
            <>
              <Row
                href={user.role === "owner" ? `/org/${slug}/members/${linked.id}` : visibleEmail(linked.person!.email) ? `mailto:${linked.person!.email}` : undefined}
                leading={<Avatar name={linked.person!.full_name || visibleEmail(linked.person!.email) || "?"} />}
                title={linked.person!.full_name || visibleEmail(linked.person!.email) || "Unknown"}
                meta={[personLabel(linked), visibleEmail(linked.person!.email), "sees this seat as theirs"].filter(Boolean).join(" · ")}
                wrap
              />
              <Form action={linkAction}>
                <ConfirmButton title="Unlink This Sign-In?" body="They keep their sign-in and lose the seat on their Home and Giving screens. Nothing else changes." confirmLabel="Unlink">
                  Unlink Sign-In
                </ConfirmButton>
              </Form>
            </>
          ) : (
            <Form action={linkAction}>
              <Stack gap={3}>
                <SelectField name="userId" label="Whose Seat Is This" hint={`Not listed? Invite them under Members as ${labelForRole("member")} first.`}>
                  <option value="">Nobody yet</option>
                  {people.map((x) => (
                    <option key={x.id} value={x.id}>
                      {`${x.person!.full_name || visibleEmail(x.person!.email) || "Unknown"} (${personLabel(x)})`}
                    </option>
                  ))}
                </SelectField>
                <ConfirmButton tone="change" title="Link This Sign-In?" body={`The person you picked sees ${member.name}'s seat as theirs on their Home and Giving screens. You can unlink it here at any time.`} confirmLabel="Link">
                  Link Sign-In
                </ConfirmButton>
              </Stack>
            </Form>
          )}
        </Section>
      )}

      {(member.termStart || member.termEnd) && (
        <Section label="Term" role="time" kind="clock">
          <Row
            kind="clock"
            role="time"
            title={`${member.termStart ? shortDate(member.termStart) : "Start not set"} to ${member.termEnd ? shortDate(member.termEnd) : "open ended"}`}
          />
        </Section>
      )}

      <Section label="Gifts on This Seat" count={credited.length} role="committed" kind="money">
        {credited.length === 0 ? (
          <EmptyState kind="money" title="Nothing Credited Yet" action={fundraising && canEdit ? <LinkButton href={`/org/${slug}/fundraising/gifts/new`}>Record a Gift</LinkButton> : undefined}
          />
        ) : (
          credited.map((c) => {
            const donorName = c.gift.donorId ? (view.donorNames.get(c.gift.donorId) ?? "Unknown donor") : "Anonymous";
            const rowRole = !c.counted ? "target" : c.credit === "given" ? "committed" : "visit";
            const detail = [donorName, shortDate(c.gift.receivedOn), CATEGORY_LABEL[c.gift.category] ?? c.gift.category, c.gift.method ? (METHOD_LABEL[c.gift.method] ?? c.gift.method) : null]
              .filter(Boolean)
              .join(" · ");
            // Said on the row rather than in a footnote. The alternative
            // is a member counting the list by hand and getting a
            // different number from the one at the top of the screen.
            const exclusion = !c.counted && c.excludedBecause ? ` Not counted. ${EXCLUSION_NOTE[c.excludedBecause]}.` : "";
            return (
              <Row
                key={c.gift.id}
                href={donorHref(c.gift.donorId)}
                kind={c.credit === "given" ? "money" : "people"}
                role={rowRole}
                title={c.credit === "given" ? "Given" : "Brought In"}
                meta={`${detail}.${exclusion}`}
                wrap
                trailing={
                  <Body weight="bold" numeric tone={c.counted ? "ink" : "muted"}>
                    {formatMoney(c.gift.amountCents)}
                  </Body>
                }
              />
            );
          })
        )}
        {credited.length > countedCount && (
          <Note>{`${countedCount} of ${credited.length} count toward ${fiscalYear}. The rest are marked with the reason.`}</Note>
        )}
      </Section>

      {canEdit && donorHref(member.donorId) && (
        <LinkButton href={donorHref(member.donorId)!} variant="secondary">
          Their Donor Record
        </LinkButton>
      )}

      {/* Edit covers the name, role, status, term and commitment (audit
          crud F11); Remove sits on that screen behind a confirm. */}
      {canEdit && (
        <LinkButton href={`/org/${slug}/board-governance/${board.id}/seats/${member.id}/edit`} variant="secondary">
          Edit Seat
        </LinkButton>
      )}
    </Screen>
  );
}
