import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { apiKeyShape, cleanApiKey, contentFor, costCents, createAnthropicCaller, explainApiError, ModelRefusedError, type MessagesClient, type ModelUsage } from "./anthropicCaller";
import type { ModelCallOptions } from "@/lib/docai/pipeline";
import type { IngestedRecord } from "@/lib/docai/types";

const record = (over: Partial<IngestedRecord>): IngestedRecord => ({
  originalName: "scan.pdf",
  originalSize: 1000,
  originalMime: "application/pdf",
  kind: "pdf",
  sourceRole: "coordinator",
  ingestedAt: "2026-09-21T00:00:00.000Z",
  requestId: "req_1",
  mediaType: "application/pdf",
  base64: "JVBERi0=",
  blockType: "document",
  ...over,
});

const call = (over: Partial<ModelCallOptions> = {}): ModelCallOptions => ({
  model: "claude-opus-5",
  maxTokens: 2000,
  system: "Return only JSON.",
  userText: "Read this transcript.",
  records: [record({})],
  requestId: "req_1_extract",
  ...over,
});

function fakeClient(reply: Partial<Anthropic.Message>, seen: Anthropic.MessageCreateParamsNonStreaming[] = []): MessagesClient {
  return {
    messages: {
      async create(params) {
        seen.push(params);
        return {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: params.model,
          content: [{ type: "text", text: "{\"ok\":true}", citations: null }],
          stop_reason: "end_turn",
          stop_sequence: null,
          stop_details: null,
          usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null, server_tool_use: null, service_tier: null, inference_geo: null, speed: null, iterations: null },
          ...reply,
        } as Anthropic.Message;
      },
    },
  };
}

