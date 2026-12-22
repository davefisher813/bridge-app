import { orgToday } from "@/lib/datetime/today";
import { notFound } from "next/navigation";
import { getOrgBySlug } from "@/lib/org/membership";
import { orgEditsSharedDirectory, requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/server";
import { markGraduated } from "@/lib/actions/enrollment";
import { EnrollForm } from "@/components/EnrollForm";
import { StatusPill } from "@/components/StatusPill";
import { statusRole } from "@/components/statusHue";
import { currentSchoolOf, nextOutcomes } from "@/lib/placement";
import { statusOf } from "@/lib/data/athleteStatus";
import { Row, Screen } from "@/components/kit";
import { readAll } from "@/lib/data/readAll";

// Graduated from college (Dave, 2026-09-26), named by the school they
// were at. Asks for one only when nothing names it. Open to any status
// but Graduated and Drafted since 2026-09-27, so an alumnus left
// Inactive can be marked Graduated.
export default async function GraduateAthletePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const org = await getOrgBySlug(slug);
  if (!org) notFound();
  const user = await requireRole(org.id, STAFF_ROLES);
  const canAddSchool = user.role === "owner" && (await orgEditsSharedDirectory(org.id));

  const supabase = await createClient();
  const { data: athlete } = await supabase.from("athletes").select("id, name, status, recruit_type, first_full_time_enrollment, detail").eq("id", id).eq("org_id", org.id).is("deleted_at", null).maybeSingle();
  if (!athlete) notFound();
  if (!nextOutcomes(await statusOf(supabase, org.id, athlete)).includes("graduate")) notFound();

  const { data: committedRow } = await supabase.from("recruiting_targets").select("id, schools(name)").eq("athlete_id", id).eq("org_id", org.id).eq("status", "Committed").maybeSingle();
  const committed = committedRow as { id: string; schools: { name: string } | { name: string }[] | null } | null;
  const committedName = committed ? ((Array.isArray(committed.schools) ? committed.schools[0] : committed.schools)?.name ?? "Unknown School") : null;
  const currentSchool = currentSchoolOf(athlete.detail);

  let schoolChoice = null;
  if (!committed && !currentSchool) {
    const { data: schoolRows } = await readAll((from, to) => supabase.from("schools").select("id, name, division").order("name").order("id").range(from, to));
    schoolChoice = { currentSchool: null, schools: (schoolRows ?? []) as { id: string; name: string; division: string }[], canAddSchool };
  }

  const today = orgToday();

  return (
    <Screen title="Mark Graduated" back={{ href: `/org/${slug}/roster/${id}`, label: athlete.name }}>
      {committed && committedName && <Row href={`/org/${slug}/targets/${committed.id}`} kind="school" role={statusRole("Enrolled")} title={committedName} trailing={<StatusPill status="Enrolled" />} />}
      {!committed && currentSchool && <Row href={`/org/${slug}/roster/${id}/edit`} kind="school" role={statusRole("Enrolled")} title={currentSchool} trailing={<StatusPill status="Enrolled" />} />}
      <EnrollForm action={markGraduated.bind(null, slug, id)} today={today} schoolChoice={schoolChoice} schoolLabel="Graduated From" dateName="graduatedOn" dateLabel="Graduated On" submitLabel="Mark Graduated" />
    </Screen>
  );
}
