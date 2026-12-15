// The registry's own law: a registry nobody checks is just a second
// place for the book to go stale. Dave's guarantee 1 (one registry) is
// worth nothing if a rule can point at a file that is not there, or
// claim proof it does not have.
//
// Verified these laws bite: pointed a rule's enforcedBy at
// "src/laws/doesNotExist.test.ts" and watched "every enforcedBy pointer
// names a real file" fail naming that rule's id; set proven: true on a
// rule with enforcedBy: null and watched "no rule claims proof with no
// checker" fail; stripped every PROOF_PATTERN match from
// copyLaws.test.ts (title_case's enforcing file) and watched "a rule's
// proven flag is not hand-asserted against a src/laws file that
// disagrees" fail naming title_case (then reverted all three).

import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lawFiles, STANDING_RULES, summary } from "./registry";

const ROOT = process.cwd();

describe("LAW: every standing rule names its checker, or is marked UNENFORCED in plain sight", () => {
  it("every id is unique", () => {
    const ids = STANDING_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every enforcedBy pointer names a real file, and the describe label it quotes is actually in that file", () => {
    for (const rule of STANDING_RULES) {
      if (rule.enforcedBy === null) continue;
      // enforcedBy may name one file or several ("a.ts; b.ts"), each
      // optionally followed by ` - "the describe label"`.
      for (const pointer of rule.enforcedBy.split(";").map((s) => s.trim())) {
        const [filePart, labelPart] = pointer.split(" - ");
        const file = filePart!.trim();
        expect(existsSync(join(ROOT, file)), `${rule.id}: ${file} does not exist`).toBe(true);
        if (labelPart) {
          const label = labelPart.trim().replace(/^"|"$/g, "");
          const text = readFileSync(join(ROOT, file), "utf8");
          expect(text.includes(label), `${rule.id}: "${label}" not found in ${file}`).toBe(true);
        }
      }
    }
  });

  it("no rule claims proof with no checker", () => {
    const offenders = STANDING_RULES.filter((r) => r.proven && r.enforcedBy === null).map((r) => r.id);
    expect(offenders).toEqual([]);
  });

  it("a rule marked UNENFORCED carries a note explaining why", () => {
    for (const rule of STANDING_RULES) {
      if (rule.enforcedBy === null) expect(rule.notes, rule.id).toBeTruthy();
    }
  });

  it("a rule's proven flag is not hand-asserted against a src/laws file that disagrees", () => {
    // proven is computed from the file for lawFiles(); for a rule this
    // registry hand-types it is only honest when it agrees with what
    // the enforcing file itself can be shown to carry. A rule enforced
    // by several files is proven if any one of them is.
    const byFile = new Map(lawFiles().map((f) => [f.file, f.proven]));
    for (const rule of STANDING_RULES) {
      if (!rule.enforcedBy) continue;
      const underLaws = rule.enforcedBy
        .split(";")
        .map((s) => s.split(" - ")[0]!.trim())
        .filter((f) => f.startsWith("src/laws/"))
        .map((f) => f.slice("src/laws/".length))
        .filter((f) => byFile.has(f));
      if (underLaws.length === 0) continue;
      const anyProven = underLaws.some((f) => byFile.get(f));
      expect(rule.proven, `${rule.id} says proven=${rule.proven}, but ${underLaws.join(", ")} computes ${anyProven}`).toBe(anyProven);
    }
  });
});

describe("LAW: every law file on disk is graded for its own liveness proof, not just a hand-picked subset", () => {
  it("lawFiles() sees every file src/laws actually holds", () => {
    const onDisk = readdirSync(join(ROOT, "src/laws")).filter((f) => f.endsWith(".test.ts"));
    const seen = lawFiles().map((f) => f.file);
    expect(seen.sort()).toEqual(onDisk.sort());
  });

  it("registryLaws.test.ts (this file) grades itself as proven, since this comment names the plant", () => {
    const self = lawFiles().find((f) => f.file === "registryLaws.test.ts");
    expect(self?.proven).toBe(true);
  });

  it("a file with no proof phrasing at all reads as unproven, not a false positive", () => {
    const { proven } = lawFiles().find((f) => f.file === "dateLaws.test.ts")!;
    // dateLaws.test.ts is a known member of the unproven list as of
    // 2026-12-15; if this starts failing, someone added the proof this
    // file was missing, which is progress, not a bug - update the
    // fixture file this points at instead of loosening the pattern.
    expect(proven).toBe(false);
  });
});

describe("LAW: summary() counts match what the two arrays actually hold", () => {
  it("every number is derived, never hand-typed", () => {
    const s = summary();
    expect(s.standingRules).toBe(STANDING_RULES.length);
    expect(s.standingRulesEnforced).toBe(STANDING_RULES.filter((r) => r.enforcedBy !== null).length);
    expect(s.standingRulesUnenforced).toEqual(STANDING_RULES.filter((r) => r.enforcedBy === null).map((r) => r.id));
    expect(s.lawFilesTotal).toBe(lawFiles().length);
    expect(s.lawFilesProven).toBe(lawFiles().filter((f) => f.proven).length);
    // Named plainly rather than asserted away: two rules in the book
    // today have no checker at all.
    expect(s.standingRulesUnenforced).toEqual(["no_secrets_committed", "push_only_on_daves_word"]);
  });
});
