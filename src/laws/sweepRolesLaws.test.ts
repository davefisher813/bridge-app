// One person, one name, one role; one state, one word for it (Dave's logic
// sweep, 2026-12-22, parts 6 and 7).
//
// Verified these laws bite, each planted and reverted: seatNameFrom()
// returned the typed name (every board screen kept the old one); the
// activity log said "by the system" for a person it could not name; Read
// Again wrote no athlete on a pending reading (the sender lost their file);
// Targets dropped the notice; SeatCard printed the commitment of a resigned
// seat; the documents list counted 24-hour blocks again.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { buildFixture, FAMILY_ID, IDS, MEMBER_ID, ORG_WITH_MODULES, OWNER_ID } from "@/testing/fixture";
import { createFakeClient, type Dataset } from "@/testing/fakeSupabase";
import { seatNameFrom } from "@/lib/data/seatNames";
import { SOMEONE_WHO_LEFT } from "@/lib/copy/personName";
import { grantAttention } from "@/lib/fundraising/grantAttention";
import { idleSeatLine } from "@/lib/governance/giveGet";
import { noEmailAddress } from "@/lib/org/noEmail";

let currentUser: string | null = OWNER_ID;
let data: Dataset = buildFixture();

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error("NEXT_REDIRECT:" + url);
  },
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => createFakeClient(data, { userId: currentUser }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => createFakeClient(data, { userId: currentUser }) }));

beforeEach(() => {
  currentUser = OWNER_ID;
  data = buildFixture();
});

const P = (v: Record<string, string>) => Promise.resolve(v);
const plain = (html: string) => html.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
async function html(modulePath: string, params: Record<string, string> = {}, search: Record<string, string> = {}): Promise<string> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const mod = (await import(/* @vite-ignore */ modulePath)) as { default: (p: Record<string, unknown>) => Promise<unknown> };
  return plain(renderToStaticMarkup((await mod.default({ params: P({ slug: ORG_WITH_MODULES, ...params }), searchParams: P(search) })) as never));
}
const words = async (m: string, params?: Record<string, string>, search?: Record<string, string>) => (await html(m, params, search)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const seat = () => data.board_members!.find((m) => m.id === IDS.boardMember)!;

describe("LAW: a board seat is called what the person in it is called", () => {
  it("their sign-in's name, else their donor record's, else what was typed", () => {
    expect(seatNameFrom("Old Name", "Pat New", "pat donor")).toEqual({ name: "Pat New", source: "sign-in" });
    expect(seatNameFrom("Old Name", null, "pat donor")).toEqual({ name: "Pat Donor", source: "donor record" });
    expect(seatNameFrom("Old Name", " ", null)).toEqual({ name: "Old Name", source: null });
  });

  it("on the board, Every Seat, the seat, its edit screen and the gift forms, whatever the seat itself still says", async () => {
    seat().name = "Somebody Else";
    const id = { id: IDS.board, memberId: IDS.boardMember };
    for (const [path, params] of [
      ["@/app/org/[slug]/board-governance/[id]/page", { id: IDS.board }],
      ["@/app/org/[slug]/board-governance/members/page", {}],
      ["@/app/org/[slug]/board-governance/[id]/seats/[memberId]/page", id],
      ["@/app/org/[slug]/board-governance/[id]/seats/[memberId]/edit/page", id],
      ["@/app/org/[slug]/fundraising/gifts/new/page", {}],
    ] as [string, Record<string, string>][]) {
      const page = await html(path, params);
      expect(page, path).toContain("Example Member");
      expect(page, path).not.toContain("Somebody Else");
    }
    expect(await html("@/app/org/[slug]/board-governance/[id]/seats/[memberId]/edit/page", id)).toMatch(/From their sign-in\. Change it there\./);
  });
});

describe("LAW: somebody who left is not the system, and not another role", () => {
  it("in the log and in a thread", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { ActivityRows } = await import("@/components/ActivityRows");
    const row = { id: "1", action: "document_uploaded", subjectType: "document", subjectId: null, athleteId: null, summary: "Uploaded a document", createdAt: "2026-10-02T12:00:00Z", actorName: null } as const;
    const log = (actorId: string | null) => plain(renderToStaticMarkup(createElement(ActivityRows, { slug: "x", rows: [{ ...row, actorId }] as never })));
    expect(log("gone")).toContain(`by ${SOMEONE_WHO_LEFT}`);
    expect(log(null)).toContain("by the system");
    const { MessageThread } = await import("@/components/MessageThread");
    const m = { id: "m", authorId: "gone", authorName: null, body: "Hi", createdAt: "2026-10-02T12:00:00Z" };
    const thread = (staff: boolean) => plain(renderToStaticMarkup(createElement(MessageThread, { messages: [m], meId: "me", remove: staff ? async () => {} : undefined })));
    expect(thread(true)).toContain(SOMEONE_WHO_LEFT);
    expect(thread(false)).toContain("Athlete");
  });
});

