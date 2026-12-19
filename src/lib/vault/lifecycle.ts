// The five states a stored document is in, and the only moves between
// them. Pure: the server uses it to refuse a move before it writes, the
// database trigger in migration 0048 repeats the same table, and a law
// test compares the two so they cannot drift.
//
//   Uploaded > Processing > Needs Review > Ready > Archived
//
// Uploaded is the moment between "the file is confirmed stored" and
// "something decided what to do with it". Processing is only the existing
// reader running on a file someone tagged with one of the six old types.
// Every upload ends in Needs Review: no AI judges a file finished in this
// piece. Ready is always a person's tap. Archived hides a document from
// the default lists and never removes it.

import { STALE_PROCESSING_MS } from "@/lib/data/documentState";
export { STALE_PROCESSING_MS };

export const LIFECYCLE_STATES = ["uploaded", "processing", "needs_review", "ready", "archived"] as const;
export type Lifecycle = (typeof LIFECYCLE_STATES)[number];

export const LIFECYCLE_LABEL: Record<Lifecycle, string> = {
  uploaded: "Uploaded",
  processing: "Processing",
  needs_review: "Needs Review",
  ready: "Ready",
  archived: "Archived",
};

// Who makes a move. "system" is the server finishing what an upload
// started (the person is still the actor in the activity log). "staff" is
// a person tapping a button.
export type Mover = "system" | "staff";

export const TRANSITIONS: ReadonlyArray<{ from: Lifecycle; to: Lifecycle; by: Mover; action: LifecycleAction }> = [
  { from: "uploaded", to: "processing", by: "system", action: "document_reading" },
  { from: "uploaded", to: "needs_review", by: "system", action: "document_needs_review" },
  { from: "processing", to: "needs_review", by: "system", action: "document_needs_review" },
  { from: "needs_review", to: "ready", by: "staff", action: "document_ready" },
  { from: "needs_review", to: "archived", by: "staff", action: "document_archived" },
  // Read Again (migration 0055): a person sends a reviewed document back
  // to the reader.
  { from: "needs_review", to: "processing", by: "staff", action: "document_reading" },
  { from: "ready", to: "archived", by: "staff", action: "document_archived" },
  // The undo for Mark Ready (migration 0055).
  { from: "ready", to: "needs_review", by: "staff", action: "document_needs_review" },
  { from: "archived", to: "needs_review", by: "staff", action: "document_unarchived" },
];

// The activity-log actions the moves write (migration 0048 adds them).
export type LifecycleAction = "document_reading" | "document_needs_review" | "document_ready" | "document_archived" | "document_unarchived";

export function transitionFor(from: Lifecycle, to: Lifecycle) {
  return TRANSITIONS.find((t) => t.from === from && t.to === to) ?? null;
}

export function canMove(from: Lifecycle, to: Lifecycle, by: Mover): boolean {
  const t = transitionFor(from, to);
  return !!t && (t.by === by || (by === "staff" && from === "processing"));
}

// A reading that has run longer than this has not finished: the server
// that started it is gone. Staff may move the row on to Needs Review.
// STALE_PROCESSING_MS (imported above) is the same ten minutes
// src/lib/data/documentState.ts uses for its own, differently-timed
// staleness check (createdAt there, lifecycle_changed_at here, since a
// retried reading's clock restarts but the document's creation time does
// not): one constant, not two literals that could silently drift apart.
export function isStaleProcessing(lifecycle: Lifecycle, changedAt: string | Date | null, now: Date = new Date()): boolean {
  if (lifecycle !== "processing" || !changedAt) return false;
  return now.getTime() - new Date(changedAt).getTime() > STALE_PROCESSING_MS;
}

export function isLifecycle(value: unknown): value is Lifecycle {
  return typeof value === "string" && (LIFECYCLE_STATES as readonly string[]).includes(value);
}

// Shown on a row when the reader ended without a result a person can use.
export function didNotLookLike(typeLabel: string): string {
  return `Did not look like ${typeLabel}`;
}

// How the old internal status maps onto the new lifecycle, for the
// migration and for the law that checks the SQL against this table.
export const LEGACY_STATUS_TO_LIFECYCLE: Record<string, Lifecycle> = {
  processing: "needs_review",
  pending: "needs_review",
  applied: "needs_review",
  discarded: "archived",
  failed: "needs_review",
  filed: "needs_review",
};

// A document's one status, read from its lifecycle and nothing else (B3,
// 2026-11-28, audit Finding 14). Every screen that shows where a document
// stands (Documents, its own page, the athlete's page) reads it here, so
// a document can never be Ready in one list and Needs Review in another.
// An unknown value is Needs Review: a person looks.
//
// Dec 4, 2026 finish order, item 3: a reading that came back fine with
// nothing in it to use (B8's read_empty) takes its own state, Nothing to
// Use, and never sits in Needs Review. It is worked out from the
// document's own verdict (provenance.outcome), so no screen or count can
// disagree about it. The lifecycle column is left as the reader wrote it,
// so Mark Ready and Archive work from this state exactly as they do from
// Needs Review.
export type DocState = Lifecycle | "nothing_to_use";

export const DOC_STATE_LABEL: Record<DocState, string> = { ...LIFECYCLE_LABEL, nothing_to_use: "Nothing to Use" };

export function documentState(lifecycle: string | null | undefined, outcome?: string | null): DocState {
  const l = isLifecycle(lifecycle) ? lifecycle : "needs_review";
  return l === "needs_review" && outcome === "read_empty" ? "nothing_to_use" : l;
}

// The B8 verdict stored on a document, or null.
export function outcomeOf(provenance: unknown): string | null {
  const o = (provenance as { outcome?: unknown } | null)?.outcome;
  return typeof o === "string" ? o : null;
}
