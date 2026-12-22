// No screen reads part of a table and calls it the whole (2026-12-22).
//
// Production answers at most 1,000 rows and says nothing about the rest,
// and refuses a URL naming several hundred ids. The fake database does
// both now, so these run the real loaders past a thousand rows.
//
// Verified these laws bite, each planted and reverted: read the coaches
// with one plain select (461 went missing); put `.limit(500)` back on the
// activity log (the total read 500); read the board's fits by athlete in
// one plain select (the second athlete's score went missing); went back to
// naming the schools to keep in clearOutsideRegion (the rescore stopped
// with the fake's 400).

import { beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { buildFixture, IDS, OWNER_ID } from "@/testing/fixture";
import { createFakeClient, type Dataset } from "@/testing/fakeSupabase";
import { chunks, readAll } from "@/lib/data/readAll";
import { loadCoachSuggestionsBySchool } from "@/lib/data/coaches";
import { loadCoachOptions } from "@/lib/data/lookups";
import { loadOrgActivity } from "@/lib/data/activity";
import { loadMonthCalls, loadMonthSpend } from "@/lib/data/docaiUsage";
import { loadFitsForPairs, recomputeFitsForAthlete } from "@/lib/data/fits";

let data: Dataset = buildFixture();
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }), headers: async () => new Headers() }));
beforeEach(() => {
  data = buildFixture();
});
const client = () => createFakeClient(data, { userId: OWNER_ID }) as never;
const org = () => data.athletes!.find((a) => a.id === IDS.athlete)!.org_id as string;
const pad = (n: number) => String(n).padStart(5, "0");

