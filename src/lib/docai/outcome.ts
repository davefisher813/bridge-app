// What happened to a reading, in one of three plain outcomes (B8,
// 2026-11-28, deep audit AI-3). Dave's ruling: a reading problem, an
// empty file and a successful read are three different things and never
// share one stamp. This is the one place the outcome is decided; every
// screen shows the words here.
//
// Pure, walled off like the rest of src/lib/docai: no Next, no Supabase.

export type ReadOutcome = "read_used" | "read_empty" | "unreadable";

export const OUTCOME_LABEL: Record<ReadOutcome, string> = {
  read_used: "Read and used",
  read_empty: "Read fine, nothing in it to use",
  unreadable: "Could not be read",
};

// The parts of a reading that are not data about the athlete: the
// model's own bookkeeping, and who the document is about.
const NOT_DATA = new Set(["confidence", "warnings", "notes", "studentName", "school", "gradYear", "documentDate", "quotes", "evidence"]);

function hasValue(v: unknown): boolean {
  if (v == null) return false;
  if (typeof v === "string") return v.trim() !== "";
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "boolean") return true;
  if (Array.isArray(v)) return v.some(hasValue);
  if (typeof v === "object") return Object.values(v as Record<string, unknown>).some(hasValue);
  return false;
}

// True when the reading came back with nothing to extract: every data
// field empty. A reading made for a person (Other, Board Document) is
// never empty on these grounds: its summary is what it is for.
export function readingIsEmpty(extracted: Record<string, unknown> | null | undefined): boolean {
  if (!extracted) return true;
  return !Object.entries(extracted).some(([k, v]) => !NOT_DATA.has(k) && hasValue(v));
}

export interface OutcomeInput {
  // The pipeline finished with a reading (true) or stopped (false).
  ok: boolean;
  extracted?: Record<string, unknown> | null;
  // Why it stopped, in the words the error gave, when it did.
  error?: string | null;
}

export function decideOutcome(input: OutcomeInput): { outcome: ReadOutcome; reason: string } {
  if (!input.ok) {
    const why = (input.error ?? "").trim();
    return { outcome: "unreadable", reason: why ? `Could not be read: ${why}` : "Could not be read." };
  }
  if (readingIsEmpty(input.extracted)) return { outcome: "read_empty", reason: "Read fine, nothing in it to use." };
  return { outcome: "read_used", reason: "Read and used." };
}

// The confidence a person sees: the model's own, or nothing. Never an
// assumed number, never one with the uploader's role or the scan's
// legibility blended in (B8 section 2).
export function shownConfidence(provenance: { modelConfidence?: number | null } | null | undefined): number | null {
  const m = provenance?.modelConfidence;
  return typeof m === "number" && Number.isFinite(m) ? m : null;
}

export const NO_CONFIDENCE_LINE = "The reader gave no confidence for this read.";
