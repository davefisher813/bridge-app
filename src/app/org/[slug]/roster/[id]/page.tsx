import { lastCommunication } from "@/lib/data/lastCommunication";
import { isMatchTag } from "@/lib/fit/bands";
import { notFound } from "next/navigation";
import { longDate } from "@/lib/copy/dates";
import { getOrgBySlug } from "@/lib/org/membership";
import { requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/server";
import { createContact, deleteContact } from "@/lib/actions/contacts";
import { ContactForm } from "@/components/ContactForm";
import { JourneyStepper } from "@/components/JourneyStepper";
import { StatusPill } from "@/components/StatusPill";
import { deriveJourneyStage } from "@/lib/journey";
import { canReopen, effectiveStatus, isScoredStatus, nextOutcomes, placementAthlete, placementMeta, placementOf, type Outcome } from "@/lib/placement";
import { classLine, gradYearOf, levelOf } from "@/lib/standing";
import { reopenRecruiting } from "@/lib/actions/reopen";
import { addNote, removeAthlete, removeNote } from "@/lib/actions/athletes";
import { AthleteNoteForm } from "@/components/AthleteNoteForm";
import { loadAthleteNotes, NOTE_CONTEXT_LABEL } from "@/lib/data/athleteNotes";
import { loadAthleteActivity } from "@/lib/data/activity";
import { isOpenStatus, loadAthleteAssignments, sortByUrgency, todayIso } from "@/lib/data/assignments";
import { AssignmentRows } from "@/components/AssignmentRows";
import { ActivityRows } from "@/components/ActivityRows";
import { loadCoachOptions } from "@/lib/data/lookups";
import { Avatar, Body, Card, Chevron, ConfirmButton, EmptyLine, EmptyState, Form, Grid2, Hidden, Label, LinkButton, Notice, Row, Score, Screen, Section, Stack, Stat, StatRow, TextLink } from "@/components/kit";
import { relationshipLabel } from "@/lib/copy/relationships";
import { statusRole, stageKind } from "@/components/statusHue";
import { metricRowsToEntries, type MetricRow } from "@/lib/data/fitAdapters";
import { loadFitsForAthlete } from "@/lib/data/fits";
import { formatMetricValue, metricsFor, partialLabelFor, positionGroupsOf, rankFits, selectScoringMetrics } from "@/lib/fit";
import { loadAdvisorChoices } from "@/lib/org/advisors";
import { setAdvisorFromAthleteForm } from "@/lib/actions/advisor";
import { AdvisorSheet } from "@/components/AdvisorSheet";
import { threadSummaryByAthlete } from "@/lib/data/messages";
import { isDueForCheckin } from "@/lib/counts/attention";
import { personLabel } from "@/lib/org/roleLabels";
import { GOAL_LABEL, type AthleteGoal } from "@/lib/fit/contract";
import type { FitTag } from "@/lib/fit/types";
import { athleteInfoRows } from "@/lib/athleteInfo";
import { documentTypeLabel, READER_TYPES } from "@/lib/documents/fileTypes";
import { DOC_STATE_LABEL, documentState, isLifecycle, LIFECYCLE_LABEL, outcomeOf } from "@/lib/vault/lifecycle";
import { readAll } from "@/lib/data/readAll";
import { sponsorsSport } from "@/lib/fit/athletic";
import { SOMEONE_WHO_LEFT } from "@/lib/copy/personName";

// The score above the tag already says how good the fit is, so the tag
// is low-weight text. Same map as the board.
const TAG_TONE: Record<FitTag, "committed" | "ink" | "muted" | "danger"> = {
  Safety: "committed",
  Target: "ink",
  "Not a Match": "muted",
  Reach: "muted",
  Conflict: "danger",
  Unknown: "muted",
};

function money(dollars: number): string {
  return `$${Math.round(dollars).toLocaleString("en-US")}`;
}

const CONTACT_ROLE_LABEL: Record<string, string> = {
  hs_coach: "HS Coach",
  travel_coach: "Travel Coach",
  parent_guardian: "Parent/Guardian",
  advisor: "Advisor",
  college_coach: "College Coach",
  other: "Other",
};

// How many activity entries the profile shows before See All.
const ACTIVITY_PREVIEW = 5;

// How many assignments the profile shows before See All: the most urgent.
const ASSIGNMENT_PREVIEW = 3;

const OUTCOME_LABEL: Record<Outcome, string> = { enroll: "Mark Enrolled", graduate: "Mark Graduated", draft: "Mark Drafted" };

interface SchoolRow {
  id: string;
  name: string;
  division: string;
  sports_sponsored?: string[] | null;
}

interface GuardianRow {
  user_id: string;
  relationship: string | null;
  users: { email: string; full_name: string | null } | { email: string; full_name: string | null }[] | null;
}

interface TargetRow {
  id: string;
  status: string;
  offer_type: string | null;
  offer_scholarship_percent: number | null;
  schools: SchoolRow | SchoolRow[] | null;
}

function unwrap<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

// Athlete profile / detail screen. Targets (the athlete's open
// recruiting_targets, the same rows as the Targets board, reusing the
// board's data rather than duplicating it), Contacts (athlete-scoped)
// and Family, as sections on one scrollable page. Closed targets,
// messages and visits live on Recruiting History; the profile shows
// only what is live. Dave, 2026-09-26.
export default async function AthletePage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams?: Promise<{ notice?: string; error?: string; undo?: string }> }) {
  const { slug, id } = await params;
  const { notice, error, undo } = searchParams ? await searchParams : {};
  // After an advisor change the notice offers Undo: who advised before,
  // or "none". Anything else in the query is ignored.
  const undoTo = undo === "none" || (undo && /^[0-9a-f-]{36}$/i.test(undo)) ? undo : null;
  const org = await getOrgBySlug(slug);
  if (!org) notFound();

  const user = await requireRole(org.id, STAFF_ROLES);
  const canEdit = (STAFF_ROLES as string[]).includes(user.role);

  const supabase = await createClient();
  const [{ data: athlete }, { data: targetRows }, { data: contactRows }, { data: schoolRows }, { data: metricRows }, fits, advisors, { data: lastCheckinRows }, threads, notes, recentActivity, assignmentRows] = await Promise.all([
    supabase
      .from("athletes")
      .select("id, name, sport, position, recruit_type, gpa, gpa_verified, goal, family_budget_cents, home_state, status, detail, draft_team, draft_round, draft_year, graduated_on, first_full_time_enrollment, intended_enrollment, date_of_birth, is_international, toefl_score, ielts_score, f1_visa_status, ncaa_eligibility_status, advisor_id")
      .eq("id", id)
      .eq("org_id", org.id)
      .is("deleted_at", null)
      .single(),
    supabase
      .from("recruiting_targets")
      .select("id, status, offer_type, offer_scholarship_percent, schools(id, name, division)")
      .eq("athlete_id", id)
      .eq("org_id", org.id)
      .order("created_at", { ascending: false }),
    supabase.from("contacts").select("id, name, role, email, phone, notes, school_id").eq("athlete_id", id).eq("org_id", org.id).order("name"),
    readAll((from, to) => supabase.from("schools").select("id, name, division, sports_sponsored").order("name").order("id").range(from, to)),
    supabase.from("athlete_metrics").select("id, metric, value, measured_on, source").eq("athlete_id", id).eq("org_id", org.id).order("measured_on", { ascending: false }),
    loadFitsForAthlete(supabase, org.id, id),
    // Stage 3 (migration 0039): the advisor comes from the Admin list,
    // which also carries the Title for the label, so a removed or
    // demoted advisor reads as nobody assigned rather than a stale
    // name. Stage 5, Phase 2: the same list, most recently used first,
    // is what the Advisor sheet offers.
    loadAdvisorChoices(supabase, org.id),
    supabase.from("athlete_checkins").select("occurred_on").eq("org_id", org.id).eq("athlete_id", id).order("occurred_on", { ascending: false }).limit(1),
    threadSummaryByAthlete(supabase, org.id, user.id, [id]),
    // Staff notes (migration 0040), all of them: this is the only screen
    // that lists them, so a cut-off would hide a note nobody could then
    // read or delete. Behind the staff guard above; no family or member
    // screen reads this table.
    loadAthleteNotes(supabase, org.id, id),
    // The last five entries of the activity log (migration 0044), one
    // more than shown so See All knows whether there is more. Behind
    // the same staff guard; no family or member screen reads the log.
    loadAthleteActivity(supabase, org.id, id, ACTIVITY_PREVIEW + 1),
    // Assignments (migration 0046), every status, for the section below.
    // Admins only: the Viewer reads none of this table.
    loadAthleteAssignments(supabase, org.id, id),
  ]);

  if (!athlete) notFound();

  // This athlete's documents (migration 0058): the ones a person linked
  // to them, and the ones a reading was applied to. Staff only, like
  // this screen; a link widens nobody's access.
  const { data: docRows } = await supabase
    .from("documents")
    .select("id, file_name, title, category, requested_category, filed_as, lifecycle, provenance, created_at, athlete_id, linked_athlete_id")
    .eq("org_id", org.id)
    .or(`linked_athlete_id.eq.${id},athlete_id.eq.${id}`)
    .order("created_at", { ascending: false });
  const readerLabels = Object.fromEntries(READER_TYPES.map((t) => [t.id, t.label]));
  const athleteDocs = ((docRows ?? []) as { id: string; file_name: string; title: string | null; category: string | null; requested_category: string | null; filed_as: string | null; lifecycle: string; provenance?: unknown; created_at: string }[]).map((d) => ({
    ...d,
    label: documentTypeLabel(d, readerLabels),
    state: DOC_STATE_LABEL[documentState(d.lifecycle, outcomeOf(d.provenance))],
  }));

  // The family logins linked to this athlete (migration 0023), with
  // the person behind each. Staff invite one from here (Dave's pick,
  // 2026-09-21); an owner can open the person under Members.
  const { data: guardianRows } = await supabase.from("athlete_guardians").select("user_id, relationship, users(email, full_name)").eq("athlete_id", id).eq("org_id", org.id);
  const family = ((guardianRows ?? []) as GuardianRow[])
    .map((g) => ({ userId: g.user_id, relationship: g.relationship, person: unwrap(g.users) }))
    .filter((g) => g.person?.email);

  // The current number for each metric the engine scores for the
  // position, from the same selection the score uses. A tile with no
  // entry says None rather than hiding, so the gap is visible.
  const metrics = (metricRows ?? []) as MetricRow[];
  const scoring = selectScoringMetrics(metricRowsToEntries(metrics));
  const groups = positionGroupsOf(athlete.sport, athlete.position ?? undefined);
  const tiles = metricsFor(athlete.sport, groups).first.slice(0, 3);
  const lastLogged = metrics[0]?.measured_on;

  // Stored matches. docs/MATCHING_CONTRACT.md section 2, amended
  // 2026-09-27: the top ten here through the one ranking rule (fully
  // scored first, then partial, each by score, src/lib/fit/rank.ts), the
  // full list with search, sort and filters on its own screen. The count
  // is the schools evaluated for this athlete: every stored row for a
  // school that sponsors the sport, the same rule the Matches screen
  // applies before its filters. A partial row says so in plain words,
  // where a full row says its first reason.
  const sportsOf = new Map(((schoolRows ?? []) as { id: string; sports_sponsored: string[] | null }[]).map((s) => [s.id, s.sports_sponsored]));
  // Scored means there was something to score on: a school with no overall
  // is counted as not enough data on Matches, never as scored.
  const evaluated = fits.filter((f) => f.tag !== "Unknown" && sponsorsSport(sportsOf.get(f.school_id), athlete.sport));
  // Matches only: Reach or better, no veto (B1 bands).
  const matchFits = evaluated.filter((f) => isMatchTag(f.tag));
  const topFits = rankFits(matchFits, "best").slice(0, 10);
  // Schools scored for this one athlete, not the school total (B2).
  const evaluatedLabel = `${evaluated.length} ${evaluated.length === 1 ? "School" : "Schools"} Scored for This Athlete`;
  const goal = GOAL_LABEL[(athlete.goal ?? "balanced") as AthleteGoal] ?? GOAL_LABEL.balanced;
  const budgetCents = athlete.family_budget_cents as number | null;

  // The newest log entry per target, read from the Communication Log
  // itself so there is no second field to keep current.
  const targetIds = ((targetRows ?? []) as TargetRow[]).map((t) => t.id);
  const { data: commRows } = targetIds.length > 0 ? await supabase.from("target_communications").select("target_id, occurred_on").in("target_id", targetIds).eq("org_id", org.id) : { data: [] };
  const lastByTarget = new Map<string, string | null>();
  for (const r of (commRows ?? []) as { target_id: string; occurred_on: string | null }[]) {
    lastByTarget.set(r.target_id, lastCommunication([{ occurred_on: lastByTarget.get(r.target_id) }, r]));
  }
  const targets = ((targetRows ?? []) as TargetRow[]).map((t) => ({ ...t, school: unwrap(t.schools), last: lastByTarget.get(t.id) ?? null }));
  const openTargets = targets.filter((t) => t.status !== "Not Interested");

  const placementTargets = targets.map((t) => ({ id: t.id, status: t.status, schoolName: t.school?.name ?? null }));
  const placement = placementOf(placementAthlete(athlete), placementTargets);
  // The one status this screen reads, never the column on its own.
  const status = effectiveStatus(placementAthlete(athlete), placementTargets);
  const levelFacts = { recruitType: athlete.recruit_type as string, gradYear: gradYearOf(athlete.detail) };
  // The stepper shows only while nothing is placed, so a Committed row
  // left on the board by an earlier recruitment is not a stage of this one.
  const journey = deriveJourneyStage(targets.filter((t) => t.status !== "Committed").map((t) => ({ status: t.status, schoolName: t.school?.name ?? "" })));
  const meta = placement ? placementMeta(placement, { recruitType: athlete.recruit_type, firstEnrollment: athlete.first_full_time_enrollment, graduatedOn: athlete.graduated_on }) : undefined;
  const outcomes = canEdit ? nextOutcomes(status) : [];
  // Reopen sits beside the outcomes. A withdrawn commitment needs no
  // facts, so it is one confirm; leaving college needs the transfer
  // facts, so it is a screen.
  const reopen = canEdit && canReopen(status) ? (status === "Committed" ? "confirm" : "screen") : null;
  // Opens the target that names the school; otherwise wherever the
  // name gets recorded (the board for a commitment, the record for the
  // Current School or the draft).
  const placementHref = placement?.targetId
    ? `/org/${slug}/targets/${placement.targetId}`
    : !canEdit
      ? undefined
      : placement?.state === "Committed"
        ? `/org/${slug}/targets/new`
        : placement?.state === "Drafted"
          ? `/org/${slug}/roster/${id}/draft`
          : `/org/${slug}/roster/${id}/edit`;

  // The Committed athlete's reopen is a plain form with no fields, and
  // the kit's Form wants an action that returns nothing, so the state
  // the screen version reads is dropped here; the action redirects
  // either way.
  async function reopenNow(formData: FormData) {
    "use server";
    await reopenRecruiting(slug, id, formData);
  }

  const advisor = advisors.find((s) => s.id === athlete.advisor_id) ?? null;

  // Athlete Info (Dave, 2026-10-11): every populated field on the record,
  // nothing empty. Height and weight are the newest logged metric.
  const latestMetrics = new Map<string, number>();
  for (const m of metrics) if (!latestMetrics.has(m.metric)) latestMetrics.set(m.metric, Number(m.value));
  const info = athleteInfoRows(athlete, {
    status,
    advisorName: advisor?.name ?? null,
    level: levelOf(levelFacts, status),
    classLine: classLine(levelFacts, status),
    goalLabel: athlete.goal ? goal : null,
    latestMetrics,
    date: (iso) => longDate(iso),
  });
  const thread = threads.get(id);
  const lastCheckinOn = ((lastCheckinRows ?? []) as { occurred_on: string | null }[])[0]?.occurred_on ?? null;
  // The one due rule (B10): a placed athlete is never due.
  // Owed by an advisor, so an athlete with none has none due (the register
  // in src/lib/counts/attention.ts, and what Today counts).
  const checkinIsDue = !!advisor && isDueForCheckin(status, lastCheckinOn, new Date());

  // Assignments: what still needs doing (open or waiting on a review),
  // most urgent first, so overdue and due soon lead. Done and cancelled
  // rows stay on See All.
  const today = todayIso();
  const assignments = sortByUrgency(assignmentRows, today);
  const activeAssignments = assignments.filter((a) => isOpenStatus(a.status) || a.status === "submitted");
  const assignHref = `/org/${slug}/roster/${id}/assignments`;
  const assignmentsShown = Math.min(activeAssignments.length, ASSIGNMENT_PREVIEW);

  const contacts = contactRows ?? [];
  const schools = (schoolRows ?? []).map((s) => ({ id: s.id, label: `${s.name} (${s.division})` }));
  // Each college's coaches, so a contact form that picks a school can
  // suggest them by name and fill the email and phone (Stage 4).
  const coaches = canEdit ? await loadCoachOptions(supabase, schools.map((s) => s.id)) : {};
  const contactAction = createContact.bind(null, slug, id);
  const deleteContactAction = deleteContact.bind(null, slug, id);
  const noteAction = addNote.bind(null, slug, id);

  // The Advisor sheet (Stage 5, Phase 2): Assign or Change, the org's
  // Admins most recently used first, Clear, and Add Admin, which is the
  // existing invite with the role preset and a way back here with the
  // new person assigned. Admins only; the advisor itself is display and
  // reminders, never a permission.
  const advisorAction = setAdvisorFromAthleteForm.bind(null, slug, id);
  const advisorSheet = canEdit ? (
    <AdvisorSheet
      action={advisorAction}
      field="advisorId"
      title="Advisor"
      trigger={advisor ? "Change" : "Assign"}
      searchLabel="Search Admins"
      currentId={advisor?.id ?? null}
      clearLabel={advisor ? "Clear Advisor" : undefined}
      choices={advisors.map((a) => ({ id: a.id, title: a.name, meta: `${[personLabel(a), a.email].filter(Boolean).join(" · ")}${a.advising ? ` · ${a.advising} ${a.advising === 1 ? "athlete" : "athletes"}` : ""}`, keywords: a.email }))}
      // Inviting an Admin is an owner's (inviteMember, members/new), so
      // the door is offered to the same people who may go through it.
      add={user.role === "owner" ? { href: `/org/${slug}/members/new?role=owner&assignAthleteId=${id}`, label: "Add Admin" } : undefined}
      empty="Nobody here can advise yet. Add an Admin below."
      confirm={`Make {choice} the advisor for ${athlete.name}?${advisor ? ` ${advisor.name} stops advising them.` : ""}`}
      clearConfirm={`Clear the advisor for ${athlete.name}? Nobody advises them until someone is picked.`}
    />
  ) : undefined;

  return (
    <Screen
      title={athlete.name}
      back={{ href: `/org/${slug}/roster`, label: "Athletes" }}
      lede={`${athlete.sport}${athlete.position ? ` · ${athlete.position}` : ""} · ${levelOf(levelFacts, status)}${athlete.gpa != null ? ` · ${Number(athlete.gpa).toFixed(2)} school GPA` : ""}`}
      action={canEdit ? <TextLink href={`/org/${slug}/roster/${id}/edit`}>Edit</TextLink> : undefined}
    >
      {notice && (
        <Notice tone="success" title="Done">
          {notice}
        </Notice>
      )}
      {notice && undoTo && canEdit && (
        <Form action={advisorAction}>
          <Hidden name="advisorId" value={undoTo === "none" ? "" : undoTo} />
          <ConfirmButton tone="change" title="Undo the Advisor Change?" body={undoTo === "none" ? `${athlete.name} goes back to having no advisor.` : `${athlete.name} goes back to their previous advisor.`} confirmLabel="Undo">
            Undo
          </ConfirmButton>
        </Form>
      )}
      {error && <Notice tone="danger" title={error} />}

      {/* Athlete Info: the record itself, first under the name. */}
      <Section label="Athlete Info" count={info.length} role="people" kind="athlete">
        <Card isStatic>
          <Grid2>
            {info.map((f) => (
              <div key={f.label} className="min-w-0">
                <Label>{f.label}</Label>
                <Body weight="semibold">{f.value}</Body>
              </div>
            ))}
          </Grid2>
        </Card>
      </Section>

      {/* Who checks in with this athlete, and the two things they do:
          the thread with the family and the check-in log. First on the
          page (Stage 5, Phase 2), managed where you see it: Assign or
          Change opens the sheet. The advisor is display and reminders
          only, never a permission. */}
      <Section label="Advisor" role="people" kind="people" action={advisor ? advisorSheet : undefined}>
        {advisor ? (
          <Row
            href={advisor.email ? `mailto:${advisor.email}` : undefined}
            leading={<Avatar name={advisor.name} />}
            title={advisor.name}
            meta={`${personLabel(advisor)}${advisor.email ? ` · ${advisor.email}` : ""}`}
            trailing={advisor.email ? <Chevron /> : undefined}
            wrap
          />
        ) : (
          <EmptyState kind="people" title="No Advisor Assigned" action={advisorSheet} />
        )}
        <Row
          href={`/org/${slug}/roster/${id}/messages`}
          kind="message"
          role="contact"
          title="Messages"
          meta={thread ? `${thread.total} ${thread.total === 1 ? "message" : "messages"}${thread.unread > 0 ? ` · ${thread.unread} new` : ""}` : "Nothing sent yet"}
          trailing={<Chevron />}
        />
        <Row
          href={`/org/${slug}/roster/${id}/checkins`}
          kind="clock"
          role="time"
          title="Check-Ins"
          meta={`${lastCheckinOn ? `last on ${longDate(lastCheckinOn)}` : "None yet"}${checkinIsDue ? " · due for one" : ""}`}
          trailing={<Chevron />}
        />
      </Section>

      {/* Work given to this athlete (Stage 5, Phase 4): overdue and due
          soon first, New Assignment to add one, See All for the whole list.
          Not labelled Assign: the Advisor sheet's trigger is Assign, and
          the advisor laws tell the two apart by that word. */}
      <Section
        label="Assignments"
        count={activeAssignments.length}
        role="contact"
        kind="checklist"
        action={assignments.length > assignmentsShown ? <TextLink href={assignHref}>See All</TextLink> : undefined}
      >
        {assignments.length === 0 ? (
          <EmptyState kind="checklist" role="contact" title="No Assignments Yet" action={<LinkButton href={`${assignHref}/new`}>New Assignment</LinkButton>} />
        ) : (
          <>
            {activeAssignments.length === 0 ? (
              <EmptyState kind="check" role="committed" title="Nothing Open" />
            ) : (
              <AssignmentRows slug={slug} rows={activeAssignments.slice(0, assignmentsShown)} today={today} />
            )}
            <LinkButton href={`${assignHref}/new`} variant="secondary">
              New Assignment
            </LinkButton>
          </>
        )}
      </Section>

      <Stack gap={3}>
        {placement ? (
          // Committed, Enrolled, Graduated or Drafted: where they went is
          // the one fact that matters now, so it replaces the stepper.
          // Dave, 2026-09-26.
          <Row
            href={placementHref}
            kind={stageKind(placement.state)}
            role={statusRole(placement.state)}
            title={placement.name ?? (placement.state === "Drafted" ? "Team Not on File" : "School Not on File")}
            meta={meta}
            trailing={
              <>
                <StatusPill status={placement.state} />
                {placementHref && <Chevron />}
              </>
            }
          />
        ) : (
          // The stage line opens this athlete's targets, which is what
          // it is a summary of. Dave, 2026-09-25.
          <Card href={`/org/${slug}/targets?athlete=${id}`}>
            <JourneyStepper result={journey} />
          </Card>
        )}
        {outcomes.length > 0 && (
          <Grid2>
            {outcomes.map((o) => (
              <LinkButton key={o} href={`/org/${slug}/roster/${id}/${o}`} variant="secondary">
                {OUTCOME_LABEL[o]}
              </LinkButton>
            ))}
          </Grid2>
        )}
        {reopen === "screen" && (
          <LinkButton href={`/org/${slug}/roster/${id}/reopen`} variant="secondary">
            Reopen Recruiting
          </LinkButton>
        )}
        {reopen === "confirm" && (
          <Form action={reopenNow}>
            <ConfirmButton title="Reopen Recruiting?" body="The commitment comes off the board and matches score again." confirmLabel="Reopen">
              Reopen Recruiting
            </ConfirmButton>
          </Form>
        )}
      </Stack>

      <Stack gap={3}>
        <Row href={`/org/${slug}/roster/${id}/eligibility`} kind="checklist" role="contact" title="NCAA Eligibility" trailing={<Chevron />} />
        <Row href={`/org/${slug}/roster/${id}/transcript`} kind="course" role="contact" title="Transcript" trailing={<Chevron />} />
        {targets.length > 0 && (
          <Row
            href={`/org/${slug}/roster/${id}/history`}
            kind="school"
            role="place"
            title="Recruiting History"
            meta={`${targets.length} ${targets.length === 1 ? "school" : "schools"}`}
            trailing={<Chevron />}
          />
        )}
      </Stack>

      {tiles.length > 0 && (
        <StatRow>
          {tiles.map((m) => (
            <Stat
              key={m.key}
              value={scoring.measurables[m.key] !== undefined ? formatMetricValue(m.key, scoring.measurables[m.key]) : "None"}
              label={m.label}
              role="contact"
              href={`/org/${slug}/roster/${id}/metrics`}
            />
          ))}
        </StatRow>
      )}

      <Stack gap={3}>
        <Row
          href={`/org/${slug}/roster/${id}/metrics`}
          kind="check"
          role="contact"
          title="Metrics"
          meta={metrics.length === 0 ? "Nothing logged yet" : `${metrics.length} logged · last on ${longDate(lastLogged)}`}
          trailing={<Chevron />}
        />
        {/* The whole row opens the edit screen, so there is no second
            link inside it: an anchor inside an anchor is invalid HTML,
            React refuses to hydrate it, and the tap lands on whichever
            of the two the finger happened to cover. */}
        <Row
          href={canEdit ? `/org/${slug}/roster/${id}/edit` : undefined}
          kind="flag"
          role="committed"
          title="Goal and Budget"
          meta={`${goal} · ${budgetCents ? `${money(budgetCents / 100)} a year` : "No family budget"}${athlete.home_state ? ` · ${athlete.home_state}` : ""}`}
          trailing={canEdit ? <Chevron /> : undefined}
        />
      </Stack>

      {!placement && status === "Inactive" && (
        // Every profile has the section (live test O1, 2026-10-16). An
        // Inactive athlete is not scored, so it says so instead of ranking.
        <Section label="Schools Evaluated" role="place" kind="target">
          <EmptyState kind="target" title="No Matches Yet">
            {`Matches stopped scoring while ${athlete.name} is inactive.`}
          </EmptyState>
        </Section>
      )}

      {!placement && isScoredStatus(status) && (
        // Once Committed or Enrolled, recruiting is over: ranking more
        // schools is noise, and an Inactive athlete is not scored either.
        // Dave, 2026-09-26.
        <Section
          label={evaluatedLabel}
          role="place"
          kind="target"
          action={evaluated.length > 10 ? <TextLink href={`/org/${slug}/roster/${id}/matches`}>See All</TextLink> : undefined}
        >
          {evaluated.length === 0 ? (
            <EmptyState kind="target" title="No Matches Yet" action={canEdit ? <LinkButton href={`/org/${slug}/schools`}>Open Schools</LinkButton> : undefined} />
          ) : (
            <>
              {topFits.map((f, i) => (
                <Row
                  key={f.school_id}
                  href={`/org/${slug}/roster/${id}/matches`}
                  kind="school"
                  role={f.tag === "Conflict" ? "danger" : f.tag === "Safety" ? "committed" : "place"}
                  title={f.school.name}
                  meta={`${f.school.division} · ${f.partial ? partialLabelFor(f) : (f.reasons[0] ?? f.warnings[0] ?? "")}`}
                  trailing={
                    i > 0 && topFits[i - 1].score === f.score && topFits[i - 1].tag === f.tag ? undefined : (
                      <>
                        <Score score={f.score} />
                        <Label tone={TAG_TONE[f.tag as FitTag] ?? "muted"}>{f.tag}</Label>
                      </>
                    )
                  }
                />
              ))}
              {topFits.some((f) => f.partial) && (
                <Notice tone="info" title="Some Scores Are Partial" />
              )}
              <TextLink href={`/org/${slug}/roster/${id}/matches`}>{`See All ${matchFits.length} Matches`}</TextLink>
            </>
          )}
        </Section>
      )}

      {!placement && (
        // Recruiting is over for a placed athlete, so the live list goes
        // with it; the closed schools are on Recruiting History.
        <Section label="Targets" count={openTargets.length} role="place" kind="school" action={canEdit ? <TextLink href={`/org/${slug}/roster/${id}/import-list`}>Import List</TextLink> : undefined}>
          {openTargets.length === 0 ? (
            <EmptyState kind="school" title="No Targets Yet" action={canEdit ? <LinkButton href={`/org/${slug}/roster/${id}/matches`}>Pick from Matches</LinkButton> : undefined} />
          ) : (
            openTargets.map((t) => (
              <Row
                key={t.id}
                href={`/org/${slug}/targets/${t.id}`}
                kind="school"
                role={statusRole(t.status)}
                title={t.school?.name ?? "Unknown School"}
                meta={`${t.school?.division ?? ""}${t.offer_type ? ` · ${t.offer_type} offer${t.offer_scholarship_percent ? ` (${t.offer_scholarship_percent}%)` : ""}` : ""}${t.last ? ` · Last Communication ${longDate(t.last)}` : ""}`}
                trailing={<StatusPill status={t.status} />}
              />
            ))
          )}
        </Section>
      )}


      <Section label="Documents" count={athleteDocs.length} role="accent" kind="document" action={<TextLink href={`/org/${slug}/documents/new?athlete=${id}`}>Add</TextLink>}>
        {athleteDocs.length === 0 ? (
          <EmptyState kind="document" title="No Documents Yet">
            Add one here, or pick this athlete on any document.
          </EmptyState>
        ) : (
          athleteDocs.map((d) => (
            <Row
              key={d.id}
              href={`/org/${slug}/documents/${d.id}`}
              kind="document"
              title={d.title ?? d.label ?? d.file_name}
              meta={[d.title ? d.label : null, d.title || d.label ? d.file_name : null, d.state, longDate(d.created_at)].filter(Boolean).join(" · ")}
              trailing={<Chevron />}
              wrap
            />
          ))
        )}
      </Section>

      {/* Staff only (migration 0040): a dated log, newest first. Notes
          are deleted, never edited, and no family or member screen reads
          them. */}
      <Section label="Notes" count={notes.length} role="accent" kind="note">
        {notes.length === 0 ? (
          <EmptyLine>No Notes Yet</EmptyLine>
        ) : (
          notes.map((n) => (
            <Card key={n.id}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <Label>{[NOTE_CONTEXT_LABEL[n.context] ?? "Note", n.createdAt ? longDate(n.createdAt) : null, n.authorName ?? (n.authorId ? SOMEONE_WHO_LEFT : null)].filter(Boolean).join(" · ")}</Label>
                  <Body>{n.body}</Body>
                </div>
                {canEdit && (
                  <Form action={removeNote.bind(null, slug, id, n.id)}>
                    <ConfirmButton inline title="Delete This Note?" body="It comes off the log for good. Nothing else changes." confirmLabel="Delete">
                      Delete
                    </ConfirmButton>
                  </Form>
                )}
              </div>
            </Card>
          ))
        )}
        {canEdit && <AthleteNoteForm action={noteAction} />}
      </Section>

      {/* Who did what to this athlete, newest first: Admins only, and
          never the text of a note, a message or a document. */}
      <Section
        label="Activity"
        role="accent"
        kind="clock"
        action={recentActivity.length > ACTIVITY_PREVIEW ? <TextLink href={`/org/${slug}/roster/${id}/activity`}>See All</TextLink> : undefined}
      >
        {recentActivity.length === 0 ? (
          <EmptyState kind="clock" title="No Activity Yet" />
        ) : (
          <ActivityRows slug={slug} rows={recentActivity.slice(0, ACTIVITY_PREVIEW)} liveAthletes={new Set([id])} profileLinks={false} />
        )}
      </Section>

      <Section label="Contacts" count={contacts.length} role="people" kind="people">
        {contacts.length === 0 ? (
          <EmptyLine>No Contacts Yet</EmptyLine>
        ) : (
          contacts.map((c) => (
            <Card key={c.id}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <Body weight="bold">{c.name}</Body>
                  <Label>{CONTACT_ROLE_LABEL[c.role] ?? c.role}</Label>
                  {(c.email || c.phone) && (
                    <Label>
                      {c.email && <TextLink href={`mailto:${c.email}`}>{c.email}</TextLink>}
                      {c.email && c.phone ? " · " : ""}
                      {c.phone && <TextLink href={`tel:${c.phone.replace(/[^0-9+]/g, "")}`}>{c.phone}</TextLink>}
                    </Label>
                  )}
                  {c.notes && <Label>{c.notes}</Label>}
                </div>
                {canEdit && (
                  <div className="flex flex-col items-end gap-1">
                    <TextLink href={`/org/${slug}/roster/${id}/contacts/${c.id}/edit`}>Edit</TextLink>
                    <Form action={deleteContactAction.bind(null, c.id)}>
                      <ConfirmButton inline title={`Remove ${c.name}?`} body="They come off this athlete's contacts. Nothing else changes." confirmLabel="Remove">
                        Remove
                      </ConfirmButton>
                    </Form>
                  </div>
                )}
              </div>
            </Card>
          ))
        )}
        {canEdit && (
          <div>
            <ContactForm action={contactAction} schools={schools} coaches={coaches} />
          </div>
        )}
      </Section>

      <Section label="Athlete Logins" count={family.length} role="people" kind="people">
        {family.length === 0 ? (
          <EmptyState kind="people" title="No Athlete Login Yet" action={canEdit ? <LinkButton href={`/org/${slug}/roster/${id}/family/new`}>Invite Athlete</LinkButton> : undefined} />
        ) : (
          family.map((g) => (
            // Opens the link itself: who they are to this athlete, Unlink,
            // and linking them to another athlete (audit crud F7).
            <Row
              key={g.userId}
              href={canEdit ? `/org/${slug}/roster/${id}/family/${g.userId}` : undefined}
              leading={<Avatar name={g.person!.full_name || g.person!.email} />}
              title={g.person!.full_name || g.person!.email}
              meta={`${relationshipLabel(g.relationship)} · ${g.person!.email}`}
              trailing={canEdit ? <Chevron /> : undefined}
              wrap
            />
          ))
        )}
        {/* With nobody linked yet the empty state above already carries
            this button; a second one beside it is the same link twice. */}
        {canEdit && family.length > 0 && (
          <LinkButton href={`/org/${slug}/roster/${id}/family/new`} variant="secondary">
            Invite Athlete
          </LinkButton>
        )}
      </Section>

      {canEdit && (
        // Audit crud F1: a test record, a duplicate, or a family that asks
        // for the record to go. It leaves every list at once.
        <Form action={removeAthlete.bind(null, slug, id)}>
          <ConfirmButton title={`Remove ${athlete.name}?`} body="They come off the roster, Today, the Targets board and their athlete logins, and their matches are cleared." confirmLabel="Remove Athlete">
            Remove Athlete
          </ConfirmButton>
        </Form>
      )}
    </Screen>
  );
}