describe("LAW: a read that can pass a thousand rows reads all of them", () => {
  it("readAll takes every page, stops on a short one, and passes an error on rather than a part", async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => i);
    const asked: number[] = [];
    const got = await readAll(async (from, to) => {
      asked.push(from);
      return { data: rows.slice(from, to + 1), error: null };
    });
    expect(got.data).toHaveLength(2500);
    expect(asked).toEqual([0, 1000, 2000]);
    const failed = await readAll(async (from) => (from === 0 ? { data: rows.slice(0, 1000), error: null } : { data: null, error: { message: "lost" } }));
    expect(failed).toEqual({ data: null, error: { message: "lost" } });
    expect(chunks(Array.from({ length: 250 }, (_, i) => i)).map((c) => c.length)).toEqual([100, 100, 50]);
  });

  it("every coach is offered, and a form over every school still loads them", async () => {
    data.college_coaches = Array.from({ length: 1461 }, (_, i) => ({ id: `co${pad(i)}`, school_id: `s${pad(i % 600)}`, name: `Coach ${pad(i)}`, title: null, email: null, phone: null, is_recruiting_coordinator: false }));
    const bySchool = await loadCoachSuggestionsBySchool(client());
    expect(Object.values(bySchool).flat()).toHaveLength(1461);
    const schoolIds = Array.from({ length: 600 }, (_, i) => `s${pad(i)}`);
    expect(Object.values(await loadCoachOptions(client(), schoolIds)).flat()).toHaveLength(1461);
    expect(Object.keys(await loadCoachOptions(client(), ["s00003"]))).toEqual(["s00003"]);
  });

  it("Activity counts, searches and lists the whole log", async () => {
    data.activity_log = Array.from({ length: 1081 }, (_, i) => ({ id: `al${pad(i)}`, org_id: org(), athlete_id: null, actor_id: OWNER_ID, action: "athlete_edited", subject_type: i === 1080 ? "donor" : "athlete", subject_id: null, summary: i === 1080 ? "The very first thing" : `Edit ${i}`, created_at: new Date(Date.UTC(2026, 11, 1) - i * 60_000).toISOString() }));
    const all = await loadOrgActivity(client(), org(), { limit: 50 });
    expect(all.total).toBe(1081);
    expect(all.kinds).toContain("donor");
    expect((await loadOrgActivity(client(), org(), { q: "very first" })).total).toBe(1);
  });

  it("a month of more than a thousand AI calls is listed and totalled whole", async () => {
    const now = new Date("2026-12-20T12:00:00Z");
    data.docai_usage = Array.from({ length: 1500 }, (_, i) => ({ id: `u${pad(i)}`, org_id: org(), created_at: "2026-12-05T12:00:00Z", model: "m", cost_cents: 2, input_tokens: 1, output_tokens: 1, document_id: null, outcome: "worked", error: null }));
    expect(await loadMonthCalls(client(), org(), now)).toHaveLength(1500);
    const spend = await loadMonthSpend(client(), org(), now);
    expect(spend.calls).toBe(1500);
    expect(spend.spentCents).toBe(3000);
  });

  it("the board finds each pair's score however many schools each athlete is scored against", async () => {
    const fit = (athlete: string, i: number) => ({ id: `f-${athlete}-${pad(i)}`, org_id: org(), athlete_id: athlete, school_id: `s${pad(i)}`, score: 60, tag: "Target", partial: false, dimensions: {}, reasons: [], warnings: [], net_cost: null, inputs_hash: "x", computed_at: "2026-12-20T00:00:00Z" });
    data.athlete_school_fits = ["a1", "a2"].flatMap((a) => Array.from({ length: 900 }, (_, i) => fit(a, i)));
    const got = await loadFitsForPairs(client(), org(), [{ athleteId: "a1", schoolId: "s00899" }, { athleteId: "a2", schoolId: "s00898" }]);
    expect([...got.keys()].sort()).toEqual(["a1:s00899", "a2:s00898"]);
  });

  it("an athlete with a match region is rescored when the region holds hundreds of schools", async () => {
    const base = data.schools!.find((s) => s.id === IDS.school)!;
    const make = (i: number, state: string) => ({ ...base, id: `s${pad(i)}`, name: `School ${pad(i)}`, state });
    data.schools = [...Array.from({ length: 640 }, (_, i) => make(i, "CT")), make(900, "TX")];
    Object.assign(data.athletes!.find((a) => a.id === IDS.athlete)!, { status: "Active", match_region: "northeast" });
    data.athlete_school_fits = [{ id: "old", org_id: org(), athlete_id: IDS.athlete, school_id: "s00900", score: 60, tag: "Target", partial: false, dimensions: {}, reasons: [], warnings: [], net_cost: null, inputs_hash: "x", computed_at: "2026-12-01T00:00:00Z" }];
    const r = await recomputeFitsForAthlete(client(), org(), IDS.athlete);
    expect(r).toEqual({ error: null, count: 640 });
    expect(data.athlete_school_fits!.some((f) => f.school_id === "s00900")).toBe(false);
  });
});

describe("LAW: no read asks for more than the database will give", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !/\.test\./.test(f) ? [p] : [];
    });
  const SRC = join(process.cwd(), "src");
  const all = files(SRC)
    .map((p) => ({ p: relative(SRC, p), text: readFileSync(p, "utf8") }))
    .filter((f) => !f.p.startsWith("laws/") && !f.p.startsWith("testing/"));

  it("a .limit() past 1,000 is a promise the database does not keep", () => {
    const bad = all.flatMap((f) => [...f.text.matchAll(/\.limit\((\d[\d_]*)\)/g)].filter((m) => Number(m[1]!.replace(/_/g, "")) > 1000).map((m) => `${f.p} ${m[0]}`));
    expect(bad).toEqual([]);
  });

  // The tables already past a thousand rows, or on their way there. One
  // school or one athlete at a time is fine; the whole table is not.
  it("the big tables are only read whole through readAll", () => {
    const BIG = /\.from\("(schools|college_coaches|activity_log|docai_usage|athlete_school_fits|high_schools)"\)\s*\.select\(/g;
    const bad: string[] = [];
    for (const f of all) {
      for (const m of f.text.matchAll(BIG)) {
        const after = f.text.slice(m.index!, m.index! + 420).split(/;\n|\),\n|\n\n/)[0]!;
        const bounded = /\.range\(|\.limit\(|maybeSingle\(|\.single\(|head: true|\.eq\("(id|school_id|name_key)"|\.in\("(id|school_id)"/.test(after) || /count: "exact", head/.test(after);
        if (!bounded) bad.push(`${f.p}: ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