describe("LAW: a seat that is not active carries no commitment, on either side", () => {
  it("the holder reads the sentence the staff read, and no target", async () => {
    seat().status = "resigned";
    const line = idleSeatLine("resigned")!;
    expect(await words("@/app/org/[slug]/board-governance/[id]/seats/[memberId]/page", { id: IDS.board, memberId: IDS.boardMember })).toContain(line);
    currentUser = MEMBER_ID;
    const home = await words("@/app/org/[slug]/member/page");
    expect(home).toContain(line);
    expect(home).not.toMatch(/Still to Go|Commitment \$/);
    currentUser = OWNER_ID;
    const donor = await words("@/app/org/[slug]/fundraising/donors/[id]/page", { id: IDS.donor });
    expect(donor).not.toMatch(/Sits on a Board/);
    expect(donor).toMatch(/Board Seat .*?Resigned/);
  });
});

describe("LAW: a bulk change says what it did", () => {
  it("on Targets and on Assignments, the notice and the refusal both show", async () => {
    for (const path of ["@/app/org/[slug]/targets/page", "@/app/org/[slug]/assignments/page"]) {
      expect(await words(path, {}, { notice: "3 updated, 2 skipped." }), path).toContain("3 updated, 2 skipped.");
      expect(await words(path, {}, { error: "Pick a status." }), path).toContain("Pick a status.");
    }
  });
});

describe("LAW: a reading never takes a file off the athlete who sent it", () => {
  it("both ways a reading can end without being applied keep the sender", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/lib/actions/documents.ts", "utf8");
    expect(src).toContain("athlete_id: canAutoApply ? topCandidate!.athlete.id : sentFor,");
    expect(src).toContain("sentFor: doc.athlete_id }");
    expect(src).not.toMatch(/status: "pending", athlete_id: null/);
  });

  it("and their file, read and waiting, can still be applied to them", async () => {
    const doc = data.documents!.find((d) => d.status === "pending" && d.extracted && d.category === "transcript") ?? data.documents!.find((d) => d.id === IDS.document)!;
    Object.assign(doc, { status: "pending", lifecycle: "needs_review", athlete_id: IDS.athlete, candidates: [], category: "transcript", read_by: "claude", extracted: { studentName: "Fixture Athlete", gpa: 3.4 } });
    const page = await words("@/app/org/[slug]/documents/[id]/page", { id: doc.id as string });
    expect(page).toMatch(/Pick the Athlete/);
    expect(page).toMatch(/Fixture Athlete Sent from their own login/);
    expect(page).not.toMatch(/Matched To/);
  });
});

describe("LAW: days are the org's calendar days", () => {
  it("a file uploaded last night was uploaded yesterday", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-22T14:00:00Z"), toFake: ["Date"] });
    try {
      const doc = data.documents!.find((d) => d.id === IDS.document)!;
      // 10:30pm in New York on Dec 21: under a day ago, and yesterday.
      Object.assign(doc, { title: "The Late One", created_at: "2026-12-22T03:30:00Z", lifecycle: "needs_review", status: "pending" });
      data.documents = [doc];
      expect(await words("@/app/org/[slug]/documents/page")).toMatch(/The Late One .*?yesterday/);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("LAW: small states with one answer", () => {
  it("a grant marked Applied has not missed its application deadline, date or no date", () => {
    const g = { deadline_on: "2026-11-01", applied_on: null, decision_expected_on: null, report_due_on: null };
    expect(grantAttention({ ...g, status: "researching" }, "2026-12-22")?.kind).toBe("deadline");
    expect(grantAttention({ ...g, status: "applied" }, "2026-12-22")).toBeNull();
  });

  it("a stand-in address is never shown or mailed to", async () => {
    const fake = noEmailAddress();
    data.users!.find((u) => u.id === OWNER_ID)!.email = fake;
    for (const [user, path] of [[MEMBER_ID, "@/app/org/[slug]/member/more/page"], [FAMILY_ID, "@/app/org/[slug]/family/more/page"]] as const) {
      currentUser = user;
      expect(await html(path), path).not.toContain(fake);
    }
  });

  it("a target at a school with coaches on file does not say there are none", async () => {
    const t = data.recruiting_targets!.find((x) => x.id === IDS.target)!;
    t.coach_name = null;
    data.college_coaches = [{ id: "co1", school_id: t.school_id, name: "Coach One", title: null, email: null, phone: null, is_recruiting_coordinator: false }];
    const page = () => words("@/app/org/[slug]/targets/[id]/page", { id: IDS.target });
    expect(await page()).toMatch(/No Coach Picked/);
    data.college_coaches = [];
    expect(await page()).toMatch(/No Coach on File/);
  });

  it("an athlete's check-in is due where Today counts it: never logged counts, no advisor does not", async () => {
    data.athlete_checkins = [];
    const a = data.athletes!.find((x) => x.id === IDS.athlete)!;
    a.advisor_id = OWNER_ID;
    const page = () => words("@/app/org/[slug]/roster/[id]/page", { id: IDS.athlete });
    expect(await page()).toMatch(/Check-Ins None yet · due for one/);
    a.advisor_id = null;
    expect(await page()).toMatch(/Check-Ins None yet(?! ·)/);
  });
});