describe("the real model caller", () => {
  it("sends a PDF as a document block and an image as an image block, then the prompt", () => {
    const blocks = contentFor(call({ records: [record({}), record({ originalName: "page.jpg", kind: "image", mediaType: "image/jpeg", blockType: "image", base64: "/9j/" })] }));
    expect(blocks.map((b) => b.type)).toEqual(["document", "image", "text"]);
  });

  it("names a file it cannot attach instead of dropping it silently", () => {
    const blocks = contentFor(call({ records: [record({}), record({ originalName: "photo.heic", kind: "heic", mediaType: "image/heic", blockType: "image", fallbackReason: "HEIC cannot be decoded here" })] }));
    const text = blocks.find((b) => b.type === "text") as { text: string };
    expect(blocks).toHaveLength(2);
    expect(text.text).toMatch(/photo\.heic \(HEIC cannot be decoded here\)/);
  });

  it("refuses to call with nothing the model can read", async () => {
    const caller = createAnthropicCaller({ client: fakeClient({}) });
    await expect(caller(call({ records: [record({ kind: "unknown", mediaType: "application/octet-stream", blockType: "document" })] }))).rejects.toThrow(/None of the files/);
  });

  it("returns the text, reports the usage with its cost, and never lowballs max_tokens", async () => {
    const seen: Anthropic.MessageCreateParamsNonStreaming[] = [];
    const usages: ModelUsage[] = [];
    const caller = createAnthropicCaller({ client: fakeClient({}, seen), onUsage: (u) => void usages.push(u) });
    const text = await caller(call());
    expect(text).toBe("{\"ok\":true}");
    expect(seen[0]!.max_tokens).toBeGreaterThanOrEqual(16000);
    expect(seen[0]!.system).toBe("Return only JSON.");
    expect(usages).toHaveLength(1);
    expect(usages[0]).toMatchObject({ requestId: "req_1_extract", model: "claude-opus-5", inputTokens: 1200, outputTokens: 300 });
    // 1200 in at $5/M plus 300 out at $25/M is $0.0135, which is 1.35 cents.
    expect(usages[0]!.costCents).toBe(1.35);
  });

  // Production, 2026-09-30: every read failed with 400 invalid_request_error
  // "`temperature` is deprecated for this model" on claude-haiku-4-5. The
  // fake below refuses the request the way the API does, so a sampling
  // parameter creeping back into the call fails here and not on an upload.
  it("sends none of the sampling parameters newer models reject, whichever model reads", async () => {
    const REJECTED = ["temperature", "top_p", "top_k"];
    const strict: MessagesClient = {
      messages: {
        async create(params) {
          const sent = REJECTED.filter((k) => k in (params as unknown as Record<string, unknown>));
          if (sent.length) throw Object.assign(new Error(`400 {"type":"error","error":{"type":"invalid_request_error","message":"\`${sent[0]}\` is deprecated for this model."}}`), { status: 400 });
          return fakeClient({}).messages.create(params);
        },
      },
    };
    for (const model of ["claude-haiku-4-5-20251001", "claude-haiku-4-5", "claude-opus-5", "claude-sonnet-5"]) {
      const text = await createAnthropicCaller({ client: strict })(call({ model }));
      expect(text, model).toBe("{\"ok\":true}");
    }
  });

  it("a refusal is an error, and it is still charged", async () => {
    const usages: ModelUsage[] = [];
    const caller = createAnthropicCaller({
      client: fakeClient({ stop_reason: "refusal", stop_details: { type: "refusal", category: null, explanation: "not a document" } as Anthropic.Message["stop_details"], content: [] }),
      onUsage: (u) => void usages.push(u),
    });
    await expect(caller(call())).rejects.toThrow(ModelRefusedError);
    expect(usages).toHaveLength(1);
  });

  it("an answer cut off at max_tokens is an error rather than half a JSON object", async () => {
    const caller = createAnthropicCaller({ client: fakeClient({ stop_reason: "max_tokens" }) });
    await expect(caller(call())).rejects.toThrow(/cut off/);
  });

  it("prices a dated snapshot id by its alias, and the cost is on the model that was asked for", async () => {
    expect(costCents("claude-sonnet-5-20260601", { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBe(200);
    expect(costCents("claude-haiku-4-5-20251001", { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBe(100);
    const usages: ModelUsage[] = [];
    const caller = createAnthropicCaller({ client: fakeClient({ model: "claude-haiku-4-5-20251001" }), onUsage: (u) => void usages.push(u) });
    await caller(call({ model: "claude-haiku-4-5" }));
    expect(usages[0]!.model).toBe("claude-haiku-4-5-20251001");
    // 1200 in at $1/M plus 300 out at $5/M: 0.27 cents, the Haiku rate.
    expect(usages[0]!.costCents).toBe(0.27);
  });

  it("prices cache reads and writes, and an unknown model at the Opus rate", () => {
    expect(costCents("claude-haiku-4-5", { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBe(100);
    expect(costCents("claude-opus-5", { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 0 })).toBe(50);
    expect(costCents("claude-opus-5", { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 1_000_000 })).toBe(625);
    expect(costCents("some-future-model", { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBe(500);
  });
});

describe("what the API's errors mean to the person uploading", () => {
  it("names the fix for the errors a real upload hits", () => {
    expect(explainApiError({ status: 400, message: "Could not process PDF: the document is encrypted" })).toMatch(/password protected/);
    expect(explainApiError({ status: 400, message: "Could not process image" })).toMatch(/could not be opened/);
    expect(explainApiError({ status: 413, message: "request_too_large" })).toMatch(/too large/);
    expect(explainApiError({ status: 401, message: "invalid x-api-key" })).toMatch(/AI key/);
    // The banner also says what Anthropic answered, never a key.
    const denied = explainApiError({ status: 403, error: { error: { type: "permission_error", message: "Your API key does not have access to claude-opus-5 sk-ant-api03-SECRET123" } }, message: "403" });
    expect(denied).toMatch(/Anthropic said: 403 permission_error Your API key does not have access/);
    expect(denied).not.toMatch(/SECRET123/);
    expect(explainApiError({ status: 429, message: "rate_limit_error" })).toMatch(/busy/);
    expect(explainApiError({ status: 529, message: "overloaded_error" })).toMatch(/overloaded/);
    expect(explainApiError({ name: "APIConnectionTimeoutError", message: "Request timed out." })).toMatch(/took too long/);
    expect(explainApiError({ name: "APIConnectionError", message: "Connection error." })).toMatch(/could not be reached/);
  });
  // 2026-12-14 sweep: a real Anthropic API error's own .message is the
  // status code plus the raw JSON body (built the same way just below),
  // and an unmatched one used to reach the uploader as that raw text. It
  // is diagnosed from the server log instead now (the console.error at
  // this function's one call site), never shown to a person.
  it("never hands an unrecognised message's raw JSON to a person", () => {
    const raw = explainApiError({ status: 400, message: '400 {"type":"error","error":{"type":"invalid_request_error","message":"messages.0.content.0.pdf.source.base64.data: The PDF specified was not valid."}}' });
    expect(raw).not.toMatch(/\{|"type"|"error"/);
    expect(raw).toBe("The model returned an error it did not explain. Try again, or upload a clearer copy of the file.");
  });
  it("a failing call reaches the pipeline as that sentence", async () => {
    const client: MessagesClient = {
      messages: {
        async create() {
          throw Object.assign(new Error("Could not process PDF: encrypted"), { status: 400 });
        },
      },
    };
    await expect(createAnthropicCaller({ client })(call())).rejects.toThrow(/password protected/);
  });
});

describe("the API key as pasted", () => {
  it("strips quotes and spaces, and says only its shape", () => {
    expect(cleanApiKey('  "sk-ant-abc123"\n')).toBe("sk-ant-abc123");
    expect(cleanApiKey("   ")).toBeUndefined();
    expect(cleanApiKey(undefined)).toBeUndefined();
    const shape = apiKeyShape('"sk-ant-abc123"');
    expect(shape).toMatch(/quotes yes/);
    expect(shape).not.toMatch(/abc123/);
    expect(apiKeyShape("sk-ant-api03-ABCDEFGHIJKLMNOP-wxyz")).toMatch(/ends wxyz/);
    expect(apiKeyShape("sk-ant-api03-ABCDEFGHIJKLMNOP-wxyz")).not.toMatch(/ABCDEFGHIJ/);
    expect(apiKeyShape(undefined)).toBe("not set");
  });
});
