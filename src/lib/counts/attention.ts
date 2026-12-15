// Every needs-attention count, defined once (B10, 2026-11-29).
//
// Dave's rulings: one thing, one number; the app may not say "nothing to
// do" over work that is waiting; a screen may not state as fact what the
// system does not know. Before this file each screen worked its counts
// out in place, so two screens showing the same thing showed two numbers
// (the Nov 24 audit caught three). Every screen that shows one of these
// counts now calls the function here, and src/laws/b10CountLaws.test.ts
// holds that no screen works one out on its own.
//
// Where two screens were found counting genuinely different things, both
// definitions live here under their own names and their own words, so a
// person can tell them apart (B10 section 1): "advising" and "advising,
// still being recruited"; "supporters on file" and "supporters who gave".
//
// Pure: plain rows in, numbers and lists out.

import { checkinDue } from "@/lib/checkins";
import { isScoredStatus } from "@/lib/placement";

// ── Athletes still being recruited ────────────────────────────────────
// An athlete counts as still being recruited by their effective status
// (a Committed target places them even while their own row says Active).
export function isRecruiting(effectiveStatus: string): boolean {
  return isScoredStatus(effectiveStatus);
}

// ── Check-ins due ─────────────────────────────────────────────────────
// Due: still being recruited, and no check-in in CHECKIN_DUE_DAYS (or
// never). A placed, enrolled or graduated athlete is never due. One rule
// for Today, My Athletes, Advisors, the athlete page and Check-Ins.
export function isDueForCheckin(effectiveStatus: string, lastCheckinOn: string | null | undefined, today: Date): boolean {
  return isRecruiting(effectiveStatus) && checkinDue(lastCheckinOn, today);
}

// ── Who advises whom ──────────────────────────────────────────────────
export interface AdvisingCounts {
  // Every athlete each person advises, any status: My Athletes' list.
  all: Map<string, number>;
  // Of those, the ones still being recruited: what a check-in is owed on.
  recruiting: Map<string, number>;
  // Athletes still being recruited with no advisor: Advisors' No Advisor
  // Yet and the roster's advisor=none filter.
  unassignedRecruiting: number;
}

export function advisingCounts(rows: readonly { advisor_id: string | null; effective: string }[]): AdvisingCounts {
  const all = new Map<string, number>();
  const recruiting = new Map<string, number>();
  let unassignedRecruiting = 0;
  for (const r of rows) {
    const live = isRecruiting(r.effective);
    if (r.advisor_id) {
      all.set(r.advisor_id, (all.get(r.advisor_id) ?? 0) + 1);
      if (live) recruiting.set(r.advisor_id, (recruiting.get(r.advisor_id) ?? 0) + 1);
    } else if (live) {
      unassignedRecruiting += 1;
    }
  }
  return { all, recruiting, unassignedRecruiting };
}

// The words for one person's load, both definitions side by side so the
// 6 on My Athletes and the 3 still being recruited are never confused.
export function advisingLine(all: number, recruiting: number): string {
  const a = `${all} ${all === 1 ? "athlete" : "athletes"}`;
  return all === recruiting ? `${a}, all still being recruited` : `${a}, ${recruiting} still being recruited`;
}

// ── Members waiting to sign in ────────────────────────────────────────
// Somebody who has never signed in is invited, not yet in. The person
// looking is always in (they are signed in to look).
export function splitBySignIn<T>(people: readonly T[], isMe: (p: T) => boolean, hasSignedIn: (p: T) => boolean): { active: T[]; invited: T[] } {
  const active: T[] = [];
  const invited: T[] = [];
  for (const p of people) (isMe(p) || hasSignedIn(p) ? active : invited).push(p);
  return { active, invited };
}

// ── Supporters ────────────────────────────────────────────────────────
// Two real counts (found Nov 29: 41 and 40): every supporter record on
// file, and the supporters on file who have given at least one gift.
export function supporterCounts(donorIds: readonly string[], gifts: readonly { donorId: string | null }[]): { onFile: number; gave: number } {
  const onFile = new Set(donorIds);
  const gave = new Set(gifts.map((g) => g.donorId).filter((id): id is string => !!id && onFile.has(id)));
  return { onFile: onFile.size, gave: gave.size };
}

export function supportersLine(c: { onFile: number; gave: number }): string {
  return `${c.onFile} ${c.onFile === 1 ? "supporter" : "supporters"} on file, ${c.gave} ${c.gave === 1 ? "has" : "have"} given`;
}

// ── Calm words ────────────────────────────────────────────────────────
// A line that says there is nothing to do may show only when every count
// it speaks for is truly zero. No screen carries a global calm line today
// (the Nov 24 audit's "Nothing to do right now" is in no version of the
// code); a section's own empty state speaks only for that section.
export function allClear(counts: Record<string, number>): boolean {
  return Object.values(counts).every((n) => n === 0);
}

// ── The register ──────────────────────────────────────────────────────
// Every needs-attention count the app shows, what it counts, the one
// function that counts it, and the screens that read it. The law reads
// this list; a new count joins it.
export interface CountEntry {
  key: string;
  label: string;
  definition: string;
  source: string;
  readers: string[];
}

