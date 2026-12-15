// The real ModelCaller: the one thing src/lib/docai never knew about.
//
// The pipeline in src/lib/docai/pipeline.ts takes a function that turns
// a system prompt, a user prompt and the ingested files into the model's
// text. Until 2026-09-21 the only implementation was the stub. This one
// calls the Anthropic API through the official SDK, hands the files over
// as document and image blocks, reports what the call cost to whoever
// keeps the ledger, and turns a refusal or an empty answer into an error
// the pipeline already knows how to file as a failed extraction.
//
// Kept out of src/lib/docai on purpose (CLAUDE.md, the walled-off rule):
// that module stays free of the SDK, the environment and the network so
// it can run in the test bench and under vitest with a scripted model.

import Anthropic from "@anthropic-ai/sdk";
import type { ModelCallOptions, ModelCaller } from "@/lib/docai/pipeline";

export interface ModelUsage {
  requestId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costCents: number;
  // B9, 2026-11-29: every attempt is reported, worked or failed. A failed
  // one carries why, in the words the person sees.
  outcome: "worked" | "failed";
  error: string | null;
}

// List price per million tokens, Anthropic first-party rates as of
// 2026-06. A model not in the table is charged at the Opus rate, which
// errs on the side of the budget running out early rather than late.
export const PRICE_PER_MILLION: Record<string, { input: number; output: number }> = {
  "claude-opus-5": { input: 5, output: 25 },
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-opus-4-7": { input: 5, output: 25 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-sonnet-4-6": { input: 3, output: 15 },
  "claude-haiku-4-5": { input: 1, output: 5 },
  "claude-haiku-4-5-20251001": { input: 1, output: 5 },
};

// The API answers with the resolved snapshot id (a dated one) for an
// alias, so the lookup takes the longest listed id that prefixes the
// model. Nothing listed falls through to the Opus rate.
export function priceFor(model: string): { input: number; output: number } {
  const exact = PRICE_PER_MILLION[model];
  if (exact) return exact;
  const prefix = Object.keys(PRICE_PER_MILLION)
    .filter((k) => model.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  return prefix ? PRICE_PER_MILLION[prefix]! : PRICE_PER_MILLION["claude-opus-5"]!;
}

// Cache reads are a tenth of the input rate and cache writes a quarter
// over it. Rounded to a thousandth of a cent, which is what the ledger
// column holds.
export function costCents(model: string, usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }): number {
  const price = priceFor(model);
  const dollars =
    (usage.inputTokens * price.input + usage.outputTokens * price.output + usage.cacheReadTokens * price.input * 0.1 + usage.cacheWriteTokens * price.input * 1.25) / 1_000_000;
  return Math.round(dollars * 100 * 1000) / 1000;
}

export class ModelRefusedError extends Error {
  constructor(explanation?: string | null) {
    super(explanation ? `The model declined to read this document: ${explanation}` : "The model declined to read this document.");
    this.name = "ModelRefusedError";
  }
}

// The slice of the SDK client this file uses, so a test can hand in a
// fake without the network.
export interface MessagesClient {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> };
}

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

// Every file the browser ingested, as the block the API takes for it. A
// file the model cannot read (a HEIC, an unknown type) is named in the
// prompt rather than dropped in silence, so the model can say so.
export function contentFor(opts: ModelCallOptions): Anthropic.ContentBlockParam[] {
  const blocks: Anthropic.ContentBlockParam[] = [];
  const unreadable: string[] = [];
  for (const r of opts.records) {
    if (r.blockType === "document" && r.mediaType === "application/pdf" && r.base64) {
      blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: r.base64 } });
    } else if (r.blockType === "text" && r.base64) {
      // A Word, Excel, CSV or text file, already turned into text.
      blocks.push({ type: "document", source: { type: "text", media_type: "text/plain", data: Buffer.from(r.base64, "base64").toString("utf8") }, title: r.originalName });
    } else if (r.blockType === "image" && IMAGE_TYPES.has(r.mediaType) && r.base64) {
      blocks.push({ type: "image", source: { type: "base64", media_type: r.mediaType as "image/jpeg" | "image/png" | "image/gif" | "image/webp", data: r.base64 } });
    } else {
      unreadable.push(`${r.originalName}${r.fallbackReason ? ` (${r.fallbackReason})` : ""}`);
    }
  }
  const note = unreadable.length ? `\n\nFiles that could not be attached: ${unreadable.join("; ")}.` : "";
  blocks.push({ type: "text", text: `${opts.userText}${note}` });
  return blocks;
}

