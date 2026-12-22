import { notFound, redirect } from "next/navigation";
import { NO_CONFIDENCE_LINE, OUTCOME_LABEL, readingIsEmpty, shownConfidence } from "@/lib/docai/outcome";
import { documentDisplayName } from "@/lib/documents/title";
import { LockedDocumentScreen } from "@/components/LockedDocument";
import { lockedDocumentById } from "@/lib/data/lockedDocuments";
import { getOrgBySlug } from "@/lib/org/membership";
import { requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/server";
import { renameDocument } from "@/lib/actions/documentTitle";
import { applyDocument, deleteDocument, discardDocument, fileDocumentAs, isStubbedModel, linkDocumentToAthlete, moveDocumentAndStay, readDocumentAgain } from "@/lib/actions/documents";
import { CONTRADICTION_PREFIX } from "@/lib/docai/identity";
import { documentTypeLabel, isReaderType, READER_TYPES, readerTypeOf } from "@/lib/documents/fileTypes";
import { ageOf, isStaleProcessing } from "@/lib/data/documentState";
import { applyRefusal, isStubReading } from "@/lib/data/readBy";
import { editableFields } from "@/lib/data/extractedEdit";
import type { DocCategoryId } from "@/lib/docai/types";
import { loadReadyAuthority, loadReadyControl } from "@/lib/data/docApprovers";
import { AREA_COVERS, AREA_LABEL, mayMarkReady, OPEN_AUTHORITY, readyRefusal, waitingOnLine, waitingTitle } from "@/lib/documents/approvers";
import { Avatar, Body, Button, Card, Chip, ConfirmButton, DownloadLink, Field, Form, Hidden, Label, LinkButton, Meter, Notice, OpenFileLink, Photo, Row, Screen, Section, SelectField, Stack, TextLink, TextPreview } from "@/components/kit";
import { LifecycleChip } from "@/components/LifecycleChip";
import { longDate } from "@/lib/copy/dates";
import { formatBytes, formatLabelOf, readerCanRead, readerTextBlocker, type VaultFormat } from "@/lib/vault/format";
import { documentState, isLifecycle, isStaleProcessing as isStaleLifecycle, outcomeOf, type Lifecycle } from "@/lib/vault/lifecycle";
import { capPreviewText, pageFormatOf, previewKindOf, storedFormatOf } from "@/lib/vault/preview";
import { readerText } from "@/lib/vault/textExtract";
import { Note } from "@/components/EligibilityVerdict";
import type { Role } from "@/components/statusHue";
import { DocumentSuggestions } from "@/components/DocumentSuggestions";
import { setDocumentIdentity, suggestDocumentAgain } from "@/lib/actions/documentIdentity";
import type { IdentityCandidate } from "@/lib/docai/suggest";
import { plainText } from "@/lib/docai/plainLanguage";
import { figureText } from "@/lib/docai/figures";

// Read Again runs the model from this page's form, and a real model call
// on a scanned transcript can run past a minute: the same limit as the
// upload page, or Vercel kills the reading partway.
export const maxDuration = 300;

// One document: what was read off it, who it matched, and what happens
// next. Three shapes depending on where the pipeline routed it, because
// "applied on its own", "needs a human" and "refused" need different
// things from the reader. See docs/STYLING_CATALOG.md for the treatments.

interface DocDetail {
  id: string;
  linked_athlete_id: string | null;
  file_name: string;
  title: string | null;
  file_size: number;
  page_count: number | null;
  category: string | null;
  requested_category: string | null;
  filed_as: string | null;
  detected_type: string | null;
  source_role: string;
  status: string;
  route: string | null;
  failure_stage: string | null;
  failure_reason: string | null;
  extracted: Record<string, unknown> | null;
  provenance: { confidence?: number; modelConfidence?: number | null; legibility?: number | null } | null;
  triage: { legibilityScore?: number; issues?: string[]; reason?: string } | null;
  candidates: { athleteId: string; name: string; score: number; reasons: string[] }[] | null;
  athlete_id: string | null;
  // Null when the reading applied itself.
  applied_by: string | null;
  athletes: { name: string; deleted_at?: string | null } | { name: string; deleted_at?: string | null }[] | null;
  undo_note: string | null;
  read_by: string | null;
  created_at: string;
  // The vault (migration 0048).
  lifecycle: string;
  lifecycle_changed_at: string | null;
  format: string | null;
  media_type: string;
  review_reason: string | null;
  uploaded_by: string | null;
  content_hash: string | null;
  original_paths: string[] | null;
  storage_paths: string[] | null;
  // What an Athlete login wrote with a file it sent (migration 0066).
  family_note: string | null;
  // Piece 2 (migration 0073).
  suggested_type: string | null;
  suggested_type_confidence: number | null;
  suggested_type_reasons: string[] | null;
  identity_status: string | null;
  identity_candidates: IdentityCandidate[] | null;
  subject_athlete_id: string | null;
}

// Every type's name, from the one list the upload form and File As use
// (fileTypes.ts), so Board Document and Other read as themselves and not
// as their ids ("other Read"). Film is a type the reader refuses.
const CATEGORY_LABEL: Record<string, string> = {
  ...Object.fromEntries(READER_TYPES.map((t) => [t.id, t.label])),
  film: "Film",
};

// "a" or "an" before a type's name.
// The fingerprint stays one string to copy, and may wrap between groups of
// eight on a narrow screen (<wbr> is a place to break, not a character).
const wrappable = (hash: string) => (hash.match(/.{1,8}/g) ?? []).flatMap((g, i) => (i === 0 ? [g] : [<wbr key={i} />, g]));
const withArticle = (label: string) => `${/^[aeiou]/i.test(label) ? "an" : "a"} ${label}`;

const REMOVED_ATHLETE = "Removed Athlete";

const SOURCE_LABEL: Record<string, string> = {
  admin: "an Admin",
  coordinator: "you",
  email: "email",
  parent: "a parent",
  athlete: "the athlete",
};

// Only the fields worth showing a human, in the order they matter. A raw
// jsonb dump would technically be more complete and considerably less
// useful.
// Each is a row title, so each is Title Case (copyLaws).
const FIELD_LABEL: Record<string, string> = {
  gpa: "GPA",
  gpaScale: "GPA Scale",
  gradYear: "Grad Year",
  courseLoad: "Course Load",
  apCount: "AP Courses",
  honorsCount: "Honors Courses",
  ibCount: "IB Courses",
  dualCount: "Dual Enrollment",
  satTotal: "SAT Total",
  actComposite: "ACT Composite",
  testDate: "Test Date",
  school: "School",
  studentName: "Name on Document",
  offerType: "Offer Type",
  scholarshipPercent: "Scholarship",
  totalCostOfAttendance: "Cost of Attendance",
  grantAid: "Grant Aid",
  recommenderName: "Recommender",
  recommenderTitle: "Their Role",
  recommenderOrg: "Their Organization",
  recType: "Kind of Letter",
  tone: "Tone",
  letterDate: "Letter Date",
  summary: "Summary",
  college: "College",
  offerDate: "Offer Date",
  decisionDeadline: "Decide By",
  coachName: "Coach",
  isOfficial: "Official",
  documentType: "Document Type",
  academicYear: "Academic Year",
  netCost: "Net Cost",
  efc: "EFC",
  sai: "SAI",
  tests: "Tests",
  awards: "Awards",
  source: "Measured By",
  eventName: "Event",
  measuredOn: "Measured On",
  metrics: "Metrics",
  // Athlete Profile, Board Document and Other (Oct 11).
  position: "Position",
  heightIn: "Height (in)",
  weightLb: "Weight (lb)",
  desiredMajor: "Desired Major",
  hometown: "Hometown",
  suggestedType: "Suggested Type",
  documentKind: "Kind of Document",
  title: "Title",
  organization: "Organization",
  effectiveDate: "Effective",
  adoptionDate: "Adopted",
  people: "People Named",
  organizations: "Organizations",
  dates: "Dates",
  amounts: "Figures",
  deadlines: "Deadlines",
  actionItems: "Action Items",
  keyFacts: "Key Facts",
};

// What applying each type does, and what discarding puts back. The
// transcript wording is the original; the rest arrived with the four
// other applies (2026-09-21).
const APPLY_COPY: Record<string, { applied: string; undo: string }> = {
  transcript: {
    applied: "Discarding this now removes the courses it added and puts back the athlete's previous GPA, date of birth and any high school it filled in. Anything corrected by hand since is left alone.",
    undo: "The courses it added come off and the previous GPA, date of birth and high school go back.",
  },
  test_scores: { applied: "Discarding this puts back the athlete's previous SAT and ACT. Anything corrected by hand since is left alone.", undo: "The previous SAT and ACT go back." },
  offer_letter: { applied: "Discarding this puts the college back the way it was as a target, or takes it off if this letter added it.", undo: "The college goes back the way it was as a target." },
  financial_aid: { applied: "Discarding this takes the award off the target college and rescores the match.", undo: "The award comes off the college and the match is rescored." },
  recommendation: { applied: "Discarding this removes the contact it added.", undo: "The contact it added comes off." },
  metrics: { applied: "Discarding this removes the metric entries it logged and rescores the matches.", undo: "The metric entries it logged come off the log." },
  // A profile only fills blanks: a position, a class year, a desired
  // major and a high school (applyAthleteProfile and the position patch).
  athlete_profile: {
    applied: "Discarding this clears the position, class year, desired major and high school it filled in, where they were blank before. Anything corrected by hand since is left alone.",
    undo: "The position, class year, desired major and high school it filled in come off.",
  },
};

// Any other type: what an undo does, said without naming a field it may
// not have touched.
const APPLY_COPY_FALLBACK = {
  applied: "Discarding this puts back what it changed on the athlete. Anything corrected by hand since is left alone.",
  undo: "What it changed on the athlete goes back.",
};

// A list read off the document, in one line a person can scan.
function summarizeList(key: string, value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  if (key === "tests") {
    return (value as { type?: string; totalScore?: number | null; testDate?: string }[])
      .map((t) => `${t.type ?? "Test"} ${t.totalScore ?? "?"}${t.testDate ? ` (${t.testDate})` : ""}`)
      .join(", ");
  }
  if (key === "metrics") {
    return (value as { key?: string; value?: number }[]).map((m) => `${m.key ?? "?"} ${m.value ?? "?"}`).join(", ");
  }
  if (key === "awards") {
    return (value as { name?: string; amount?: number; type?: string }[]).map((a) => `${a.name || a.type || "Award"} $${Math.round(a.amount ?? 0).toLocaleString("en-US")}`).join(", ");
  }
  if (key === "people") {
    return (value as { name?: string; role?: string | null }[]).map((p) => `${p.name ?? "?"}${p.role ? ` (${p.role})` : ""}`).join(", ");
  }
  if (key === "amounts") {
    return (value as { amount?: number; what?: string | null }[]).map((a) => figureText(a.amount, a.what)).join("; ");
  }
  if (key === "deadlines" || key === "dates") {
    return (value as { date?: string; what?: string | null }[]).map((d) => `${d.date ?? "?"}${d.what ? ` ${d.what}` : ""}`).join("; ");
  }
  if (key === "actionItems" || key === "keyFacts") return value.map(String).join(" · ");
  return value.map(String).join(", ");
}

function unwrap<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

function confidenceRole(pct: number): Role {
  if (pct >= 70) return "high";
  if (pct >= 40) return "mid";
  return "low";
}

function displayFields(extracted: Record<string, unknown> | null): { label: string; value: string }[] {
  if (!extracted) return [];
  return Object.entries(FIELD_LABEL)
    .filter(([key]) => extracted[key] !== undefined && extracted[key] !== null && extracted[key] !== "")
    .map(([key, label]) => {
      const v = extracted[key];
      const list = summarizeList(key, v);
      const value = list ?? (typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "number" && /cost|efc|sai/i.test(key) ? `$${Math.round(v).toLocaleString("en-US")}` : String(v));
      return { label, value: key === "recommenderTitle" && !String(v).trim() ? "Other" : value };
    })
    .map((f) => (PROSE_LABELS.has(f.label) ? { ...f, value: f.value.split(" · ").map(plainText).filter((v) => v.trim() !== "").join(" · ") } : f))
    .filter((f) => f.value !== "");
}

// The fields a model writes in sentences. Internal field talk is cut from
// these before a person reads them (src/lib/docai/plainLanguage.ts).
const PROSE_LABELS = new Set([FIELD_LABEL.summary, FIELD_LABEL.notes, FIELD_LABEL.keyFacts, FIELD_LABEL.actionItems].filter((l): l is string => !!l));

export default async function DocumentPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams?: Promise<{ error?: string; notice?: string }> }) {
  const { slug, id } = await params;
  const query = searchParams ? await searchParams : {};
  const error = query.error;
  const notice = query.notice;
  const org = await getOrgBySlug(slug);
  if (!org) notFound();
  const viewer = await requireRole(org.id, STAFF_ROLES);

  const supabase = await createClient();
  const { data } = await supabase
    .from("documents")
    .select(
      "id, file_name, title, file_size, page_count, category, requested_category, filed_as, detected_type, source_role, status, route, failure_stage, failure_reason, extracted, provenance, triage, candidates, athlete_id, applied_by, linked_athlete_id, athletes!documents_athlete_id_fkey(name, deleted_at), undo_note, read_by, created_at, lifecycle, lifecycle_changed_at, format, media_type, review_reason, uploaded_by, content_hash, original_paths, storage_paths, family_note, suggested_type, suggested_type_confidence, suggested_type_reasons, identity_status, identity_candidates, subject_athlete_id"
    )
    .eq("id", id)
    .eq("org_id", org.id)
    .single();

  // Gone (deleted a moment ago, or never here): back to the library, never
  // an error screen (live test O2, 2026-10-16).
  if (!data) {
    // A document this Admin may see but not open (migration 0078) has a
    // page that says so; anything else that is gone goes back to the library.
    const locked = await lockedDocumentById(supabase, org.id, id);
    if (locked) return <LockedDocumentScreen slug={slug} doc={locked} />;
    redirect(`/org/${slug}/documents`);
  }
  const doc = data as DocDetail;
  // Stored text from older readings can still carry field talk (Alfred,
  // 2026-10-15); it is cleaned as it is shown, wherever it appears.
  doc.failure_reason = doc.failure_reason ? plainText(doc.failure_reason) || null : null;
  doc.review_reason = doc.review_reason ? plainText(doc.review_reason) || null : null;
  if (doc.triage?.issues) doc.triage = { ...doc.triage, issues: doc.triage.issues.map(plainText).filter((i) => i.trim() !== "") };
  const lifecycle = (isLifecycle(doc.lifecycle) ? doc.lifecycle : "needs_review") as Lifecycle;
  // The roster for the optional athlete link (migration 0058).
  const { data: rosterRows } = await supabase.from("athletes").select("id, name").eq("org_id", org.id).is("deleted_at", null).order("name");
  const roster = (rosterRows ?? []) as { id: string; name: string }[];
  const linkedAthlete = roster.find((a) => a.id === doc.linked_athlete_id) ?? null;
  const { data: uploader } = doc.uploaded_by ? await supabase.from("users").select("full_name, email").eq("id", doc.uploaded_by).maybeSingle() : { data: null };
  const uploadedBy = ((uploader as { full_name?: string | null; email?: string | null } | null)?.full_name || (uploader as { email?: string | null } | null)?.email || null) as string | null;
  // The files the screen offers: the untouched originals, or for a row
  // from before the vault its one stored copy.
  const files = doc.original_paths?.length ? doc.original_paths : (doc.storage_paths ?? []);
  // What each stored page shows (Doc AI Piece 6): a photo on the page, a
  // PDF opened in the browser, the reader's text of a Word, Excel, CSV or
  // text file, read here with this Admin's own session, capped. A page
  // whose bytes cannot be had shows nothing extra; the download stays.
  const docFormat = storedFormatOf(doc.format, doc.media_type);
  const previews = await Promise.all(
    files.map(async (path, i) => {
      const format: VaultFormat | null = pageFormatOf(path, docFormat);
      const name = files.length === 1 ? doc.file_name : (path.split("/").pop() ?? doc.file_name);
      const kind = previewKindOf(format, name);
      const href = `/org/${slug}/documents/${doc.id}/download?n=${i + 1}&inline=1`;
      if (kind !== "text") return { kind, href, name, text: null, reason: null };
      const { data: blob } = await supabase.storage.from("documents").download(path);
      if (!blob) return { kind, href, name, text: null, reason: "The file could not be opened to show its text." };
      const read = readerText(name, new Uint8Array(await blob.arrayBuffer()));
      return read.ok ? { kind, href, name, text: capPreviewText(read.text), reason: null } : { kind, href, name, text: null, reason: read.reason };
    }),
  );
  const pageLabel = (i: number) => (files.length === 1 ? "" : ` Page ${i + 1}`);
  // An Athlete login's file, sent with an assignment or on its own.
  const { count: answersCount } = doc.status === "filed" ? await supabase.from("assignments").select("id", { count: "exact", head: true }).eq("document_id", doc.id).eq("org_id", org.id) : { count: 0 };
  const stuckReading = isStaleLifecycle(lifecycle, doc.lifecycle_changed_at);

  // Who and What (Piece 2). The roster as this Admin sees it, for the
  // picker and to drop anyone removed since the suggestion was made.
  const { data: suggestRosterRows } = await supabase.from("athletes").select("id, name, detail").eq("org_id", org.id).is("deleted_at", null).order("name", { ascending: true });
  const suggestRoster = ((suggestRosterRows ?? []) as { id: string; name: string; detail: { highSchool?: string; currentSchool?: string; gradYear?: number } | null }[]).map((a) => ({
    id: a.id,
    title: a.name,
    meta: [a.detail?.currentSchool || a.detail?.highSchool, a.detail?.gradYear ? `Class of ${a.detail.gradYear}` : null].filter(Boolean).join(" · ") || undefined,
  }));
  const onRoster = new Map(suggestRoster.map((r) => [r.id, r.title]));
  const subjectName = doc.subject_athlete_id ? onRoster.get(doc.subject_athlete_id) : undefined;
  const liveCandidates = (doc.identity_candidates ?? []).filter((c) => onRoster.has(c.athleteId));
  const setIdentity = async (formData: FormData) => {
    "use server";
    await setDocumentIdentity(slug, doc.id, formData);
  };
  const suggestAgain = async () => {
    "use server";
    await suggestDocumentAgain(slug, doc.id);
  };
  const whoAndWhat = (
    <DocumentSuggestions
      data={{
        suggestedType: doc.suggested_type,
        suggestedTypeConfidence: doc.suggested_type_confidence,
        suggestedTypeReasons: doc.suggested_type_reasons ?? [],
        requestedCategory: doc.requested_category,
        // A confirmed athlete removed from the roster since reads as no
        // decision, never as a name that is gone.
        identityStatus:
          (doc.identity_status === "confirmed" && !subjectName) || ((doc.identity_status === "proposed" || doc.identity_status === "ambiguous") && !liveCandidates.length)
            ? "unmatched"
            : doc.identity_status === "ambiguous" && liveCandidates.length === 1
              ? "proposed"
              : doc.identity_status,
        candidates: liveCandidates,
        subject: doc.subject_athlete_id && subjectName ? { id: doc.subject_athlete_id, name: subjectName } : null,
      }}
      roster={suggestRoster}
      athleteBase={`/org/${slug}/roster`}
      setIdentity={setIdentity}
      suggestAgain={suggestAgain}
    />
  );

  const stubbed = await isStubbedModel();
  // The same gate the actions use (audit wired F1): a reading the
  // stand-in invented, or any reading while no AI key is set, is never
  // offered for applying. A document read before read_by existed needs
  // the model ledger to show a real call for it.
  const stubRead = isStubReading(doc.read_by);
  let ledgerShowsRealRead = false;
  if (doc.read_by === null && !stubbed) {
    const { data: calls } = await supabase.from("docai_usage").select("id").eq("org_id", org.id).eq("document_id", doc.id).eq("outcome", "worked").limit(1);
    ledgerShowsRealRead = ((calls ?? []) as unknown[]).length > 0;
  }
  const refusal = applyRefusal({ readBy: doc.read_by, stubbed, ledgerShowsRealRead });
  // An athlete removed from the roster is never named or linked here:
  // the match reads "Removed Athlete", the name read off the page is
  // left out of What It Says, and a removed athlete is dropped from the
  // candidates (applyDocument refuses them anyway).
  const matchedRow = unwrap(doc.athletes);
  const matchedRemoved = !!doc.athlete_id && (!matchedRow || !!matchedRow.deleted_at);
  // Matched is where a reading landed. A file waiting in review can carry
  // the athlete whose own login sent it; that is who it is from, and the
  // reading is still to be applied, to them or to somebody else.
  const waiting = doc.status === "pending";
  const matched = matchedRemoved ? REMOVED_ATHLETE : waiting ? null : (matchedRow?.name ?? null);
  const fields = displayFields(doc.extracted).filter((f) => !(matchedRemoved && f.label === FIELD_LABEL.studentName));
  // The confidence shown is the model's own (B8); role and legibility are
  // shown as themselves in the line below, never blended in.
  const ownConfidence = shownConfidence(doc.provenance);
  const pct = ownConfidence != null ? Math.round(ownConfidence * 100) : null;
  // The reading's outcome, in one of three plain phrases (B8).
  const outcomeLabel = doc.status === "failed" ? OUTCOME_LABEL.unreadable : doc.extracted ? (readingIsEmpty(doc.extracted as Record<string, unknown>) ? OUTCOME_LABEL.read_empty : OUTCOME_LABEL.read_used) : null;
  const legibility = doc.triage?.legibilityScore != null ? Math.round(doc.triage.legibilityScore * 100) : null;
  const candidateIds = (doc.candidates ?? []).map((c) => c.athleteId);
  const { data: liveRows } = candidateIds.length ? await supabase.from("athletes").select("id").eq("org_id", org.id).in("id", candidateIds).is("deleted_at", null) : { data: [] };
  const live = new Set(((liveRows ?? []) as { id: string }[]).map((r) => r.id));
  const read = (doc.candidates ?? []).filter((c) => live.has(c.athleteId));
  const candidates =
    waiting && doc.athlete_id && matchedRow && !matchedRemoved && !read.some((c) => c.athleteId === doc.athlete_id)
      ? [{ athleteId: doc.athlete_id, name: matchedRow.name, score: null, reasons: ["Sent from their own login"] }, ...read]
      : read;
  // Every doubt the reading raised: the model's own warnings, the
  // pipeline's checks (a number that is not a plausible reading, a date
  // in the future, a name that does not match the athlete it was pinned
  // to) and triage's issues with the scan. These used to be stored and
  // never shown, so a reviewer approving a document could not see what
  // it was unsure of.
  const modelWarnings = Array.isArray(doc.extracted?.warnings) ? (doc.extracted!.warnings as unknown[]).filter((w): w is string => typeof w === "string" && w.trim() !== "").map((w) => (w.startsWith(CONTRADICTION_PREFIX) ? w : plainText(w))).filter((w) => w.trim() !== "") : [];
  const flagged = [...new Set([...modelWarnings, ...(doc.triage?.issues ?? [])])];
  // A re-read that disagrees with the reading before it on whose
  // document this is (Oct 11): said at the top, never replaced quietly.
  const contradicted = modelWarnings.filter((w) => w.startsWith(CONTRADICTION_PREFIX));
  // Read by the reader, or filed to an athlete: there is a reading to
  // show. A file that was only stored (no type, or a format the reader
  // cannot read) has none, and the screen does not pretend it does.
  const wasRead = !!doc.extracted || !!doc.athlete_id || (doc.candidates ?? []).length > 0;
  const isApplied = doc.status === "applied";
  const isPending = doc.status === "pending";
  const isFailed = doc.status === "failed";
  const isDiscarded = doc.status === "discarded";
  const isProcessing = doc.status === "processing";
  // Sent by an Athlete login with an assignment (migration 0046). Filed,
  // never read by a model, so there is nothing to apply or correct.
  const isFiled = doc.status === "filed";
  // Read for a person, never applied to an athlete (Oct 11): Board
  // Document and Other, and a No Type document read as Other.
  const isReference = doc.category === "board_document" || doc.category === "other";
  const failedUnread = isFailed && !doc.extracted;
  const typeLabelOf = (c: string | null) => (c ? (CATEGORY_LABEL[c] ?? c.replace(/_/g, " ")) : "Document");
  // A reading that never finished: the row was written, the function
  // was killed. It can be cleared once it is plainly not going to end.
  // Counted from when it went into Processing (the list and moveDocument
  // do the same), so a Read Again of an old upload is not called stuck.
  const processingSince = doc.lifecycle_changed_at ?? doc.created_at;
  const isStuck = isProcessing && isStaleProcessing(processingSince);

  // Both wrappers exist to return void: a form action's return value has
  // to be void, and applyDocument/discardDocument return a result object
  // so they can be called from elsewhere too. A refusal comes back to
  // this page with its reason, never swallowed.
  const here = `/org/${slug}/documents/${doc.id}`;
  const applyAction = async (formData: FormData) => {
    "use server";
    const athleteId = String(formData.get("athleteId") ?? "");
    const result = athleteId ? await applyDocument(slug, doc.id, athleteId) : { ok: false, error: "Pick the athlete to apply it to." };
    if (!result.ok) redirect(`${here}?error=${encodeURIComponent(result.error ?? "That could not be applied.")}`);
  };
  const discardAction = async () => {
    "use server";
    const result = await discardDocument(slug, doc.id);
    if (!result.ok) redirect(`${here}?error=${encodeURIComponent(result.error ?? "That could not be discarded.")}`);
  };
  // The vault's moves. Each is one conditional write on the server and
  // comes back to this page, with the reason when it is refused.
  const moveTo = (to: "ready" | "archived" | "needs_review") => async () => {
    "use server";
    await moveDocumentAndStay(slug, doc.id, to);
  };
  // Delete (Dave, Oct 11): for good, behind a confirm that names the
  // file. Archive stays as it was; this is the separate, final step.
  const deleteAction = async () => {
    "use server";
    await deleteDocument(slug, doc.id);
  };
  const { count: meetingCount } = await supabase.from("board_meeting_documents").select("document_id", { count: "exact", head: true }).eq("document_id", doc.id).eq("org_id", org.id);
  const readAgain = async () => {
    "use server";
    await readDocumentAgain(slug, doc.id);
  };
  // A legacy Athlete Profile filing reads as one (Oct 11).
  // Nothing typed reads as Other (Dave, Oct 11: every document is read).
  const readerType = readerTypeOf(doc) ?? "other";
  // An assignment's file (0046) carries no format; its media type says it.
  // A file an Athlete login sent is read only from here, by an Admin's
  // tap, charged like any reading (Doc AI Piece 5).
  const storedFormat = storedFormatOf(doc.format, doc.media_type);
  // Read Again is on every document a person can still change (live
  // check, 2026-10-10: it was hidden on most of them, so it looked
  // missing). When it cannot run, the button stays, switched off, with
  // the one thing to do about it.
  const showReadAgain = (lifecycle === "needs_review" || lifecycle === "ready") && !isProcessing;
  const readAgainBlocked: string | null = !isReaderType(readerType)
    ? "Pick a reading type under File As (Transcript, Test Scores and the rest), then Read Again."
    : readerTextBlocker(doc.file_name)
      ? readerTextBlocker(doc.file_name)
    : !storedFormat || !readerCanRead(storedFormat)
      ? "The reader cannot read this format."
      : isApplied
        ? "This reading is already on the athlete. Undo it first, then Read Again."
        : stubRead
          ? "The stand-in read this one. Upload the file again to have it read by the model."
          : null;
  const canReadAgain = showReadAgain && readAgainBlocked === null;
  // What staff can correct before applying. None for a stand-in reading.
  const correctable = isPending && !stubRead && doc.category && doc.category !== "film" && doc.extracted ? editableFields(doc.category as DocCategoryId, doc.extracted).length > 0 : false;

  const headline = isFiled
    ? "Athlete Upload"
    : isFailed
    ? "Kept for Review"
    : isProcessing
      ? isStuck
        ? "This Reading Did Not Finish"
        : "Still Being Read"
    : isPending && !wasRead
      ? "Stored File"
      : isPending && isReference
      ? `${typeLabelOf(doc.category)} Read`
    : isPending
      ? matched || candidates.length
        ? "Check This Before It Lands"
        : "Not Sure Who This Is"
      : `${typeLabelOf(doc.category)} Read`;

  // The vault's state first; what the reader did to an athlete after it,
  // when it applied a reading.
  const chip = (
    <Stack gap={2}>
      <LifecycleChip lifecycle={documentState(lifecycle, outcomeOf(doc.provenance))} />
      {isApplied && <Chip label="Applied" kind="check" role="committed" />}
    </Stack>
  );

  // The file as it was stored: never changed after upload. Name, format,
  // size, who, when and the SHA-256 of the bytes, then what it shows
  // (Piece 6) and a copy to save.
  // One unbroken string, so it can be selected and compared (live test D7).
  const hash = doc.content_hash ?? null;
  const typeLabel = documentTypeLabel(doc, CATEGORY_LABEL);
  const facts: [string, string][] = [
    ...(doc.title ? ([["Title", doc.title]] as [string, string][]) : []),
    ["Type", typeLabel ?? "No Type"],
    ["File Name", doc.file_name],
    ["Format", formatLabelOf(doc.format, doc.media_type)],
    ["Size", formatBytes(doc.file_size)],
    ["Uploaded By", uploadedBy ?? (doc.uploaded_by ? "Someone no longer in this organization" : "Not recorded")],
    ["Uploaded", longDate(doc.created_at)],
    ...(hash ? ([["SHA-256", hash]] as [string, string][]) : []),
  ];
  const originalFile = (
    <Section label="Original File" role="neutral" kind="document">
      <Card isStatic>
        <Stack gap={3}>
          {facts.map(([label, value]) => (
            <Stack key={label} gap={2}>
              <Label>{label}</Label>
              <Body weight="semibold">{label === "SHA-256" ? wrappable(value) : value}</Body>
            </Stack>
          ))}
        </Stack>
      </Card>
      {previews.map((p, i) =>
        p.kind === "photo" ? (
          <Photo key={i} src={p.href} alt={`${doc.file_name}${pageLabel(i)}`} />
        ) : p.kind === "pdf" ? (
          <OpenFileLink key={i} href={p.href}>
            {files.length === 1 ? "Open the File" : `Open${pageLabel(i)}`}
          </OpenFileLink>
        ) : p.kind === "text" && p.text ? (
          <Stack key={i} gap={2}>
            <TextPreview title={`What the Reader Sees${pageLabel(i)}`}>{p.text.shown}</TextPreview>
          </Stack>
        ) : p.kind === "text" && p.reason ? (
          <Label key={i}>{p.reason}</Label>
        ) : null,
      )}
      {/* What it is, when its file name does not say (migration 0069).
          The file name itself never changes. */}
      <Form action={renameDocument.bind(null, slug, doc.id)}>
        <Stack gap={3}>
          <Field name="title" label="Title" defaultValue={doc.title ?? ""} maxLength={200} />
          <Button type="submit" variant="secondary">
            Save Title
          </Button>
        </Stack>
      </Form>
      {/* The type of a document the reader has not read: the same list
          as the upload form (fileTypes.ts). A read document keeps the
          type of its reading. A reading that failed with nothing read
          (it did not look like the type it was read as) can be re-typed
          too, then read again. */}
      {(!doc.category || isReference || failedUnread) && !isFiled && !isProcessing && !isApplied && (
        <Form action={fileDocumentAs.bind(null, slug, doc.id)}>
          <Stack gap={3}>
            <SelectField name="filedAs" label="File As" defaultValue={doc.requested_category ?? readerTypeOf(doc) ?? ""}>
              <option value="">No Type</option>
              {READER_TYPES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </SelectField>
            <Button type="submit" variant="secondary">
              Save Type
            </Button>
          </Stack>
        </Form>
      )}
      {/* The athlete this document is about (migration 0058). Optional:
          an org-wide document (bylaws, minutes) has none. A link only
          lists it on the athlete's page; it never reads or applies. */}
      <Form action={linkDocumentToAthlete.bind(null, slug, doc.id)}>
        <Stack gap={3}>
          <SelectField name="linkedAthleteId" label="Athlete" hint={linkedAthlete ? `Shows on ${linkedAthlete.name}'s page.` : undefined} defaultValue={linkedAthlete?.id ?? ""}>
            <option value="">No Athlete</option>
            {roster.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </SelectField>
          <Button type="submit" variant="secondary">
            Save Athlete
          </Button>
        </Stack>
      </Form>
      {linkedAthlete && <TextLink href={`/org/${slug}/roster/${linkedAthlete.id}`}>{`Open ${linkedAthlete.name}`}</TextLink>}
      {files.map((_, i) => (
        <DownloadLink key={i} href={`/org/${slug}/documents/${doc.id}/download?n=${i + 1}`}>
          {files.length === 1 ? "Download" : `Download Page ${i + 1}`}
        </DownloadLink>
      ))}
    </Section>
  );

  // Who may mark it Ready (Doc AI piece 7, migration 0067), and who did.
  const { gate, approvedBy } = await loadReadyControl(supabase, org.id, doc.id, readerType, viewer.id);
  // B3, 2026-11-28: the Master Account and the athlete's advisor mark
  // Ready; the Master Account, or whoever approved, takes it back. The
  // document says in plain words who it is waiting on.
  const { data: whoRow } = await supabase.from("documents").select("id, athlete_id, linked_athlete_id, subject_athlete_id, approved_by").eq("id", doc.id).eq("org_id", org.id).maybeSingle();
  const readyAuth = whoRow ? await loadReadyAuthority(supabase, org.id, [whoRow as { id: string }]) : null;
  const auth = readyAuth?.byDoc.get(doc.id) ?? OPEN_AUTHORITY;
  const mayApprove = auth.masterId ? mayMarkReady(gate, viewer.id, auth) : gate.kind !== "waiting";
  const mayTakeBack = !auth.masterId || readyRefusal("needs_review", "ready", gate, viewer.id, auth) === null;
  const waitingLine = waitingOnLine(auth, auth.masterId ? (readyAuth?.advisorName.get(auth.masterId) ?? null) : null, auth.advisorIds.filter((a) => a !== auth.masterId).map((a) => readyAuth?.advisorName.get(a) ?? "the advisor"));

  // The moves a person makes. Mark Ready is only ever this tap, by the
  // area's named approver when there is one.
  const vaultButtons = (
    <>
      {lifecycle === "needs_review" && <Label>{waitingLine}</Label>}
      {lifecycle === "needs_review" &&
        (!mayApprove ? (
          auth.masterId ? (
            <Notice tone="info" title="Not Yours to Approve">
              Only the Master Account or this athlete&apos;s advisor marks a document Ready.
            </Notice>
          ) : gate.kind === "waiting" ? (
            <Notice tone="info" title={waitingTitle(gate.approver)}>
              {`Only the ${AREA_LABEL[gate.area]} marks ${AREA_COVERS[gate.area].toLowerCase()} Ready.`}
            </Notice>
          ) : null
        ) : (
          <Form action={moveTo("ready")}>
            <Button type="submit">Mark Ready</Button>
          </Form>
        ))}
      {lifecycle === "ready" && approvedBy && <Label>{approvedBy}</Label>}
      {(lifecycle === "needs_review" || lifecycle === "ready") && (
        <Form action={moveTo("archived")}>
          <Button type="submit" variant="secondary">
            Archive
          </Button>
        </Form>
      )}
      {lifecycle === "archived" && (
        <Form action={moveTo("needs_review")}>
          <Button type="submit">Unarchive</Button>
        </Form>
      )}
      {/* The undo for Mark Ready (migration 0055). */}
      {lifecycle === "ready" && mayTakeBack && (
        <Form action={moveTo("needs_review")}>
          <Button type="submit" variant="secondary">
            Move Back to Needs Review
          </Button>
        </Form>
      )}
      {/* Read Again (migration 0055): a document in review with a reading
          type, in a format the reader reads, goes back to the reader. */}
      {canReadAgain && (
        <Form action={readAgain}>
          <ConfirmButton
            tone="change"
            title="Read This Again?"
            body={`It is read as ${typeLabel ?? "its type"} from the original file and comes back to Needs Review. ${stubbed ? "No AI model is connected, so the reading is simulated and free." : "It counts toward this month's reading budget."}`}
            confirmLabel="Read Again"
          >
            Read Again
          </ConfirmButton>
        </Form>
      )}
      {showReadAgain && readAgainBlocked && (
        <Stack gap={2}>
          <Button type="button" variant="secondary" disabled>
            Read Again
          </Button>
          <Label>{readAgainBlocked}</Label>
        </Stack>
      )}
      {!isProcessing && (
        <Form action={deleteAction}>
          <ConfirmButton
            title={`Delete ${documentDisplayName(doc)}?`}
            body={
              isApplied
                ? "This reading is on an athlete. Undo it first, so the athlete goes back to how they were, then delete."
                : `This permanently removes ${documentDisplayName(doc)}, its stored file and its readings. It cannot be undone.${meetingCount ? ` It also comes off ${meetingCount === 1 ? "the meeting" : `${meetingCount} meetings`} it is attached to.` : ""} Nothing else changes. To keep it out of the way instead, use Archive.`
            }
            confirmLabel="Delete"
            disabled={isApplied}
          >
            Delete
          </ConfirmButton>
        </Form>
      )}
      {stuckReading && (
        <Form action={moveTo("needs_review")}>
          <Button type="submit">Move to Needs Review</Button>
        </Form>
      )}
    </>
  );

  return (
    <Screen
      title={doc.title ?? headline}
      back={{ href: `/org/${slug}/documents`, label: "Documents" }}
      lede={`${doc.title ? `${headline} · ` : ""}${doc.file_name}${doc.page_count ? ` · ${doc.page_count} page${doc.page_count === 1 ? "" : "s"}` : ""} · from ${SOURCE_LABEL[doc.source_role] ?? doc.source_role}`}
      action={chip}
    >
      {notice && <Notice tone="success" title={notice} />}
      {contradicted.length > 0 && (
        <Notice tone="warning" title="This Reading Disagrees With the Last One">
          {contradicted.map((w) => w.slice(CONTRADICTION_PREFIX.length).trim()).join(" ")}
        </Notice>
      )}
      {error && <Notice tone="danger" title={error} />}
      {doc.review_reason && lifecycle !== "ready" && lifecycle !== "archived" && <Notice tone="warning" title={doc.review_reason} />}
      {!wasRead && !isFailed ? null : isPending && refusal ? (
        <Notice tone="warning" title={stubRead ? "This Reading Can't Be Applied" : stubbed ? "AI Key Not Set" : "Reader Not Recorded"}>
          {refusal}
        </Notice>
      ) : (
        (stubbed || stubRead) && (
          <Notice tone="warning" title="Simulated Reading">
            {stubRead
              ? "This was read while no AI key was set. Nothing below was read off the page; it was made up by the stand-in."
              : "No AI model is connected yet. Nothing below was read off the page; it is made up by the stand-in so the flow can be used."}
          </Notice>
        )
      )}

      {whoAndWhat}

      {doc.requested_category === null && doc.detected_type && !isReference && (
        <Note title="Worked Out the Type Itself">Nobody told it what this was. It decided: {doc.detected_type.replace(/_/g, " ")}.</Note>
      )}

      {isFiled && (
        <Note title={answersCount ? "Sent with an Assignment" : "Sent by the Athlete Login"}>
          {answersCount
            ? "The athlete login handed this in. Nothing has read it and nothing on the athlete was changed. It is kept here with the assignment it answers."
            : "The athlete login sent this for the athlete. Nothing has read it and nothing on the athlete was changed."}
          {canReadAgain ? " Read Again to have it read." : ""}
        </Note>
      )}
      {doc.family_note && <Note title="Their Note">{doc.family_note}</Note>}

      {isProcessing && (
        <>
          {isStuck ? (
            <>
              <Note title="It Was Cut Off">
                The reading started {ageOf(processingSince)} ago and never came back, so it is not going to. Nothing was changed on any athlete. Discard this and upload the file again.
              </Note>
              <Form action={discardAction}>
                <ConfirmButton title="Discard this document?" body="Nothing was applied, so nothing changes on any athlete. The file is kept, in Archived." confirmLabel="Discard">
                  Discard
                </ConfirmButton>
              </Form>
            </>
          ) : (
            <Note title="Give It a Minute">A transcript takes a minute or two to read. Come back to this page; it fills in on its own.</Note>
          )}
          {originalFile}
          {vaultButtons}
          <LinkButton href={`/org/${slug}/documents`} variant="secondary">Back to Documents</LinkButton>
        </>
      )}

      {isFailed && (
        <>
          <Section label="Why It Is Here" count={doc.triage?.issues?.length || undefined} role="offer" kind="warning">
            <Notice tone="warning" title={doc.failure_reason ?? "It could not be read."}>
              {legibility !== null ? `Legibility ${legibility}%` : undefined}
            </Notice>
            {(doc.triage?.issues ?? []).map((issue) => (
              <Note key={issue}>{issue}</Note>
            ))}
          </Section>
          <Note title="Nothing Was Lost">
            The file is kept as it came in, and nothing was changed on any athlete. If it was a poor photo, lay it flat, avoid a window behind you, and get the whole page in frame.
          </Note>
          {originalFile}
          {vaultButtons}
          <LinkButton href={`/org/${slug}/documents/new`} variant="secondary">Add Another</LinkButton>
        </>
      )}

      {!isFailed && !isProcessing && (
        <>
          {wasRead && isReference && (
            <Note title="Nothing Goes on an Athlete">
              {typeof doc.extracted?.suggestedType === "string" && doc.extracted.suggestedType !== "other" && !doc.requested_category
                ? `It looks like ${withArticle(typeLabelOf(doc.extracted.suggestedType))}: set File As to ${typeLabelOf(doc.extracted.suggestedType)} and Read Again to read it as one.`
                : ""}
            </Note>
          )}
          {wasRead && !isReference && !!doc.category && (
          <Section label={matched ? "Matched To" : "Pick the Athlete"} count={matched ? undefined : candidates.length} role={matched ? "people" : "offer"} kind="athlete">
            {matched ? (
              matchedRemoved ? (
                <Row title={matched} meta="Taken off the roster. What was read stays here." />
              ) : (
                <Row
                  href={doc.athlete_id ? `/org/${slug}/roster/${doc.athlete_id}` : undefined}
                  leading={<Avatar name={matched} />}
                  title={matched}
                  meta={candidates[0]?.reasons.join(" · ") || "Matched on the name"}
                />
              )
            ) : candidates.length && (refusal || !doc.extracted) ? (
              // Who it looks like, without an Apply: the reading can not
              // be put on anyone. Each row opens that athlete instead.
              candidates.map((c) => (
                <Row
                  key={c.athleteId}
                  href={`/org/${slug}/roster/${c.athleteId}`}
                  leading={<Avatar name={c.name} />}
                  title={c.name}
                  meta={`${c.score === null ? "" : `${Math.round(c.score * 100)}% · `}${c.reasons.join(" · ") || "Possible match"}`}
                />
              ))
            ) : candidates.length ? (
              <>
                {candidates.map((c) => (
                  <Form key={c.athleteId} action={applyAction}>
                    <Hidden name="athleteId" value={c.athleteId} />
                    <Row
                      leading={<Avatar name={c.name} />}
                      title={c.name}
                      meta={`${c.score === null ? "" : `${Math.round(c.score * 100)}% · `}${c.reasons.join(" · ") || "Possible match"}`}
                      trailing={
                        <Button variant="secondary" inline>
                          Apply
                        </Button>
                      }
                    />
                  </Form>
                ))}
              </>
            ) : (
              <Note title="No Athlete on the Roster Looks Like a Match">
                {doc.extracted?.studentName ? `The document says "${String(doc.extracted.studentName)}".` : "No name was read off it."} Add them to
                the roster first, then come back.
              </Note>
            )}
          </Section>
          )}

          {fields.length > 0 && (
            <Section label="What It Says" count={fields.length} role={isApplied ? "committed" : "offer"} kind="document">
              {fields.map((f) => (
                <Row
                  key={f.label}
                  title={f.label}
                  emphasis="semibold"
                  trailing={
                    <Body weight="bold" numeric>
                      {f.value}
                    </Body>
                  }
                />
              ))}
            </Section>
          )}

          {flagged.length > 0 && (
            <Section label="What It Flagged" count={flagged.length} role="offer" kind="warning">
              {flagged.map((w) => (
                <Note key={w}>{w}</Note>
              ))}
            </Section>
          )}

          {wasRead && (
            <Section label={isApplied ? "How Sure" : "What Happened"} role={isApplied ? "committed" : "offer"} kind="info">
              <Stack gap={2}>
                {outcomeLabel && <Note title={outcomeLabel} />}
                {pct !== null ? (
                  <>
                    <Row
                      title={pct >= 70 ? "The Reader Was Sure" : pct >= 40 ? "The Reader Was Fairly Sure" : "The Reader Was Unsure"}
                      trailing={
                        <Body weight="bold" numeric tone={confidenceRole(pct)}>
                          {pct}%
                        </Body>
                      }
                    />
                    <Meter parts={[{ role: confidenceRole(pct), fraction: pct / 100 }]} />
                  </>
                ) : (
                  <Label>{NO_CONFIDENCE_LINE}</Label>
                )}
                <Label>
                  {[
                    pct !== null ? `That is the reader's own confidence in what it read.` : null,
                    legibility !== null ? `The scan was ${legibility}% legible.` : null,
                    `It came from ${SOURCE_LABEL[doc.source_role] ?? doc.source_role}.`,
                    isApplied && !doc.applied_by ? "Applied without asking." : null,
                  ].filter(Boolean).join(" ")}
                </Label>
              </Stack>
            </Section>
          )}

          {/* What discarding actually did, kept on the row so it
              survives a reload. A discard that silently leaves an
              athlete's GPA rewritten is the bug this replaced. */}
          {isDiscarded && doc.undo_note && <Note title="What Was Undone">{doc.undo_note}</Note>}

          {/* What applying did that was not a clean write: a metric left
              out, a school not on file, a rescoring that failed. Kept on
              the row and shown here, where the person who applied it
              looks. */}
          {isApplied && doc.failure_reason && <Note title="What Applying Did">{doc.failure_reason}</Note>}

          {/* Discarding an APPLIED document is an undo, so the button
              says so. */}
          {isApplied && <Note title="Applied to the wrong athlete, or read wrong?">{(APPLY_COPY[doc.category ?? ""] ?? APPLY_COPY_FALLBACK).applied}</Note>}

          {originalFile}

          <Stack>
            {vaultButtons}
            <LinkButton href={`/org/${slug}/documents`} variant="secondary">Done</LinkButton>
            {correctable && (
              <LinkButton href={`/org/${slug}/documents/${doc.id}/edit`} variant="secondary">
                Correct the Reading
              </LinkButton>
            )}
            {(isApplied || (isPending && wasRead)) && (
              <Form action={discardAction}>
                <ConfirmButton
                  title={isApplied ? "Undo and discard this document?" : "Discard this document?"}
                  body={isApplied ? (APPLY_COPY[doc.category ?? ""] ?? APPLY_COPY_FALLBACK).undo : "Nothing was applied, so nothing changes on any athlete. The file is kept, in Archived."}
                  confirmLabel={isApplied ? "Undo and Discard" : "Discard"}
                >
                  {isApplied ? "Undo and Discard" : "Discard"}
                </ConfirmButton>
              </Form>
            )}
          </Stack>
        </>
      )}
    </Screen>
  );
}
