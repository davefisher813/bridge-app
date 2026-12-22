import { lastCommunication } from "@/lib/data/lastCommunication";
import { longDate } from "@/lib/copy/dates";
import { notFound } from "next/navigation";
import { getOrgBySlug } from "@/lib/org/membership";
import { requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/server";
import {
  athleteRowToFitAthlete,
  communicationsToSignals,
  schoolRowToFitSchool,
  targetOfferToSignal,
  transferWindowRowToFit,
  visitsToVisitCount,
  type AthleteRow,
  type SchoolRow,
  type TransferWindowRow,
} from "@/lib/data/fitAdapters";
import { loadFitsForPairs, rowToFit } from "@/lib/data/fits";
import type { FitTag } from "@/lib/fit/types";
import { committedByAthlete, effectiveStatus, isPlacedStatus, isScoredStatus, placementAthlete } from "@/lib/placement";
import { AddButton, BulkAction, BulkCheck, BulkSelect, EmptyState, Label, LinkButton, Row, Score, Screen, Section, SelectField, TextLink, Notice } from "@/components/kit";
import { bulkChangeTargetStatus, bulkRemoveTargets } from "@/lib/actions/targetsBulk";
import { BULK_STATUSES } from "@/lib/bulk/targets";
import { SearchField } from "@/components/SearchField";
import { StatusPill } from "@/components/StatusPill";
import { stageKind, statusRole } from "@/components/statusHue";

type BoardAthlete = AthleteRow & { status: string; first_full_time_enrollment: string | null; deleted_at?: string | null };

interface TargetRow {
  id: string;
  status: string;
  coach_name: string | null;
  offer_type: string | null;
  offer_scholarship_percent: number | null;
  athletes: BoardAthlete | BoardAthlete[] | null;
  schools: SchoolRow | SchoolRow[] | null;
}

// Fixed display order, not alphabetical: this is the pipeline a target
// actually moves through. Not Interested sits last since it's the one
// state that isn't forward progress.
const STATUS_ORDER = ["Target", "In Contact", "Visit", "Offer", "Committed", "Not Interested"] as const;

// The score above this tag already says how good the fit is, so the
// tag is low-weight text rather than a third colour-coded thing. Red is
// deliberately absent: it belongs to actions now, not to a rating.
const TAG_TONE: Record<FitTag, "committed" | "ink" | "muted" | "danger"> = {
  Safety: "committed",
  Target: "ink",
  "Not a Match": "muted",
  Reach: "muted",
  Conflict: "danger",
  Unknown: "muted",
};

function unwrap<T>(value: T | T[] | null): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value;
}

