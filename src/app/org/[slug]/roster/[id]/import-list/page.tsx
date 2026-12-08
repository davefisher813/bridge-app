import { notFound } from "next/navigation";
import { getOrgBySlug } from "@/lib/org/membership";
import { requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/server";
import { importCollegeList } from "@/lib/actions/collegeList";
import { CollegeListImportForm } from "@/components/CollegeListImportForm";
import { MAX_LIST_ROWS } from "@/lib/import/collegeList";
import { Label, Screen, Section, Stack } from "@/components/kit";

export const dynamic = "force-dynamic";

// Import an athlete's college list (B11, 2026-11-29): the Assignment 3
// tabs (Four-Year Schools, JUCOs), exported as CSV or pasted, onto this
// athlete's board. Admins only, like adding a target.
export default async function ImportCollegeListPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const org = await getOrgBySlug(slug);
  if (!org) notFound();
  await requireRole(org.id, STAFF_ROLES);

  const supabase = await createClient();
  const { data } = await supabase.from("athletes").select("id, name").eq("id", id).eq("org_id", org.id).is("deleted_at", null).maybeSingle();
  const athlete = data as { id: string; name: string } | null;
  if (!athlete) notFound();

  const action = importCollegeList.bind(null, slug, athlete.id);

  return (
    <Screen title="Import College List" back={{ href: `/org/${slug}/roster/${athlete.id}`, label: athlete.name }} lede={`Each school row becomes a target on ${athlete.name}'s board.`}>
      <Section label="The Columns" role="place" kind="document">
        <Stack gap={2}>
          <Label>The Assignment 3 tab as it is: School Name, Division, City, State, Conference or Region, Coach Name, Coach Role, Coach Email, Coach Phone, Status, Last Communication, Visit Date, Notes. Only School Name is required.</Label>
          <Label>The school is found by its full name or the shorter name it has on file (Columbia University finds Columbia); a name that could mean two schools is refused. Status is one of Target, In Contact, Visit, Offer or Not Interested; blank is Target. A commitment is marked on the target itself.</Label>
          <Label>A cell that is not a date or an email where one belongs is kept in the notes, with a warning.</Label>
          <Label>{`A row that cannot be used is listed with the reason, and the rest still import. Up to ${MAX_LIST_ROWS} schools per file.`}</Label>
        </Stack>
      </Section>
      <Section label="Import" role="accent" kind="school">
        <CollegeListImportForm action={action} />
      </Section>
    </Screen>
  );
}
