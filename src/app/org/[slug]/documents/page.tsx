import { carryHidden, stackAssignments } from "@/lib/documents/assignmentStack";
import { shownConfidence } from "@/lib/docai/outcome";
import { documentTypeLabel, READER_TYPES } from "@/lib/documents/fileTypes";
import { bulkApproveDocuments, bulkArchiveDocuments, bulkLinkDocumentsToAthlete, bulkRestoreDocuments, bulkSetDocumentType, bulkSuggestDocuments, undoBulkSuggest } from "@/lib/actions/documentsBulk";
import { notFound } from "next/navigation";
import { readableFileName } from "@/lib/documents/displayName";
import { plainText } from "@/lib/docai/plainLanguage";
import { countOf, SUGGEST_CAP } from "@/lib/bulk/ids";
import { decodeSuggestUndo } from "@/lib/data/suggestionUndo";
import { PROVISIONAL_TYPE_LABEL, type ProvisionalType } from "@/lib/docai/suggest";
import { getOrgBySlug } from "@/lib/org/membership";
import { requireRole, STAFF_ROLES } from "@/lib/auth/guard";
import { createClient } from "@/lib/supabase/server";
import { AddButton, Body, BulkAction, BulkCheck, BulkSelect, ConfirmButton, EmptyState, Form, Hidden, LinkButton, Notice, Row, Screen, Section, SelectField, Stat, StatRow } from "@/components/kit";
import { LifecycleChip } from "@/components/LifecycleChip";
import { formatBytes, formatLabelOf } from "@/lib/vault/format";
import { DOC_STATE_LABEL, documentState, isLifecycle, isStaleProcessing, LIFECYCLE_LABEL, outcomeOf, type DocState, type Lifecycle } from "@/lib/vault/lifecycle";
import type { Role } from "@/components/statusHue";
import { isStubbedModel } from "@/lib/actions/documents";
import { SearchField } from "@/components/SearchField";
import { isStubReading } from "@/lib/data/readBy";
import { loadLockedDocuments, LOCKED_TITLE, type LockedDoc } from "@/lib/data/lockedDocuments";
import { readAll } from "@/lib/data/readAll";
import { calendarDaysBetween, orgToday, todayIso } from "@/lib/datetime/today";

// The vault. Every stored document, in the five states it moves through:
// Uploaded, Processing, Needs Review, Ready, Archived (migration 0048).
// The state is on every row. Four views (Dave, 2026-10-11): All, Needs
// Review, Ready and Archived, with search across whichever is open.
// Nothing is ever deleted, so Archived is where a discarded or put away
// document lives, and every document is in All. What the reader did (applied to an athlete, made
// up by the stand-in) still shows on the row.

interface DocRow {
  id: string;
  file_name: string;
  title: string | null;
  category: string | null;
  requested_category: string | null;
  filed_as: string | null;
  status: string;
  route: string | null;
  provenance: { confidence?: number } | null;
  extracted: { studentName?: string } | null;
  athlete_id: string | null;
  linked_athlete_id?: string | null;
  athletes: { name: string; deleted_at?: string | null } | { name: string; deleted_at?: string | null }[] | null;
  failure_reason: string | null;
  read_by: string | null;
  created_at: string;
  file_size: number;
  media_type: string;
  format: string | null;
  lifecycle: string;
  lifecycle_changed_at: string | null;
  review_reason: string | null;
  // Piece 2 (migration 0073).
  suggested_type?: string | null;
  identity_status?: string | null;
  identity_candidates?: { athleteId: string; name: string }[] | null;
  subject_athlete_id?: string | null;
}

const CATEGORY_LABEL: Record<string, string> = {
  transcript: "Transcript",
  test_scores: "Test Scores",
  offer_letter: "Offer Letter",
  recommendation: "Recommendation",
  financial_aid: "Financial Aid",
  metrics: "Metrics Report",
  athlete_profile: "Athlete Profile",
  film: "Film",
};

function unwrap<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

// Who the document is about, as the list may say it. An athlete who was
// removed from the roster is not named here, not even by the name read
// off the page, and nothing links to them: "Removed Athlete".
const REMOVED_ATHLETE = "Removed Athlete";

