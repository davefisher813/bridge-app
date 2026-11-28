// Doc AI piece 7: who signs a document off before it is treated as final
// (docs/ROADMAP.md, "Approver roles for Pieces 7 and 8").
//
// Three areas, each held by at most one Admin per org (migration 0067,
// doc_approvers): academic (transcripts, recommendations), eligibility
// (test scores) and financial (aid letters, offers). Every other type has
// no area and stays a single Admin tap. Nobody is named yet, and with
// nobody named nothing changes: any Admin marks Ready, as before.
//
// Pure: the map and the one decision the document screen and the server
// action both make. Loading the approvers is src/lib/data/docApprovers.ts.

import type { DocCategoryId } from "@/lib/docai/types";

export const APPROVER_AREAS = ["academic", "eligibility", "financial"] as const;
export type ApproverArea = (typeof APPROVER_AREAS)[number];

export const AREA_CATEGORIES: Record<ApproverArea, readonly DocCategoryId[]> = {
  academic: ["transcript", "recommendation"],
  eligibility: ["test_scores"],
  financial: ["financial_aid", "offer_letter"],
};

// Each is a title (Title Case, copyLaws).
export const AREA_LABEL: Record<ApproverArea, string> = {
  academic: "Academic Approver",
  eligibility: "Eligibility Approver",
  financial: "Financial Approver",
};

// What each area signs off, said the way a person reads it.
export const AREA_COVERS: Record<ApproverArea, string> = {
  academic: "Transcripts and Recommendations",
  eligibility: "Test Scores",
  financial: "Financial Aid and Offer Letters",
};

export function isApproverArea(v: unknown): v is ApproverArea {
  return typeof v === "string" && (APPROVER_AREAS as readonly string[]).includes(v);
}

// The area a document type belongs to, or null for a type nobody signs
// off (metrics, a profile, a board document, other, film, no type).
export function approverAreaOf(category: string | null | undefined): ApproverArea | null {
  if (!category) return null;
  for (const area of APPROVER_AREAS) if ((AREA_CATEGORIES[area] as readonly string[]).includes(category)) return area;
  return null;
}

export interface NamedApprover {
  id: string;
  name: string;
}

export type ApproverMap = Record<ApproverArea, NamedApprover | null>;

export const NOBODY_NAMED: ApproverMap = { academic: null, eligibility: null, financial: null };

// Who may mark a document of this type Ready.
//   open:    no area, or nobody named for it: any Admin, one tap.
//   mine:    the person asking is the named approver.
//   waiting: somebody else is named; the person asking may not.
export type ReadyGate =
  | { kind: "open"; area: ApproverArea | null }
  | { kind: "mine"; area: ApproverArea; approver: NamedApprover }
  | { kind: "waiting"; area: ApproverArea; approver: NamedApprover };

export function readyGate(category: string | null | undefined, approvers: ApproverMap, userId: string): ReadyGate {
  const area = approverAreaOf(category);
  if (!area) return { kind: "open", area: null };
  const approver = approvers[area];
  if (!approver) return { kind: "open", area };
  return approver.id === userId ? { kind: "mine", area, approver } : { kind: "waiting", area, approver };
}

export function canMarkReady(gate: ReadyGate): boolean {
  return gate.kind !== "waiting";
}

// What a person who may not mark Ready sees instead of the button.
export function waitingTitle(approver: NamedApprover): string {
  return `Waiting on ${approver.name} to Approve`;
}

// ── Who marks Ready (B3, 2026-11-28) ────────────────────────────────
// Dave's ruling (B0 pick 7, "Allow me to completely control"): the
// org's Master Account and the athlete's advisor mark a document Ready,
// and the Master Account keeps complete control: it approves any
// document and takes back any approval. An area approver named in
// Organization Settings may also approve that area. Nobody else marks
// Ready. An org with no Master Account named keeps the old rule: any
// Admin. The database holds the same rule (migration 0080).
export interface ReadyAuthority {
  masterId: string | null;
  // The advisors of every athlete the document is filed to or about.
  advisorIds: string[];
  // Who marked it Ready, when it is Ready.
  approvedBy: string | null;
}

export const OPEN_AUTHORITY: ReadyAuthority = { masterId: null, advisorIds: [], approvedBy: null };

export function readyRefusal(to: string, from: string, gate: ReadyGate, userId: string, auth: ReadyAuthority): string | null {
  if (!auth.masterId || userId === auth.masterId) return null;
  if (to === "ready") {
    if (auth.advisorIds.includes(userId) || gate.kind === "mine") return null;
    return "Only the Master Account or this athlete's advisor marks a document Ready.";
  }
  if (from === "ready" && to === "needs_review") {
    if (auth.approvedBy && auth.approvedBy === userId) return null;
    return "Only the Master Account, or the person who approved it, takes an approval back.";
  }
  return null;
}

// Whether a person may mark Ready at all, for the screen's button.
export function mayMarkReady(gate: ReadyGate, userId: string, auth: ReadyAuthority): boolean {
  return readyRefusal("ready", "needs_review", gate, userId, auth) === null;
}

// Who the document is waiting on, in plain words, for a document that is
// not Ready yet. Never "Nobody Yet".
export function waitingOnLine(auth: ReadyAuthority, masterName: string | null, advisorNames: string[]): string {
  const people = [masterName ?? (auth.masterId ? "the Master Account" : null), ...advisorNames].filter((x): x is string => !!x);
  if (people.length === 0) return "Waiting on an Admin to approve.";
  return `Waiting on ${people.length === 1 ? people[0] : `${people.slice(0, -1).join(", ")} or ${people[people.length - 1]}`} to approve.`;
}
