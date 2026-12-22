"use server";

// Writes an athlete's college list (B11). The plan is pure
// (src/lib/import/collegeList.ts); this reads what the plan needs, then
// writes one row at a time, so a row the database refuses fails that row
// with the reason and the rest still land. Nothing half-writes a row:
// the target goes first, and only a target that landed gets its coach
// contact.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { getOrgBySlug } from "@/lib/org/membership";
import { requireNotViewing } from "@/lib/data/viewAs";
import { activitySummary, logActivity } from "@/lib/data/activity";
import { planCollegeList, planSummary, type IgnoredColumn, type ListSchool } from "@/lib/import/collegeList";
import { readAll } from "@/lib/data/readAll";

export interface ImportedRow {
  line: number;
  school: string;
  outcome: "add" | "skip" | "fail";
  reason: string;
  warnings: string[];
}

export interface CollegeListState {
  error: string | null;
  done: boolean;
  added: number;
  skipped: number;
  failed: number;
  rows: ImportedRow[];
  ignoredColumns: IgnoredColumn[];
}

const EMPTY: Omit<CollegeListState, "error"> = { done: false, added: 0, skipped: 0, failed: 0, rows: [], ignoredColumns: [] };

// A file or a paste, whichever was given. A file wins when both are.
async function readInput(formData: FormData): Promise<string | null> {
  const file = formData.get("file");
  if (file && typeof file !== "string" && file.size > 0) return await file.text();
  const pasted = String(formData.get("text") ?? "").trim();
  return pasted || null;
}

export async function importCollegeList(slug: string, athleteId: string, _prev: CollegeListState, formData: FormData): Promise<CollegeListState> {
  await requireNotViewing();
  const org = await getOrgBySlug(slug);
  if (!org) redirect("/unauthorized");
  const user = await requireRole(org.id, STAFF_ROLES);
  const supabase = await createClient();

  const { data: athleteRow } = await supabase.from("athletes").select("id, name").eq("id", athleteId).eq("org_id", org.id).is("deleted_at", null).maybeSingle();
  const athlete = athleteRow as { id: string; name: string } | null;
  if (!athlete) return { ...EMPTY, error: "That athlete is not on this org's roster." };

  const text = await readInput(formData);
  if (!text) return { ...EMPTY, error: "Choose a CSV file, or paste the list, first." };

  const [{ data: schoolRows }, { data: targetRows }, { data: contactRows }] = await Promise.all([
    readAll((from, to) => supabase.from("schools").select("id, name, division").order("id").range(from, to)),
    supabase.from("recruiting_targets").select("school_id").eq("org_id", org.id).eq("athlete_id", athlete.id),
    supabase.from("contacts").select("name, school_id").eq("org_id", org.id).eq("athlete_id", athlete.id),
  ]);
  const plan = planCollegeList(text, {
    schools: (schoolRows ?? []) as ListSchool[],
    onBoard: new Set(((targetRows ?? []) as { school_id: string }[]).map((t) => t.school_id)),
    contactKeys: new Set(((contactRows ?? []) as { name: string; school_id: string | null }[]).map((c) => `${c.name.replace(/\s+/g, " ").trim().toLowerCase()}|${c.school_id}`)),
  });
  if (plan.fileError) return { ...EMPTY, error: plan.fileError };

  const rows: ImportedRow[] = [];
  for (const r of plan.rows) {
    const base = { line: r.line, school: r.school, warnings: [...r.warnings] };
    if (r.outcome !== "add" || !r.target) {
      rows.push({ ...base, outcome: r.outcome, reason: r.reason });
      continue;
    }
    const { data: created, error } = await supabase
      .from("recruiting_targets")
      .insert({
        org_id: org.id,
        athlete_id: athlete.id,
        school_id: r.target.schoolId,
        status: r.target.status,
        coach_name: r.target.coachName,
        notes: r.target.notes,
        visit_date: r.target.visitDate,
      })
      .select("id")
      .single();
    if (error || !created) {
      const reason = error?.code === "23505" ? "Already on this athlete's board. Nothing was changed." : `The board refused this row: ${error?.message ?? "no reason was given"}.`;
      rows.push({ ...base, outcome: error?.code === "23505" ? "skip" : "fail", reason });
      continue;
    }
    if (r.contact) {
      const { error: contactError } = await supabase.from("contacts").insert({
        org_id: org.id,
        athlete_id: athlete.id,
        name: r.contact.name,
        role: "college_coach",
        school_id: r.contact.schoolId,
        email: r.contact.email,
        phone: r.contact.phone,
        notes: r.contact.notes,
      });
      if (contactError) base.warnings.push(`The target was added, but the coach contact was not: ${contactError.message}.`);
    }
    await logActivity(supabase, {
      orgId: org.id,
      actorId: user.id,
      athleteId: athlete.id,
      action: "target_added",
      subjectType: "target",
      subjectId: (created as { id: string }).id,
      summary: activitySummary("target_added", { name: athlete.name, school: r.target.schoolName }),
    });
    rows.push({ ...base, outcome: "add", reason: r.reason });
  }

  revalidatePath(`/org/${slug}/targets`);
  revalidatePath(`/org/${slug}`);
  revalidatePath(`/org/${slug}/roster/${athlete.id}`);
  return { error: null, done: true, ...planSummary(rows), rows, ignoredColumns: plan.ignoredColumns };
}