const P = "src/app/org/[slug]";

export const ATTENTION_COUNTS: CountEntry[] = [
  {
    key: "checkins_due",
    label: "Due for a Check-In",
    definition: "Athletes still being recruited, with an advisor, and no check-in in 14 days (or never).",
    source: "isDueForCheckin (src/lib/counts/attention.ts)",
    readers: [`${P}/page.tsx`, `${P}/mine/page.tsx`, `${P}/advisors/page.tsx`, `${P}/roster/[id]/page.tsx`, `${P}/roster/[id]/checkins/page.tsx`],
  },
  {
    key: "advising_all",
    label: "My Athletes",
    definition: "Every athlete on the roster a person advises, any status.",
    source: "advisingCounts().all (src/lib/counts/attention.ts)",
    readers: [`${P}/page.tsx`, `${P}/mine/page.tsx`, `${P}/advisors/page.tsx`],
  },
  {
    key: "advising_recruiting",
    label: "Still Being Recruited",
    definition: "Of a person's athletes, the ones still being recruited.",
    source: "advisingCounts().recruiting (src/lib/counts/attention.ts)",
    // Today (Dec 15, 2026 redesign) shows advising_all alone, not the
    // pair, so it is not a reader of this half.
    readers: [`${P}/mine/page.tsx`, `${P}/advisors/page.tsx`],
  },
  {
    key: "no_advisor",
    label: "No Advisor Yet",
    definition: "Athletes still being recruited with no advisor.",
    source: "advisingCounts().unassignedRecruiting (src/lib/counts/attention.ts)",
    readers: [`${P}/advisors/page.tsx`, `${P}/roster/page.tsx`],
  },
  {
    key: "waiting_to_sign_in",
    label: "Waiting to Sign In",
    definition: "Admins invited who have never signed in.",
    source: "splitBySignIn (src/lib/counts/attention.ts)",
    readers: [`${P}/members/page.tsx`, `${P}/advisors/page.tsx`],
  },
  {
    key: "submitted_for_review",
    label: "Submitted for Review",
    definition: "Open assignments an athlete has submitted.",
    source: "partitionOrgAssignments (src/lib/data/assignments.ts)",
    readers: [`${P}/page.tsx`, `${P}/assignments/page.tsx`],
  },
  {
    key: "overdue",
    label: "Overdue",
    definition: "Open assignments past their due date and not submitted.",
    source: "partitionOrgAssignments (src/lib/data/assignments.ts)",
    readers: [`${P}/page.tsx`, `${P}/assignments/page.tsx`],
  },
  {
    key: "open_assignments",
    label: "Open Assignments",
    definition: "Assignments not yet approved.",
    source: "loadAssignmentCounts / partitionOrgAssignments (src/lib/data/assignments.ts)",
    readers: [`${P}/mine/page.tsx`, `${P}/assignments/page.tsx`],
  },
  {
    key: "documents_needing_review",
    label: "Needs Review",
    definition: "Documents whose state is Needs Review. A reading that came back with nothing to use is in its own state, Nothing to Use, never here.",
    source: "documentState (src/lib/vault/lifecycle.ts)",
    readers: [`${P}/documents/page.tsx`, `${P}/roster/[id]/page.tsx`],
  },
  {
    key: "follow_ups",
    label: "Needs Follow-Up",
    definition: "Check-ins due plus targets still being worked (Target, In Contact, Visit, Offer).",
    source: "isDueForCheckin plus the open target statuses (src/app/org/[slug]/page.tsx)",
    readers: [`${P}/page.tsx`],
  },
  {
    key: "grants_needing_attention",
    label: "Needs Attention",
    definition: "Grants with a deadline or report date coming up or passed.",
    source: "grantAttention (src/lib/fundraising/grantAttention.ts)",
    readers: [`${P}/fundraising/grants/page.tsx`],
  },
  {
    key: "open_pledges",
    label: "Promised and Not Received",
    definition: "Pledge amounts not yet covered by the gifts linked to them.",
    source: "summarize / donorTotals (src/lib/fundraising/rollup.ts)",
    readers: [`${P}/page.tsx`, `${P}/fundraising/page.tsx`, `${P}/fundraising/donors/page.tsx`],
  },
  {
    key: "supporters",
    label: "Supporters",
    definition: "Supporter records on file, and of those the ones who have given a gift.",
    source: "supporterCounts (src/lib/counts/attention.ts)",
    readers: [`${P}/fundraising/page.tsx`, `${P}/fundraising/donors/page.tsx`],
  },
  {
    key: "approvers_unassigned",
    label: "Nobody Yet",
    definition: "Document areas with no approver beyond the Master Account and advisors.",
    source: "src/lib/documents/approvers.ts",
    readers: [`${P}/settings/page.tsx`],
  },
  {
    key: "targets_not_scored",
    label: "Not Scored",
    definition: "Schools with no score for this athlete yet.",
    source: "the Matches page's own count of unscored rows (src/app/org/[slug]/roster/[id]/matches/page.tsx)",
    readers: [`${P}/roster/[id]/matches/page.tsx`],
  },
];