export interface AnthropicCallerOptions {
  client?: MessagesClient;
  // Called once per attempt, when it ends, worked or failed (B9). The
  // action that owns the document writes it to the ledger, so a dead key
  // can never look like a quiet month again.
  onUsage?: (usage: ModelUsage) => Promise<void> | void;
}

// What the API's own errors mean to the person who uploaded the file.
// The SDK's messages name status codes and request ids; the document
// screen needs a sentence that says what to do. Anything unrecognised
// keeps the SDK's message so it can still be diagnosed.
// What Anthropic itself answered, for an Admin diagnosing a failure: the
// status, the error type and its message, with anything shaped like a key
// scrubbed. The sentence below tells a person what to do; this says why.
export function apiErrorDetail(e: unknown): string {
  const err = e as { status?: number; message?: string; error?: { error?: { type?: string; message?: string }; type?: string; message?: string } };
  const body = err.error?.error ?? err.error;
  const type = body?.type;
  const message = body?.message ?? err.message ?? String(e);
  const text = [err.status, type, message].filter((x) => x !== undefined && x !== "").join(" ");
  return text.replace(/sk-ant-[A-Za-z0-9_-]+/g, "[key]").replace(/\s+/g, " ").slice(0, 300);
}

// The key as the environment holds it, with the stray quotes or spaces a
// paste into a settings box can leave around it removed.
export function cleanApiKey(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const cleaned = raw.trim().replace(/^["']+|["']+$/g, "").trim();
  return cleaned === "" ? undefined : cleaned;
}

// The shape of the key, never its value: enough to tell a truncated or
// quoted paste from a revoked key when the API answers 401.
export function apiKeyShape(raw: string | undefined): string {
  if (raw === undefined) return "not set";
  const cleaned = cleanApiKey(raw);
  return [
    `length ${raw.length}`,
    `starts ${raw.slice(0, 7) === "sk-ant-" ? "sk-ant-" : "differently"}`,
    // The console shows the last four characters of every key, so this is
    // how an Admin tells a mistyped copy from the key they made.
    `ends ${cleaned && cleaned.length >= 12 ? cleaned.slice(-4) : "n/a"}`,
    `whitespace ${/\s/.test(raw) ? "yes" : "no"}`,
    `quotes ${/["']/.test(raw) ? "yes" : "no"}`,
    cleaned === raw ? "unchanged by cleaning" : `cleaned length ${cleaned?.length ?? 0}`,
  ].join(", ");
}

export function explainApiError(e: unknown): string {
  const err = e as { status?: number; message?: string; name?: string };
  const msg = (err.message ?? String(e)).toLowerCase();
  const status = err.status;
  if (/password|encrypted/.test(msg)) return "This PDF is password protected. Save a copy without the password and upload that.";
  if (/could not process (the )?(pdf|image)|invalid (pdf|image)|corrupt|unable to (read|open|decode)/.test(msg)) {
    return "The file could not be opened by the model. Export it again, or take a photo of the page instead.";
  }
  if (/too many pages|page limit|maximum.*pages|exceeds the maximum number of pages/.test(msg)) return "This PDF has more pages than the model reads at once. Upload the transcript pages on their own.";
  if (status === 413 || /request_too_large|too large|exceeds.*(size|bytes)/.test(msg)) return "The file is too large for the model. Scan it at a lower resolution, or upload the pages one at a time.";
  if (status === 401 || status === 403 || /authentication|invalid x-api-key|api key/.test(msg)) return `The server's AI key is missing or not valid. An Admin needs to check the ANTHROPIC_API_KEY setting. Anthropic said: ${apiErrorDetail(e)}`;
  if (status === 429 || /rate limit|rate_limit/.test(msg)) return "The model is busy right now. Wait a minute and read it again.";
  if (status === 529 || /overloaded/.test(msg)) return "The model is overloaded right now. Wait a minute and read it again.";
  if (status === 400 && /credit|billing|balance/.test(msg)) return "The AI account is out of credit. An Admin needs to top it up.";
  if (err.name === "APIConnectionTimeoutError" || /timed? ?out/.test(msg)) return "The model took too long to answer. Try again, or upload fewer pages at once.";
  if (err.name === "APIConnectionError" || /econnreset|enotfound|network|fetch failed/.test(msg)) return "The model could not be reached. Check the connection and try again.";
  // Every pattern above is a known shape of the SDK's own message. What
  // is left is an Anthropic API error this function does not recognize,
  // whose `.message` is the status code and the raw JSON body
  // (anthropicCaller.test.ts's fakes build errors exactly that way): a
  // 2026-12-14 sweep found that raw body shown to the uploader as the
  // failure reason. The console.error two lines above this function's
  // one call site already wrote the same detail to the server log, so
  // nothing is lost by never putting it in front of a person.
  return "The model returned an error it did not explain. Try again, or upload a clearer copy of the file.";
}

export function createAnthropicCaller(opts: AnthropicCallerOptions = {}): ModelCaller {
  // A reading has to finish, or fail, inside the five minutes the
  // hosting function allows, so the SDK's ten minute default would let
  // the function be killed with the document left at "processing".
  // One retry covers a 429 or a 5xx blip; the timeout is per attempt.
  // B7, 2026-11-28: 60 seconds and one retry (it was 100 and two), so a
  // failing read says so in about two minutes instead of five.
  const client: MessagesClient = opts.client ?? new Anthropic({ apiKey: cleanApiKey(process.env.ANTHROPIC_API_KEY), timeout: 60_000, maxRetries: 1 });
  return async (call) => {
    const content = contentFor(call);
    if (content.length === 1) throw new Error("None of the files can be read by the model.");

    // Reports the attempt, then throws. A record that cannot be written
    // never hides the reason the call failed.
    const fail = async (reason: string | Error, usage?: Omit<ModelUsage, "outcome" | "error">): Promise<never> => {
      const err = typeof reason === "string" ? new Error(reason) : reason;
      const error = err.message;
      const record: ModelUsage = {
        ...(usage ?? { requestId: call.requestId, model: call.model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costCents: 0 }),
        outcome: "failed",
        error,
      };
      try {
        if (opts.onUsage) await opts.onUsage(record);
      } catch (e) {
        console.error(`[docai] A failed call could not be recorded: ${(e as Error).message}`);
      }
      throw err;
    };

    let response: Anthropic.Message;
    try {
      response = await client.messages.create({
        model: call.model,
        // The pipeline asks for a few hundred to a few thousand tokens of
        // JSON. Thinking on the current models counts against the same
        // ceiling, so the floor is high enough that an answer is never
        // cut off mid-brace.
        max_tokens: Math.max(call.maxTokens, 16000),
        // No sampling parameters (temperature, top_p, top_k) on purpose:
        // the current models reject them with a 400 ("`temperature` is
        // deprecated for this model"), which failed every document read in
        // production on 2026-09-30. Repeatability comes from the schema
        // check on the answer and the document's content hash, not from
        // the sampler. src/lib/ai/anthropicCaller.test.ts holds this.
        system: call.system,
        messages: [{ role: "user", content }],
      });
    } catch (e) {
      // Runtime logs are kept for an hour, so the real answer goes there too.
      console.error(`[docai] Anthropic call failed (model ${call.model}): ${apiErrorDetail(e)}. Key: ${apiKeyShape(process.env.ANTHROPIC_API_KEY)}`);
      // The AI could not be reached, or said no before reading: recorded
      // from the app's side at no cost, with the reason (B9).
      return fail(explainApiError(e));
    }

    const usage: Omit<ModelUsage, "outcome" | "error"> = {
      requestId: call.requestId,
      model: response.model || call.model,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
      costCents: 0,
    };
    // Priced on the model that was asked for: the ledger records what the
    // API says it served, but the rate is looked up by the alias first.
    usage.costCents = costCents(call.model, usage);

    // A billed answer that cannot be used is a failed call with its cost.
    if (response.stop_reason === "refusal") return fail(new ModelRefusedError(response.stop_details?.explanation ?? null), usage);
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    if (!text) return fail(`The model returned no text (stop reason ${response.stop_reason ?? "unknown"}).`, usage);
    if (response.stop_reason === "max_tokens") return fail("The model's answer was cut off before it finished.", usage);

    if (opts.onUsage) await opts.onUsage({ ...usage, outcome: "worked", error: null });
    return text;
  };
}
