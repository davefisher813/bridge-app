// B9, 2026-11-29: the AI spending screen shows failure, and a dead AI is
// visible. Dave's rulings: a screen that reports on the AI reports all of
// it, worked and failed; a total equals the sum of the items listed under
// it, to the cent; whether the AI is alive is a fact the app states.
//
// Verified these laws bite: took the failure report out of the caller's
// catch and watched "a call that cannot reach the AI is recorded" fail;
// summed the exact cost instead of the listed cents and watched the
// to-the-cent law fail; let healthFrom call a failing latest call
// "Working" and watched the health law fail; reverted each.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { createAnthropicCaller, type MessagesClient, type ModelUsage } from "@/lib/ai/anthropicCaller";
import type { ModelCallOptions } from "@/lib/docai/pipeline";
import { displayError, FAILURES_RECORDED_FROM, FAILURES_RECORDED_FROM_LABEL, healthFrom, isKeyFailure, listedCents, monthLine, summarizeMonth } from "@/lib/ops/docaiHealth";

const src = (p: string) => readFileSync(p, "utf8");

const call: ModelCallOptions = {
  model: "claude-opus-5",
  maxTokens: 2000,
  system: "Return only JSON.",
  userText: "Read this.",
  records: [{ originalName: "t.pdf", originalSize: 10, mediaType: "application/pdf", blockType: "document", base64: "JVBERi0=" } as never],
  requestId: "req_law",
};

function answering(reply: Partial<Anthropic.Message>): MessagesClient {
  return {
    messages: {
      async create() {
        return {
          id: "msg",
          type: "message",
          role: "assistant",
          model: "claude-opus-5",
          content: [{ type: "text", text: "{\"ok\":true}", citations: null }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
          ...reply,
        } as Anthropic.Message;
      },
    },
  };
}

function throwing(err: unknown): MessagesClient {
  return { messages: { async create() { throw err; } } };
}

describe("LAW: every call is recorded, worked or failed (B9 section 1)", () => {
  it("a call that worked is recorded as worked, with its cost", async () => {
    const seen: ModelUsage[] = [];
    await createAnthropicCaller({ client: answering({}), onUsage: (u) => void seen.push(u) })(call);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ outcome: "worked", error: null });
    expect(seen[0]!.costCents).toBeGreaterThan(0);
  });

  it("a bad key is recorded as failed, at no cost, with the reason the person sees", async () => {
    const seen: ModelUsage[] = [];
    const caller = createAnthropicCaller({ client: throwing(Object.assign(new Error("401 invalid x-api-key"), { status: 401 })), onUsage: (u) => void seen.push(u) });
    const thrown = await caller(call).catch((e: Error) => e);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ outcome: "failed", costCents: 0, requestId: "req_law" });
    expect(seen[0]!.error).toMatch(/AI key is missing or not valid/);
    expect((thrown as Error).message).toBe(seen[0]!.error);
    expect(isKeyFailure(seen[0]!.error)).toBe(true);
  });

  it("a call that cannot reach the AI at all is recorded from the app's side", async () => {
    const seen: ModelUsage[] = [];
    const caller = createAnthropicCaller({ client: throwing(Object.assign(new Error("fetch failed"), { name: "APIConnectionError" })), onUsage: (u) => void seen.push(u) });
    await expect(caller(call)).rejects.toThrow(/could not be reached/);
    expect(seen[0]).toMatchObject({ outcome: "failed" });
  });

  it("a billed answer that cannot be used is failed and keeps its cost", async () => {
    const seen: ModelUsage[] = [];
    const caller = createAnthropicCaller({ client: answering({ stop_reason: "max_tokens" }), onUsage: (u) => void seen.push(u) });
    await expect(caller(call)).rejects.toThrow(/cut off/);
    expect(seen[0]).toMatchObject({ outcome: "failed" });
    expect(seen[0]!.costCents).toBeGreaterThan(0);
  });

  it("a failure record that cannot be written never hides why the call failed", async () => {
    const caller = createAnthropicCaller({
      client: throwing(Object.assign(new Error("timed out"), { name: "APIConnectionTimeoutError" })),
      onUsage: () => {
        throw new Error("ledger down");
      },
    });
    await expect(caller(call)).rejects.toThrow(/took too long/);
  });

  it("the action writes the outcome and the reason to the ledger", () => {
    const a = src("src/lib/actions/documents.ts");
    expect(a).toContain("outcome: u.outcome,");
    expect(a).toContain('error: u.outcome === "failed" ? u.error : null,');
    // Only a call that worked proves a real read.
    expect(a).toContain('.eq("document_id", documentId).eq("outcome", "worked")');
  });
});

