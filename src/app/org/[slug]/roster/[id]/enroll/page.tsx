import { orgToday } from "@/lib/datetime/today";
import { notFound } from "next/navigation";
import { getOrgBySlug } from "@/lib/org/membership";
import { orgEditsSharedDirectory, requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/server";
import { markEnrolled } from "@/lib/actions/enrollment";
import { EnrollForm } from "@/components/EnrollForm";
import { StatusPill } from "@/components/StatusPill";
import { statusRole } from "@/components/statusHue";
import { currentSchoolOf, nextOutcomes } from "@/lib/placement";
import { statusOf } from "@/lib/data/athleteStatus";
import { Row, Screen, Section } from "@/components/kit";
import { readAll } from "@/lib/data/readAll";

interface TargetRow {
  id: string;
  status: string;
  schools: { name: string } | { name: string }[] | null;
}

function unwrap<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

// Enrolling is the one event that closes high school recruiting for
// good (Dave, 2026-09-26). A Committed target names the school; without
// one (an athlete already in college before this org tracked them) the
// form asks, defaulting to their Current School. Shows exactly what
// closes before it happens.
export default async function EnrollAthletePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const org = await getOrgBySlug(slug);
  if (!org) notFound();
  const user = await requireRole(org.id, STAFF_ROLES);
  const canAddSchool = user.role === "owner" && (await orgEditsSharedDirectory(org.id));

  const supabase = await createClient();
  const { data: athlete } = await supabase.from("athletes").select("id, name, status, recruit_type, first_full_time_enrollment, detail").eq("id", id).eq("org_id", org.id).is("deleted_at", null).maybeSingle();
  if (!athlete) notFound();
  if (!nextOutcomes(await statusOf(supabase, org.id, athlete)).includes("enroll")) notFound();

  const { data: targetRows } = await supabase.from("recruiting_targets").select("id, status, schools(name)").eq("athlete_id", id).eq("org_id", org.id);
  const targets = ((targetRows ?? []) as TargetRow[]).map((t) => ({ id: t.id, status: t.status, schoolName: unwrap(t.schools)?.name ?? "Unknown School" }));
  const committed = targets.find((t) => t.status === "Committed");
  const closing = targets.filter((t) => t.status !== "Committed" && t.status !== "Not Interested");

  // No Committed target: ask which school rather than enrolling them
  // nowhere. The athlete's own Current School is the default.
  let schoolChoice = null;
  if (!committed) {
    const { data: schoolRows } = await readAll((from, to) => supabase.from("schools").select("id, name, division").order("name").order("id").range(from, to));
    // A transfer whose Current School matched a school on file
    // (Stage 4) has that row picked already.
    const detail = athlete.detail as { kind?: string; currentSchoolId?: unknown } | null;
    schoolChoice = {
      currentSchool: currentSchoolOf(athlete.detail),
      schools: (schoolRows ?? []) as { id: string; name: string; division: string }[],
      selectedId: detail?.kind === "transfer" && typeof detail.currentSchoolId === "string" ? detail.currentSchoolId : null,
      canAddSchool,
    };
  }

  const today = orgToday();

  return (
    <Screen title="Mark Enrolled" back={{ href: `/org/${slug}/roster/${id}`, label: athlete.name }}>
      {committed && (
        <Row href={`/org/${slug}/targets/${committed.id}`} kind="school" role={statusRole("Committed")} title={committed.schoolName} trailing={<StatusPill status="Committed" />} />
      )}

      {closing.length > 0 && (
        <Section label="Will Close" count={closing.length} role="place" kind="school">
          {closing.map((t) => (
            <Row key={t.id} href={`/org/${slug}/targets/${t.id}`} kind="school" role={statusRole(t.status)} title={t.schoolName} trailing={<StatusPill status={t.status} />} />
          ))}
        </Section>
      )}

      <EnrollForm action={markEnrolled.bind(null, slug, id)} today={today} schoolChoice={schoolChoice} />
    </Screen>
  );
}
