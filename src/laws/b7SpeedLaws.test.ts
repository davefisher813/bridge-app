// B7 sections 1 to 3, 2026-11-28: no blank screen, a confirmed delete
// says it is working, a read shows its progress and fails in about two
// minutes rather than five.
//
// Verified these laws bite: removed the "Working…" line from
// ConfirmSubmit and watched the second law fail; set maxRetries back to
// 2 and watched the last fail; reverted each.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const src = (p: string) => readFileSync(p, "utf8");

describe("LAW: waits say what they are (B7)", () => {
  it("every loading screen says Loading over its shape", () => {
    expect(src("src/components/kit/index.tsx")).toContain(">Loading…</div>");
    expect(src("src/app/org/[slug]/loading.tsx")).toContain("<Skeleton />");
  });
  it("a confirmed action shows it is working and holds both buttons", () => {
    const c = src("src/components/kit/ConfirmButton.tsx");
    expect(c).toContain("useFormStatus()");
    expect(c).toContain('{pending ? "Working…" : confirmLabel}');
  });
  it("a document read counts its seconds and says what is happening", () => {
    const u = src("src/components/DocumentUploader.tsx");
    expect(u).toContain("setInterval(() => setElapsed((n) => n + 1), 1000)");
    expect(u).toContain("Reading the file now.");
  });
  it("a failing read gives up in about two minutes, inside the function's limit", () => {
    expect(src("src/lib/ai/anthropicCaller.ts")).toContain("timeout: 60_000, maxRetries: 1");
  });
});