describe("LAW: the total is the sum of the list under it, to the cent (B9 section 2)", () => {
  it("adding the listed amounts by hand gives the header", () => {
    // The production month as found Nov 29: exact 5.959 cents, listed
    // call by call it is 5 cents, which is what the header now says.
    const calls = [1.98, 1.42, 1.3, 1.259].map((c) => ({ costCents: c, outcome: "worked" as const }));
    const sum = summarizeMonth(calls);
    expect(sum.totalCents).toBe(calls.reduce((t, c) => t + listedCents(c.costCents), 0));
    expect(sum.totalCents).toBe(5);
  });
  it("a failed call lists at $0.00 and is counted", () => {
    const sum = summarizeMonth([{ costCents: 1.35, outcome: "worked" }, { costCents: 0, outcome: "failed" }]);
    expect(sum).toEqual({ totalCents: 1, calls: 2, worked: 1, failed: 1 });
    expect(monthLine(sum, 2000)).toBe("$0.01 of $20.00 this month: 2 calls, 1 worked, 1 failed.");
  });
  it("the screen and More read the same listed total, and the screen names the recording date", () => {
    const page = src("src/app/org/[slug]/doc-ai-spending/page.tsx");
    expect(page).toContain("lede={monthLine(month, spend.capCents)}");
    expect(page).toContain("dollars(listedCents(c.costCents))");
    expect(page).toContain("FAILURES_RECORDED_FROM_LABEL");
    expect(src("src/app/org/[slug]/more/page.tsx")).toContain("dollars(spend.listedCents)");
    expect(FAILURES_RECORDED_FROM).toBe("2026-11-29");
    expect(FAILURES_RECORDED_FROM_LABEL).toBe("Nov 29, 2026");
  });
  it("the month list is not cut at a hundred", () => {
    expect(src("src/lib/data/docaiUsage.ts")).not.toMatch(/\.limit\(100\)/);
  });

  // Found 2026-12-19: past MONTH_CALLS_CEILING, the header (summed from
  // the capped list) would quietly undercount against loadMonthSpend's
  // own uncapped total, which More shows unchanged. Verified this bites:
  // made the header always read summarizeMonth(calls), dropping the
  // truncated branch, and watched this fail; restored it.
  it("past the month-list ceiling, the header switches to the uncapped total and says so", () => {
    const page = src("src/app/org/[slug]/doc-ai-spending/page.tsx");
    expect(page).toMatch(/const truncated = calls\.length >= MONTH_CALLS_CEILING;/);
    expect(page).toMatch(/const month = truncated \? \{ totalCents: spend\.listedCents,[^}]*\} : summarizeMonth\(calls\);/);
    expect(page).toMatch(/\{truncated && \(/);
  });
});

describe("LAW: the AI's health is stated from the record (B9 section 3)", () => {
  const when = (iso: string) => iso.slice(0, 10);
  const ok = { createdAt: "2026-11-20T10:00:00Z", documentName: "transcript.pdf", error: null };
  const bad = { createdAt: "2026-11-21T10:00:00Z", documentName: "aid.pdf", error: "The server's AI key is missing or not valid. An Admin needs to check the ANTHROPIC_API_KEY setting." };
  it("a failing latest call is never presented as healthy", () => {
    const h = healthFrom(ok, bad, 1, when);
    expect(h.state).toBe("failing");
    expect(h.title).toBe("Failing");
    expect(h.tone).toBe("danger");
    expect(h.key).toBe("Not working as of 2026-11-21");
    expect(h.lastWorked).toBe("2026-11-20, transcript.pdf");
    expect(h.lastFailure).toMatch(/^2026-11-21: The server's AI key/);
  });
  it("a raw API body stored as the failure reason is never shown raw", () => {
    const raw = '400 {"type":"error","error":{"type":"invalid_request_error","message":"messages.0.content.0.pdf.source.base64.data: The PDF specified was not valid."},"request_id":"req_011ChzthvvHg8xYkNXwzZAQL"}';
    expect(displayError(raw)).toBe("The model returned an error it did not explain. Try again, or upload a clearer copy of the file.");
    expect(displayError("We could not read this file — it may be damaged.")).toBe("We could not read this file — it may be damaged.");
    expect(displayError(null)).toBe("No reason was given.");
    const h = healthFrom(ok, { ...bad, error: raw }, 1, when);
    expect(h.lastFailure).not.toContain("request_id");
    expect(h.lastFailure).toContain("The model returned an error it did not explain.");
  });
  it("a non-key failure leaves the key not confirmed, still failing", () => {
    const h = healthFrom(ok, { ...bad, error: "The model took too long to answer." }, 1, when);
    expect(h.state).toBe("failing");
    expect(h.key).toBe("Not confirmed: the latest call failed");
  });
  it("working with failures this month says so on its face", () => {
    const h = healthFrom({ ...ok, createdAt: "2026-11-22T10:00:00Z" }, bad, 2, when);
    expect(h.state).toBe("working_with_failures");
    expect(h.title).toBe("Working, 2 Failed This Month");
    expect(h.tone).toBe("warning");
  });
  it("quiet and dead never share a face", () => {
    const quiet = healthFrom(ok, null, 0, when);
    expect(quiet.state).toBe("working");
    expect(quiet.lastFailure).toBe("None since Nov 29, 2026");
    expect(quiet.lastCall).toBe("2026-11-20");
    const none = healthFrom(null, null, 0, when);
    expect(none.state).toBe("no_calls");
  });
});

describe("LAW: the limits count what they limit (B9 section 4)", () => {
  it("the rate limit and the month's count read every recorded attempt, failures included", () => {
    const d = src("src/lib/data/docaiUsage.ts");
    const rate = d.slice(d.indexOf("export async function loadRecentCalls"), d.indexOf("export function rateRefusal"));
    const month = d.slice(d.indexOf("export async function loadMonthSpend"), d.indexOf("export function dollars"));
    expect(rate).not.toContain('"outcome"');
    expect(month).not.toMatch(/\.eq\("outcome"/);
  });
});