// The recruiting board: every school an org is pursuing for every
// athlete, grouped by status, with the stored fit from
// athlete_school_fits (docs/MATCHING_CONTRACT.md: a screen reads rows,
// the action that changed an input recomputes them). A placed or
// Inactive athlete has no row and shows their status where the score
// would sit.
export default async function BoardPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams?: Promise<{ q?: string; status?: string; athlete?: string; notice?: string; error?: string }> }) {
  const { slug } = await params;
  const sp = searchParams ? await searchParams : {};
  const q = sp.q?.trim().toLowerCase() ?? "";
  // A stage from Today's tiles, or one athlete from their page. Both
  // land here rather than on a list that ignores what was tapped.
  const status = (STATUS_ORDER as readonly string[]).includes(sp.status ?? "") ? sp.status! : "";
  const athleteId = sp.athlete?.trim() ?? "";
  const org = await getOrgBySlug(slug);
  if (!org) notFound();

  const user = await requireRole(org.id, STAFF_ROLES);
  const canEdit = (STAFF_ROLES as string[]).includes(user.role);

  const supabase = await createClient();

  const [{ data: targets }, { data: commRows }, { data: visitRows }] = await Promise.all([
    supabase
      .from("recruiting_targets")
      .select(
        "id, status, coach_name, offer_type, offer_scholarship_percent, athletes(id, org_id, recruit_type, name, sport, position, status, first_full_time_enrollment, deleted_at, gpa, gpa_verified, detail, measurables, is_international, toefl_score, ielts_score, f1_visa_status, ncaa_eligibility_status), schools(id, name, division, conference, sports_sponsored, academics, financials, athletics, conflicts, profile_date)"
      )
      .eq("org_id", org.id)
      .order("created_at", { ascending: false }),
    supabase.from("target_communications").select("target_id, kind, occurred_on").eq("org_id", org.id),
    supabase.from("target_visits").select("target_id").eq("org_id", org.id),
  ]);

  // Stored fits, one read for the whole board. docs/MATCHING_CONTRACT.md:
  // a screen reads rows, it never scores.
  // A removed athlete (Remove Athlete, a soft delete) leaves the board
  // with them; their targets stay in the table for the record.
  // A placed athlete (Committed, Enrolled, Graduated, Drafted) shows only
  // their commitment: every other target is recruiting history, on the
  // athlete's Recruiting History screen, not work on the board (Dave,
  // 2026-09-27, on Derek's Yale and Bucknell under Not Interested).
  // Placed by the same rule as the roster: the board holds every one of
  // the org's targets, so the commitments are read from it.
  const committed = committedByAthlete(((targets ?? []) as TargetRow[]).map((t) => ({ id: t.id, athlete_id: unwrap(t.athletes)?.id ?? "", status: t.status })));
  const statusFor = (a: BoardAthlete) => effectiveStatus(placementAthlete(a), committed.get(a.id) ?? []);
  const targetRows = ((targets ?? []) as TargetRow[]).filter((t) => {
    const a = unwrap(t.athletes);
    if (!a || a.deleted_at) return false;
    return !isPlacedStatus(statusFor(a)) || t.status === "Committed";
  });
  const fits = await loadFitsForPairs(
    supabase,
    org.id,
    targetRows.map((t) => ({ athleteId: unwrap(t.athletes)?.id ?? "", schoolId: unwrap(t.schools)?.id ?? "" })),
  );

  // One batched query for every target's log, grouped in memory, rather
  // than a query per row. The counts are chips on the row, never part of
  // the score.
  const commsByTarget = new Map<string, { target_id: string; kind: string; occurred_on: string | null }[]>();
  for (const row of commRows ?? []) {
    const list = commsByTarget.get(row.target_id) ?? [];
    list.push(row);
    commsByTarget.set(row.target_id, list);
  }

  const visitsByTarget = new Map<string, { target_id: string }[]>();
  for (const row of visitRows ?? []) {
    const list = visitsByTarget.get(row.target_id) ?? [];
    list.push(row);
    visitsByTarget.set(row.target_id, list);
  }

  const rows = targetRows
    .map((t) => {
      const athleteRow = unwrap(t.athletes);
      const schoolRow = unwrap(t.schools);
      if (!athleteRow || !schoolRow) return null;

      const athlete = athleteRowToFitAthlete(athleteRow);
      const school = schoolRowToFitSchool(schoolRow);
      const signals = {
        ...communicationsToSignals(commsByTarget.get(t.id) ?? []),
        visitCount: visitsToVisitCount(visitsByTarget.get(t.id) ?? []),
        offer: targetOfferToSignal(t),
      };
      const stored = fits.get(`${athlete.id}:${school.id}`);
      const fit = stored ? { ...rowToFit(stored), signals } : null;

      const last = lastCommunication(commsByTarget.get(t.id) ?? []);

      return { last, id: t.id, athleteId: athlete.id, athleteStatus: statusFor(athleteRow), status: t.status, coachName: t.coach_name, athleteName: athlete.name, athleteSport: athlete.sport, schoolName: school.name, schoolDivision: school.division, fit };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  // Athlete, school, sport or coach. Filtered here rather than in the
  // query so the groups, the counts and the empty state agree.
  const searched = q ? rows.filter((r) => `${r.athleteName} ${r.schoolName} ${r.athleteSport} ${r.coachName ?? ""}`.toLowerCase().includes(q)) : rows;
  const shown = searched.filter((r) => (!status || r.status === status) && (!athleteId || r.athleteId === athleteId));
  const narrowedBy = [status ? status : null, athleteId ? (rows.find((r) => r.athleteId === athleteId)?.athleteName ?? "one athlete") : null].filter(Boolean).join(" · ");

  const grouped: { status: string; rows: typeof rows }[] = STATUS_ORDER.map((status) => ({ status, rows: shown.filter((r) => r.status === status) })).filter(
    (g) => g.rows.length > 0
  );

  const unknownStatusRows = shown.filter((r) => !(STATUS_ORDER as readonly string[]).includes(r.status));
  if (unknownStatusRows.length > 0) grouped.push({ status: "Other", rows: unknownStatusRows });

  return (
    <Screen
      title="Targets"
      lede={narrowedBy ? `${shown.length} of ${rows.length}, ${narrowedBy}` : undefined}
      action={canEdit ? <AddButton href={`/org/${slug}/targets/new`} label="Add" /> : undefined}
    >
      {/* What a bulk change did, and what it skipped, lands here. */}
      {(sp.notice || sp.error) && <Notice tone={sp.error ? "danger" : "success"} title={sp.error ?? sp.notice} />}
      {narrowedBy && <TextLink href={`/org/${slug}/targets`}>Show Every Target</TextLink>}
      {(rows.length > 5 || q) && <SearchField initial={q} placeholder="An athlete, a school, a sport or a coach" />}
      {shown.length === 0 ? (
        <>
          <EmptyState kind="target" title={q || narrowedBy ? "Nothing Matches" : "No Recruiting Targets Yet"} action={!q && canEdit && <LinkButton href={`/org/${slug}/targets/new`}>Add the First Target</LinkButton>} />
        </>
      ) : (
        <BulkSelect
          ids={shown.map((r) => r.id)}
          noun="target"
          actions={
            <>
              <BulkAction
                action={bulkChangeTargetStatus.bind(null, slug)}
                label="Change Status"
                noun="target"
                question="Change Status For {n}"
                confirmLabel="Change Status"
                hint="Offer and Committed are set one target at a time, and so are targets already on Offer or Committed. Placed athletes are skipped. Anything skipped is counted afterwards."
                fields={
                  <SelectField name="status" label="New Status" defaultValue={BULK_STATUSES[0]}>
                    {BULK_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </SelectField>
                }
              />
              <BulkAction
                action={bulkRemoveTargets.bind(null, slug)}
                label="Remove Targets"
                noun="target"
                question="Remove {n}"
                confirmLabel="Remove Targets"
                destructive
                hint="Each target's contact log and visits are removed with it. This cannot be undone. Committed targets are skipped; remove those one at a time."
              />
            </>
          }
        >
          {grouped.map((group) => (
          <Section key={group.status} label={group.status} count={group.rows.length} role={statusRole(group.status)} kind={stageKind(group.status)}>
            {/* Every row opens the read view, whatever the role. It used
                to link to the edit form and only for staff, so a member
                could see a score and had no way to find out what it was
                made of. */}
            {group.rows.map((r) => (
              <Row
                key={r.id}
                select={<BulkCheck id={r.id} label={`${r.athleteName} to ${r.schoolName}`} />}
                href={`/org/${slug}/targets/${r.id}`}
                kind="school"
                role={statusRole(r.status)}
                title={r.athleteName}
                meta={`${r.schoolName} · ${r.athleteSport} · ${r.schoolDivision}${r.coachName ? ` · ${r.coachName}` : ""}${r.last ? ` · Last Communication ${longDate(r.last)}` : ""}`}
                trailing={
                  !isScoredStatus(r.athleteStatus) ? (
                    <StatusPill status={r.athleteStatus} />
                  ) : r.fit ? (
                    <>
                      <Score score={r.fit.score} />
                      <Label tone={TAG_TONE[r.fit.tag]}>{r.fit.tag}</Label>
                    </>
                  ) : (
                    <Label>Not Scored Yet</Label>
                  )
                }
              />
            ))}
          </Section>
          ))}
        </BulkSelect>
      )}
    </Screen>
  );
}
