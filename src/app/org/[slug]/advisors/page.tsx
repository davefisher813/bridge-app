import { notFound } from "next/navigation";
import { getOrgBySlug } from "@/lib/org/membership";
import { requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/server";
import { personLabel } from "@/lib/org/roleLabels";
import { longDate } from "@/lib/copy/dates";
import { loadAdvisorCounts, loadStaff } from "@/lib/data/staff";
import { photoUrl } from "@/lib/people/photo";
import { managesAccess } from "@/lib/org/master";
import { effectiveStatus, placementAthlete, type PlacementTarget } from "@/lib/placement";
import { CHECKIN_KIND_LABEL, checkinAuthorName, daysSinceCheckin, latestByAthlete, sortByNeed, type CheckinKind } from "@/lib/checkins";
import { advisingLine, isDueForCheckin, isRecruiting, splitBySignIn } from "@/lib/counts/attention";
import { AddButton, Avatar, Chevron, EmptyState, Row, Screen, Section, Stat, StatRow } from "@/components/kit";

// Advisors, one page for the whole advising job (B5, 2026-11-28, audit
// Findings 23, 24 and 47): who advises how many, who has nobody, who is
// due for a check-in, and the latest check-ins. It used to be two pages,
// Advisors and Advisor Hub, each counting on its own. Every count here
// is of the same athletes: those still being recruited (Active or
// Transferring, and not committed), the rule the check-in reminders use,
// and the lede says so. Advisor Hub's address lands here.
//
// Calm redesign (Dave's Dec 16, 2026 order): a quiet "Needs You" stat
// strip leads instead of a bold "No Advisor Yet" row, and Due for a
// Check-In caps its visible rows at DUE_SHOWN, the same way Today caps
// an assignment list, with the true total still in the Section header.

interface AthleteRow {
  id: string;
  name: string;
  status: string;
  recruit_type: string;
  first_full_time_enrollment: string | null;
  detail: unknown;
  draft_team: string | null;
  draft_round: number | null;
  draft_year: number | null;
  advisor_id: string | null;
}

interface CheckinRow {
  id: string;
  athlete_id: string;
  kind: string;
  occurred_on: string | null;
  advisor_id: string | null;
  photo_path?: string | null;
}

interface CommittedRow {
  id: string;
  athlete_id: string;
  status: string;
  schools: { name: string } | { name: string }[] | null;
}

const RECENT = 10;
const DUE_SHOWN = 5;

export default async function AdvisorsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const org = await getOrgBySlug(slug);
  if (!org) notFound();
  const me = await requireRole(org.id, STAFF_ROLES);

  const supabase = await createClient();
  const [staff, counts, { data: athleteRows }, { data: checkinRows }, { data: committedRows }] = await Promise.all([
    loadStaff(supabase, org.id),
    loadAdvisorCounts(supabase, org.id),
    supabase.from("athletes").select("id, name, status, recruit_type, first_full_time_enrollment, detail, draft_team, draft_round, draft_year, advisor_id").eq("org_id", org.id).is("deleted_at", null).order("name"),
    supabase.from("athlete_checkins").select("id, athlete_id, kind, occurred_on, advisor_id, photo_path").eq("org_id", org.id).order("occurred_on", { ascending: false }),
    supabase.from("recruiting_targets").select("id, athlete_id, status, schools(name)").eq("org_id", org.id).eq("status", "Committed"),
  ]);

  const athletes = (athleteRows ?? []) as AthleteRow[];
  const checkins = (checkinRows ?? []) as CheckinRow[];
  const names = new Map(staff.map((s) => [s.id, s.name]));
  const athleteNames = new Map(athletes.map((a) => [a.id, a.name]));
  const committedByAthlete = new Map<string, PlacementTarget[]>();
  for (const t of (committedRows ?? []) as CommittedRow[]) {
    const school = Array.isArray(t.schools) ? t.schools[0] : t.schools;
    committedByAthlete.set(t.athlete_id, [...(committedByAthlete.get(t.athlete_id) ?? []), { id: t.id, status: t.status, schoolName: school?.name ?? null }]);
  }
  const latest = latestByAthlete(checkins);
  const today = new Date();
  const recruiting = athletes
    .map((a) => ({ ...a, effective: effectiveStatus(placementAthlete(a), committedByAthlete.get(a.id) ?? []) }))
    .filter((a) => isRecruiting(a.effective))
    .map((a) => {
      const lastOn = latest.get(a.id) ?? null;
      return { ...a, lastOn, days: daysSinceCheckin(lastOn, today), due: isDueForCheckin(a.effective, lastOn, today) };
    });
  const advisorOf = (id: string | null) => (id && names.get(id)) || null;
  // Due is owed by an advisor (the register in src/lib/counts/attention.ts
  // and Today's reminders): an athlete with none is under No Advisor, not
  // counted a second time here.
  const due = sortByNeed(recruiting.filter((a) => a.due && advisorOf(a.advisor_id)));

  const athletesWord = (n: number) => `${n} ${n === 1 ? "athlete" : "athletes"}`;
  const lede = `${athletesWord(recruiting.length)} still being recruited · ${
    counts.unassigned === 0 ? "every one has an advisor" : `${counts.unassigned} ${counts.unassigned === 1 ? "has" : "have"} no advisor yet`
  }`;

  // The same split as Members: someone who has never signed in is
  // invited, not yet one of the Admins, so the two screens count alike.
  const { active, invited } = splitBySignIn(staff, (p) => p.id === me.id, (p) => p.signedIn);
  const sameName = new Set(staff.filter((p, i) => staff.findIndex((q) => q.name === p.name) !== i).map((p) => p.name));
  const row = (p: (typeof staff)[number]) => (
    <Row key={p.id} href={`/org/${slug}/members/${p.id}`} leading={<Avatar name={p.name} photo={photoUrl(slug, p.id, p.photoPath)} />} title={p.name} meta={`${personLabel(p)} · ${advisingLine(counts.allByAdvisor.get(p.id) ?? 0, counts.byAdvisor.get(p.id) ?? 0)}${sameName.has(p.name) && p.email ? ` · ${p.email}` : ""}`} trailing={<Chevron />} wrap />
  );

  return (
    <Screen title="Advisors" back={{ href: `/org/${slug}/more`, label: "More" }} lede={lede} action={me.role === "owner" && managesAccess(org.masterUserId, me.id) ? <AddButton href={`/org/${slug}/members/new?role=owner`} label="Add" /> : undefined}>
      <Section label="Needs You" role="neutral">
        <StatRow>
          {counts.unassigned > 0 && <Stat value={counts.unassigned} label="No Advisor" href={`/org/${slug}/roster?advisor=none`} />}
          <Stat value={due.length} label="Due" />
        </StatRow>
      </Section>
      <Row href={`/org/${slug}/mine`} kind="athlete" role="people" title="My Athletes" trailing={<Chevron />} wrap />
      <Section label="Admins" count={active.length} role="people" kind="people">
        {active.map(row)}
        {active.length === 0 && <EmptyState kind="people" title="No Admins Yet" />}
      </Section>
      {invited.length > 0 && (
        <Section label="Waiting to Sign In" count={invited.length} role="time" kind="clock">
          {invited.map(row)}
        </Section>
      )}

      <Section label="Due for a Check-In" count={due.length} role="time" kind="clock">
        {due.length === 0 ? (
          <EmptyState kind="clock" role="time" title="Nobody Is Due" />
        ) : (
          due.slice(0, DUE_SHOWN).map((a) => (
            <Row
              key={a.id}
              href={`/org/${slug}/roster/${a.id}/checkins`}
              leading={<Avatar name={a.name} />}
              title={a.name}
              meta={`${a.days === null ? "never checked in" : `no check-in in ${a.days} days`} · ${advisorOf(a.advisor_id)}`}
              trailing={<Chevron />}
              wrap
            />
          ))
        )}
      </Section>

      <Section label="Latest Check-Ins" count={checkins.length} role="time" kind="clock">
        {checkins.length === 0 ? (
          <EmptyState kind="clock" role="time" title="No Check-Ins Yet" />
        ) : (
          checkins.slice(0, RECENT).map((c) => (
            <Row
              key={c.id}
              href={`/org/${slug}/roster/${c.athlete_id}/checkins/${c.id}`}
              leading={<Avatar name={athleteNames.get(c.athlete_id) ?? "Athlete"} />}
              title={athleteNames.get(c.athlete_id) ?? "An Athlete No Longer Listed"}
              meta={`${CHECKIN_KIND_LABEL[c.kind as CheckinKind] ?? c.kind} · ${longDate(c.occurred_on)} · by ${checkinAuthorName(staff, c.advisor_id)}${c.photo_path ? " · photo" : ""}`}
              trailing={<Chevron />}
              wrap
            />
          ))
        )}
      </Section>
    </Screen>
  );
}