function athleteLabel(doc: DocRow, linkedNames?: Map<string, string>): string | null {
  const a = unwrap(doc.athletes);
  if (doc.athlete_id && (!a || a.deleted_at)) return REMOVED_ATHLETE;
  // The athlete a person linked it to (migration 0058), when no reading
  // was applied.
  // A linked athlete since taken off the roster is that plain fact, never
  // the name read off the page.
  if (doc.linked_athlete_id && linkedNames && !linkedNames.has(doc.linked_athlete_id)) return a?.name ?? REMOVED_ATHLETE;
  const linked = doc.linked_athlete_id ? linkedNames?.get(doc.linked_athlete_id) : undefined;
  const read = doc.extracted?.studentName;
  return a?.name ?? linked ?? (typeof read === "string" ? read : null);
}

// The four views. Uploaded and Processing are in All only: they are on
// their way to Needs Review.
const VIEWS = [
  { id: "all", label: "All" },
  { id: "needs_review", label: "Needs Review" },
  { id: "nothing_to_use", label: "Nothing to Use" },
  { id: "ready", label: "Ready" },
  { id: "archived", label: "Archived" },
] as const;
type View = (typeof VIEWS)[number]["id"];
// Calendar days where the org is, not blocks of 24 hours: last night is
// yesterday this morning.
function ago(iso: string): string {
  const days = calendarDaysBetween(todayIso(new Date(iso)), orgToday());
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

function confidenceRole(pct: number): Role {
  if (pct >= 70) return "high";
  if (pct >= 40) return "mid";
  return "low";
}

// Who and What, in a few words on the row (Piece 2): what the file
// probably is, and who it is about or might be. A suggestion reads as a
// question; only a confirmation reads as a name. Names come from the
// roster the Admin sees, so a removed athlete is never named.
function suggestionNotes(doc: DocRow, names: Map<string, string>): string[] {
  const t = doc.suggested_type as ProvisionalType | null | undefined;
  const type = !doc.category && t && t !== "other" && PROVISIONAL_TYPE_LABEL[t] ? `Likely ${PROVISIONAL_TYPE_LABEL[t]}` : null;
  const live = (doc.identity_candidates ?? []).filter((c) => names.has(c.athleteId));
  const subject = doc.subject_athlete_id ? names.get(doc.subject_athlete_id) : undefined;
  // A decision a reading already made shows in the title; only a question
  // still open is worth a line on a document that has a type.
  const settledByReading = !!doc.category && (doc.identity_status === "confirmed" || doc.identity_status === "not_an_athlete");
  // Nor once a person has linked it to one of the athletes in question.
  const settledByLink = !!doc.linked_athlete_id && live.some((c) => c.athleteId === doc.linked_athlete_id);
  const who =
    settledByReading || (settledByLink && doc.identity_status !== "confirmed")
      ? null
      : doc.identity_status === "confirmed" && subject
      ? `About ${subject}`
      : doc.identity_status === "not_an_athlete"
        ? "Not about an athlete"
        : doc.identity_status === "proposed" && live.length
          ? `Maybe ${live[0]!.name}?`
          : doc.identity_status === "ambiguous" && live.length > 1
            ? `${live.length} possible matches`
            : null;
  return [type, who].filter((x): x is string => !!x);
}

function docTitle(doc: DocRow, linkedNames: Map<string, string>): string {
  const athlete = athleteLabel(doc, linkedNames);
  const label = documentTypeLabel(doc, CATEGORY_LABEL);
  return doc.title
    ? `${doc.title}${athlete ? ` · ${athlete}` : ""}`
    : doc.status === "filed"
      ? `Athlete Upload${athlete ? ` · ${athlete}` : ""}`
      : doc.category
        ? // A reference reading (Board Document, Other) is never matched to
          // an athlete, so it never says "no match".
          `${label}${athlete ? ` · ${athlete}` : doc.category === "board_document" || doc.category === "other" ? "" : " · No Match"}`
        : (label ?? readableFileName(doc.file_name));
}

// Files that read the same (identical title, so the same athlete and the
// same kind of file) stack into one row: the newest leads and the rest
// are counted. Their own pages are one tap away from the newest, and a
// search by the athlete lists every one.
function groupNearDuplicates(list: DocRow[], names: Map<string, string>, searching: boolean): [DocRow, DocRow[]][] {
  const groups = new Map<string, DocRow[]>();
  for (const d of list) {
    // A search lists every file; a file with no athlete is never stacked.
    const key = searching || !athleteLabel(d, names) ? d.id : docTitle(d, names);
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  return [...groups.values()].map((g) => [g[0]!, g.slice(1)]);
}

// "3 Files", and where they are counted when they are not all in one state,
// so a stack that spans Ready and Archived reconciles with both counts.
function stackLabel(files: DocRow[]): string {
  const by = new Map<string, number>();
  for (const f of files) {
    const label = DOC_STATE_LABEL[documentState(f.lifecycle, outcomeOf(f.provenance))];
    by.set(label, (by.get(label) ?? 0) + 1);
  }
  const head = `${files.length} Files`;
  return by.size > 1 ? `${head} (${[...by].map(([k, n]) => `${n} ${k}`).join(", ")})` : head;
}

// A document the Admin cannot open (migration 0078, design A): a lock where
// the document glyph goes, the one title, the state chip and the date. The
// database sent no name, type or athlete, so there is none to show, and it
// has no checkbox: a locked document is looked at, not acted on.
function LockedRow({ slug, doc }: { slug: string; doc: LockedDoc }) {
  return <Row href={`/org/${slug}/documents/${doc.id}`} kind="lock" role="neutral" title={LOCKED_TITLE} meta={`Added ${ago(doc.created_at)}`} trailing={<LifecycleChip lifecycle={lockedState(doc)} />} />;
}

function lockedState(doc: LockedDoc): Lifecycle {
  return (isLifecycle(doc.lifecycle) ? doc.lifecycle : "needs_review") as Lifecycle;
}

function DocumentRow({ slug, doc, linkedNames, same = [], view = "all", stackQuery }: { slug: string; doc: DocRow; linkedNames: Map<string, string>; same?: DocRow[]; view?: string; stackQuery?: string }) {
  const athlete = athleteLabel(doc, linkedNames);
  // The model's own confidence only (B8): no role weight or legibility.
  const own = shownConfidence(doc.provenance as { modelConfidence?: number | null } | null);
  const pct = own != null ? Math.round(own * 100) : null;
  const lifecycle = (isLifecycle(doc.lifecycle) ? doc.lifecycle : "needs_review") as Lifecycle;
  // The type a person picked or the reader settled on (fileTypes.ts). A
  // read document reads "Transcript · Name"; one typed but not read is
  // just its type, with the file name below; one nobody typed is its file
  // name, the only thing known about it.
  const label = documentTypeLabel(doc, CATEGORY_LABEL);
  const typed = !!label;
  // A title an Admin gave it (migration 0069) says what it is, ahead of
  // anything worked out; its type and file name go below.
  const title = docTitle(doc, linkedNames);
  const reason = lifecycle === "processing" && isStaleProcessing(lifecycle, doc.lifecycle_changed_at) ? "Reading did not finish." : doc.review_reason && lifecycle !== "archived" && lifecycle !== "ready" ? plainText(doc.review_reason) || null : null;
  const facts = [doc.title ? label : null, doc.title || typed || doc.status === "filed" || title !== doc.file_name ? doc.file_name : null, same.length > 0 ? stackLabel([doc, ...same]) : null, same.length > 0 ? null : ago(doc.created_at)].filter(Boolean);
  const notes = [...(doc.status === "filed" ? [] : suggestionNotes(doc, linkedNames)), doc.status === "applied" ? "Applied to the record." : null, reason, isStubReading(doc.read_by) ? "Made up by the stand-in." : null].filter(Boolean);
  return (
    <Row
      href={same.length > 0 ? `/org/${slug}/documents?view=${view}&q=${encodeURIComponent(stackQuery ?? athlete ?? "")}` : `/org/${slug}/documents/${doc.id}`}
      kind="document"
      role={lifecycle === "needs_review" ? "offer" : lifecycle === "ready" ? "committed" : "neutral"}
      title={title}
      meta={[facts.join(" · "), ...notes].join(" · ")}
      wrap
      select={<BulkCheck ids={[doc.id, ...same.map((x) => x.id)]} label={same.length > 0 ? `${title}, ${same.length + 1} files` : title} />}
      trailing={
        <>
          {lifecycle !== "archived" && <LifecycleChip lifecycle={documentState(lifecycle, outcomeOf(doc.provenance))} />}
          {pct !== null && (
            <Body weight="bold" numeric tone={confidenceRole(pct)}>
              {pct}%
            </Body>
          )}
        </>
      }
    />
  );
}

// Where a bulk action comes back to: the same view and search.
function BulkHere({ view, q }: { view: View; q: string }) {
  return (
    <>
      <Hidden name="view" value={view} />
      <Hidden name="q" value={q} />
    </>
  );
}

export default async function DocumentsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams?: Promise<{ q?: string; error?: string; notice?: string; archived?: string; view?: string; undo?: string }> }) {
  const { slug } = await params;
  const sp = searchParams ? await searchParams : {};
  const q = sp.q?.trim().toLowerCase() ?? "";
  const error = sp.error;
  const notice = sp.notice;
  const suggestUndo = sp.undo ? decodeSuggestUndo(sp.undo) : null;
  // The old Show Archived address still opens Archived.
  const view: View = VIEWS.some((v) => v.id === sp.view) ? (sp.view as View) : sp.archived === "1" ? "archived" : "all";
  const org = await getOrgBySlug(slug);
  if (!org) notFound();
  await requireRole(org.id, STAFF_ROLES);

  const supabase = await createClient();
  // Every document, not the newest few: a cap of 60 hid every older one
  // from the list and from search (Dave, 2026-10-11, 150 on production).
  const [{ data }, { data: athleteRows }] = await Promise.all([
    readAll((from, to) => supabase
      .from("documents")
      .select("id, file_name, title, category, requested_category, filed_as, status, route, provenance, extracted, athlete_id, linked_athlete_id, athletes!documents_athlete_id_fkey(name, deleted_at), failure_reason, read_by, created_at, file_size, media_type, format, lifecycle, lifecycle_changed_at, review_reason, suggested_type, identity_status, identity_candidates, subject_athlete_id")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to)),
    supabase.from("athletes").select("id, name").eq("org_id", org.id).is("deleted_at", null),
  ]);
  const athletes = ((athleteRows ?? []) as { id: string; name: string }[]).slice().sort((a, b) => a.name.localeCompare(b.name));
  const linkedNames = new Map(((athleteRows ?? []) as { id: string; name: string }[]).map((a) => [a.id, a.name]));

  const all = (data ?? []) as DocRow[];
  // Documents this Admin may see exist but cannot open (migration 0078):
  // state and date only. A search matches on names, which they do not
  // have, so a search never lists them.
  const lockedAll = await loadLockedDocuments(supabase, org.id);
  // File name, type or athlete, across every state; the view then narrows
  // it, so a search finds a document wherever it is and the tiles say
  // how many matches each view holds.
  const matched = q
    ? all.filter((r) => {
        const athlete = athleteLabel(r, linkedNames);
        // Every word typed must appear somewhere in it, in any order, so a
        // stack's words find each file in the stack.
        const hay = `${r.title ?? ""} ${r.file_name} ${readableFileName(r.file_name)} ${documentTypeLabel(r, CATEGORY_LABEL) ?? ""} ${athlete ?? ""} ${suggestionNotes(r, linkedNames).join(" ")}`.toLowerCase();
        return q.split(/\s+/).every((w) => hay.includes(w));
      })
    : all;
  // Needs Review is what waits on a person: documents in that state, and a
  // Ready one whose suggested athlete nobody has confirmed yet (Piece 2).
  // The second kind keeps its Ready state; it only appears here until the
  // person confirms, changes or says it is about nobody.
  const awaitsWho = (r: DocRow) =>
    r.lifecycle === "ready" && (r.identity_status === "proposed" || r.identity_status === "ambiguous") && (r.identity_candidates ?? []).some((c) => linkedNames.has(c.athleteId));
  // One file, one state, one count. A Ready file still waiting on a
  // person to confirm who it is about is counted and listed under Needs
  // Review only, never also under Ready, so the tiles add up to All and
  // the sections add up to the tile above them (audit D1/D2, 2026-10-24:
  // those files were in both, so the tiles summed to 152 against 137).
  // One status per document, from one place in the data: its lifecycle
  // (B3, 2026-11-28). A Ready file still waiting on a person to confirm
  // who it is about stays Ready and is listed under Ready only, with the
  // question on its row; it is never also listed under Needs Review.
  void awaitsWho;
  const stateOf = (r: DocRow): DocState => documentState(r.lifecycle, outcomeOf(r.provenance));
  const inView = (v: View) => (v === "all" ? matched : matched.filter((r) => stateOf(r) === v));
  const rows = inView(view);
  // Every file of a state, counted. What is drawn is fewer rows when files
  // are stacked ("3 Files"), and the stack row says so.
  const inState = (state: DocState) => rows.filter((r) => stateOf(r) === state);
  const drawnIn = (state: DocState) => inState(state).filter((r) => !stacked.hidden.has(r.id));
  const lockedMatched = q ? [] : lockedAll;
  const lockedIn = (v: View) => (v === "all" ? lockedMatched : lockedMatched.filter((l) => lockedState(l) === v));
  const lockedInState = (state: DocState) => lockedIn(view).filter((l) => lockedState(l) === state);
  const inProgress = matched.filter((r) => stateOf(r) === "uploaded" || stateOf(r) === "processing").length + lockedMatched.filter((l) => lockedState(l) === "uploaded" || lockedState(l) === "processing").length;
  // An athlete's assignment files stack into one row across states; a
  // search lists each file on its own.
  const stacked = q ? { hidden: new Set<string>(), behind: new Map<string, { others: DocRow[]; who: string }>() } : stackAssignments(rows);
  const stubbed = await isStubbedModel();
  const viewHref = (v: View) => {
    const qs = new URLSearchParams();
    if (v !== "all") qs.set("view", v);
    if (q) qs.set("q", q);
    const s = qs.toString();
    return `/org/${slug}/documents${s ? `?${s}` : ""}`;
  };
  const viewLabel = VIEWS.find((v) => v.id === view)!.label;

  const sections = (["uploaded", "processing", "needs_review", "nothing_to_use", "ready", "archived"] as const).map((state) => {
            const files = inState(state);
            const lockedHere = lockedInState(state);
            if (files.length === 0 && lockedHere.length === 0) return null;
            const list = drawnIn(state);
            return (
              <Section key={state} label={DOC_STATE_LABEL[state]} count={files.length + lockedHere.length} role={state === "needs_review" ? "offer" : state === "ready" ? "committed" : state === "processing" ? "contact" : "neutral"} kind={state === "needs_review" ? "warning" : state === "ready" ? "check" : state === "processing" ? "clock" : state === "archived" ? "note" : state === "nothing_to_use" ? "info" : "document"}>
                {carryHidden(groupNearDuplicates(list, linkedNames, !!q), stacked.behind).map(([d, same]) => (
                  <DocumentRow key={d.id} slug={slug} doc={d} linkedNames={linkedNames} same={same} view={view} stackQuery={stacked.behind.get(d.id)?.who} />
                ))}
                {lockedHere.map((l) => (
                  <LockedRow key={l.id} slug={slug} doc={l} />
                ))}
              </Section>
            );
          });

  return (
    <Screen title="Documents" lede={`${viewLabel}${q ? `, matching "${q}"` : ""}: ${rows.length + lockedIn(view).length} ${rows.length + lockedIn(view).length === 1 ? "document" : "documents"}`} action={<AddButton href={`/org/${slug}/documents/new`} label="Add" />}>
      {notice && <Notice tone="success" title={notice} />}
      {suggestUndo && (
        <Form action={undoBulkSuggest.bind(null, slug)}>
          <Hidden name="undo" value={sp.undo!} />
          <Hidden name="view" value={view} />
          <Hidden name="q" value={q} />
          <ConfirmButton
            tone="change"
            title="Undo This Suggest?"
            body={`${countOf(suggestUndo.ids.length, "document")} go back to the suggestion they had before. Anything a person has confirmed or suggested again since is left as it is.`}
            confirmLabel="Undo"
          >
            Undo
          </ConfirmButton>
        </Form>
      )}
      {error && <Notice tone="danger" title={error} />}
      {stubbed && (
        <Notice tone="warning" title="Simulated Reading">
          No AI model is connected yet. Anything here was made up by the stand-in, not read off a page.
        </Notice>
      )}

      <StatRow>
        {VIEWS.map((v) => (
          <Stat key={v.id} href={viewHref(v.id)} value={inView(v.id).length + lockedIn(v.id).length} label={v.label} role={v.id === view ? "accent" : "neutral"} kind={v.id === view ? "check" : undefined} />
        ))}
        {inProgress > 0 && <Stat href={viewHref("all")} value={inProgress} label="Reading" role="contact" />}
      </StatRow>

      {(all.length > 5 || q) && <SearchField initial={q} placeholder="A file name, a type or an athlete" />}

      {rows.length === 0 && lockedIn(view).length === 0 ? (
        <EmptyState kind="document" title={q ? "Nothing Matches" : all.length === 0 && lockedAll.length === 0 ? "No Documents Yet" : `Nothing in ${viewLabel}`} action={q || all.length > 0 || lockedAll.length > 0 ? undefined : <LinkButton href={`/org/${slug}/documents/new`}>Add the First One</LinkButton>} />
      ) : rows.length === 0 ? (
        // Nothing here can be acted on, so no selection bar.
        <>{sections}</>
      ) : (
        <BulkSelect
          ids={rows.map((r) => r.id)}
          noun="document"
          actions={
            <>
              {(view === "all" || view === "needs_review") && (
                <BulkAction
                  action={bulkApproveDocuments.bind(null, slug)}
                  label="Approve"
                  noun="document"
                  question="Approve {n}"
                  confirmLabel="Approve"
                  hint="Moves them to Ready. Only the Master Account or the athlete's advisor approves; any other document is skipped and counted."
                  fields={<BulkHere view={view} q={q} />}
                />
              )}
              {(view === "all" || view === "needs_review" || view === "ready") && (
                <BulkAction
                  action={bulkArchiveDocuments.bind(null, slug)}
                  label="Archive"
                  noun="document"
                  question="Archive {n}"
                  confirmLabel="Archive"
                  hint="Puts them away. Nothing is deleted, and Restore brings them back."
                  fields={<BulkHere view={view} q={q} />}
                />
              )}
              {(view === "all" || view === "archived") && (
                <BulkAction
                  action={bulkRestoreDocuments.bind(null, slug)}
                  label="Restore"
                  noun="document"
                  question="Restore {n}"
                  confirmLabel="Restore"
                  hint="Brings them back to Needs Review."
                  fields={<BulkHere view={view} q={q} />}
                />
              )}
              <BulkAction
                action={bulkSuggestDocuments.bind(null, slug)}
                label="Suggest Who and What"
                noun="document"
                question="Suggest for {n}"
                confirmLabel="Suggest"
                hint={`Reads each original file and the roster, and suggests the type and who it is about. A confirmed athlete is never changed. ${SUGGEST_CAP} at a time.`}
                fields={<BulkHere view={view} q={q} />}
              />
              <BulkAction
                action={bulkLinkDocumentsToAthlete.bind(null, slug)}
                label="Link to Athlete"
                noun="document"
                question="Link {n} to an Athlete"
                confirmLabel="Link"
                hint="They show on that athlete's page. Nothing is read or applied."
                fields={
                  <>
                    <BulkHere view={view} q={q} />
                    <SelectField name="linkedAthleteId" label="Athlete" defaultValue="">
                      <option value="" disabled>
                        Pick an Athlete
                      </option>
                      {athletes.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </SelectField>
                  </>
                }
              />
              <BulkAction
                action={bulkSetDocumentType.bind(null, slug)}
                label="Set Type"
                noun="document"
                question="Set the Type of {n}"
                confirmLabel="Set Type"
                hint="A document that was read keeps the type of its reading and is skipped."
                fields={
                  <>
                    <BulkHere view={view} q={q} />
                    <SelectField name="filedAs" label="Type" defaultValue="">
                      <option value="" disabled>
                        Pick a Type
                      </option>
                      {READER_TYPES.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </SelectField>
                  </>
                }
              />
            </>
          }
        >
          {sections}
        </BulkSelect>
      )}
    </Screen>
  );
}
