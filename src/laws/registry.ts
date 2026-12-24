// The one registry: every standing rule in the book names its checker,
// or is marked UNENFORCED in plain sight. Dave's order, 2026-12-15,
// settling four guarantees after his own research into how AI and
// safety-critical systems enforce written rules:
//
//   1. ONE REGISTRY - a rule names its test/gate, or is UNENFORCED.
//   2. THE CHECKER IS SEPARATE - it reads the finished behaviour (the
//      live page, the saved record), never the same code path that
//      produced it.
//   3. EVERY CHECK PROVES IT IS ALIVE - a planted fault must fail it.
//   4. NOTHING SHIPS SILENT - a handoff names what is unenforced or
//      unproven.
//
// STANDING_RULES is a curated subset, the same pattern as
// src/lib/counts/attention.ts's ATTENTION_COUNTS: CLAUDE.md's own
// "Repo-specific hard rules" section plus the major standing rules
// settled during the B-order build (B1 through B11, the Dec 14 sweep).
// It is NOT the whole of docs/DECISIONS.md: older entries from before
// this registry existed are not yet individually catalogued here. That
// is this registry's own named limit (guarantee 4 applied to itself),
// not a silent gap - see the note at the end of this file.
//
// LAW_FILES is full coverage, not a subset: every file on disk under
// src/laws/, scanned for whether its own header documents the
// plant-fail-revert proof this project already asks for in its "Laws
// as tests" section. It is computed from the filesystem, not
// hand-maintained, so a new law file is graded the moment it exists
// rather than when someone remembers to list it.
//
// checkerKind:
//   "behavioral" - drives or reads the live rendered page, a stored
//                  database record, or a deployed system (the RLS
//                  suite against real Postgres; a page render reading
//                  what actually shows; a server action's real write).
//   "static"     - inspects source text directly (an import, a class,
//                  a literal string), independent of running anything.
//   "unit"       - calls the function under test directly with
//                  constructed inputs. The weakest of the three by
//                  guarantee 2's own standard, since the checker and
//                  the code path are the same call; still real proof,
//                  just not the separation guarantee 2 asks for.
//
// Verified this registry's own meta-law bites: see
// src/laws/registryLaws.test.ts's header comment for the plants run
// against it.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export type CheckerKind = "behavioral" | "static" | "unit";

export interface StandingRule {
  id: string;
  rule: string;
  // Where the rule is written down: a CLAUDE.md section, or a dated
  // docs/DECISIONS.md entry.
  source: string;
  // "file.ts - the describe label", or null when nothing checks it.
  enforcedBy: string | null;
  checkerKind: CheckerKind | null;
  // Does that check's own file carry a documented plant-fail-revert
  // proof (anywhere in the file, not necessarily against this exact
  // rule)? false when enforcedBy is null.
  proven: boolean;
  notes?: string;
}

export const STANDING_RULES: StandingRule[] = [
  {
    id: "multi_tenant_rls",
    rule: "Every org-scoped table carries org_id and an RLS policy keyed off org_members. Never a table that assumes a single org.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: "scripts/run_rls_test.sh",
    checkerKind: "behavioral",
    proven: true,
    notes: "Runs scripts/rls_test.sql against a real local Postgres 16, not the fake client; 127 proofs pass and 2 fail by design (the two paths the suite proves are refused).",
  },
  {
    id: "walled_off_modules",
    rule: "src/lib/fit and src/lib/docai import nothing Bridge-specific (board/governance, donor/fundraising) and nothing Next.js- or Supabase-specific.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: 'src/laws/laws.test.ts - "LAW: the fit engine and Doc AI stay walled off"',
    checkerKind: "static",
    proven: true,
  },
  {
    id: "docai_schema_validation",
    rule: "Doc AI extraction output is always validated against its category's Zod schema before anything downstream sees it.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: 'src/lib/docai/pipeline.test.ts - "rejects extraction output that fails schema validation instead of trusting it"',
    checkerKind: "unit",
    proven: false,
    notes: "Calls runExtractionPipeline directly with a stub model caller returning a bad payload; the pipeline function is both what is tested and what does the validating (not the behavioral separation guarantee 2 asks for), and its file carries no documented plant-fail-revert note.",
  },
  {
    id: "athlete_detail_zod",
    rule: "athletes.detail (and any future per-recruit-type jsonb column) is validated by Zod, not by Postgres constraints.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: 'src/lib/validation/athlete.test.ts - "requires currentSchool for a transfer athlete"',
    checkerKind: "unit",
    proven: false,
    notes: "Calls parseAthleteForm directly; same code-path caveat as docai_schema_validation, and no documented plant-fail-revert note in this file.",
  },
  {
    id: "dimension_result_veto",
    rule: "Every DimensionResult has the same shape (score, confidence, veto, reasons, warnings); a veto always overrides the weighted blend.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: 'src/laws/fitLaws.test.ts - "LAW: a veto always overrides the blend, no matter how high the other dimensions score"',
    checkerKind: "unit",
    proven: true,
  },
  {
    id: "transfer_window_data",
    rule: "NCAA transfer-portal window dates are data (transfer_windows table), never hardcoded; timing is reported as unverified when no matching window row is supplied.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: 'src/laws/fitLaws.test.ts - "LAW: a transfer portal window is never fabricated"',
    checkerKind: "unit",
    proven: true,
  },
  {
    id: "d3_no_scholarship_claim",
    rule: "D3 schools never show a scholarship-availability claim, regardless of a School record's financials.athleticScholarship field.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: "src/laws/fitLaws.test.ts",
    checkerKind: "unit",
    proven: true,
  },
  {
    id: "org_role_labels",
    rule: "org_role is generic (owner | staff | member | family); its screen names are fixed (Admin, Viewer, Athlete) in src/lib/org/roleLabels.ts. staff is retired. A person's Title is free text, display only, never a permission.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: "src/laws/accessLaws.test.ts",
    checkerKind: "behavioral",
    proven: true,
  },
  {
    id: "modules_gate",
    rule: "orgs.modules gates board_governance and donor_fundraising off by default; every other org-scoped feature ships on by default. A gated screen 404s, it is never built as a Bridge-specific screen without the flag.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: 'src/laws/pageRender.test.ts - "LAW: the module gate is a 404, not an empty screen"',
    checkerKind: "behavioral",
    proven: true,
  },
  {
    id: "kit_only",
    rule: "Every screen composes the kit (src/components/kit/) and writes layout classes only: four text sizes, one spacing step, one radius, no raw input/button/anchor.",
    source: "CLAUDE.md, Repo-specific hard rules; docs/STYLING_CATALOG.md",
    enforcedBy: "src/laws/kitLaws.test.ts",
    checkerKind: "static",
    proven: true,
  },
  {
    id: "title_case",
    rule: "Every title (screen titles, section labels, field labels, buttons, chips, stats, tabs, empty-state titles) is Title Case; sentences stay sentences.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: "src/laws/copyLaws.test.ts",
    checkerKind: "static",
    proven: true,
  },
  {
    id: "no_em_dashes",
    rule: "No em dashes anywhere, including comments and strings.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: 'src/laws/laws.test.ts - "LAW: no em dashes, anywhere in source"',
    checkerKind: "static",
    proven: true,
  },
  {
    id: "authority_decisions_are_settings",
    rule: "Every authority decision (who advises, who stewards, a role and Title, a board seat's sign-in, modules, Doc AI budget) is a setting an Admin sees, changes and undoes: a confirm, an activity_log row, Undo where it applies.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: "src/laws/authorityLaws.test.ts",
    checkerKind: "behavioral",
    proven: true,
  },
  {
    id: "no_secrets_committed",
    rule: "Never commit secrets; Supabase keys and any AI API keys live in environment config, never in the repo.",
    source: "CLAUDE.md, Repo-specific hard rules",
    enforcedBy: null,
    checkerKind: null,
    proven: false,
    notes: "UNENFORCED. No secret-scanner, pre-commit hook, or CI workflow exists in this repo to catch a committed key; this has relied entirely on review so far.",
  },
  {
    id: "push_only_on_daves_word",
    rule: "Dave's standing order, Dec 19, 2026 (overriding the earlier per-session approval rule this id used to name): push, merge to main and deploy are the builder's own job once work is committed and verified, done without asking first.",
    source: "CLAUDE.md, Repo-specific hard rules and GIT",
    enforcedBy: null,
    checkerKind: null,
    proven: false,
    notes: "UNENFORCED, and not the kind of rule a test in this repo can check: it governs the agent's own conduct between sessions, not the shipped application's behavior. No code-level checker could meaningfully enforce it.",
  },
  {
    id: "b1_fit_bands",
    rule: "Fit scores sort into fixed bands (Conflict/Reach/Fit/Safety) at fixed cutoffs (docs/MATCHING_CONTRACT.md); Strong Match reads Target-or-better by score, never by a stored tag alone.",
    source: "docs/DECISIONS.md, B1 (2026-09-20 matching contract)",
    enforcedBy: "src/laws/b1MatchingLaws.test.ts",
    checkerKind: "unit",
    proven: true,
  },
  {
    id: "b3_document_lifecycle",
    rule: "Every document has one of a fixed set of lifecycle/outcome states (uploaded, processing, needs_review, ready, archived, and Nothing to Use for a read that found nothing); a read-empty document is never counted or listed as Needs Review.",
    source: "docs/DECISIONS.md, B3 and 2026-12-05 (Nothing to Use)",
    enforcedBy: "src/laws/b3DocumentLaws.test.ts",
    checkerKind: "behavioral",
    proven: true,
  },
  {
    id: "b4_one_budget_source",
    rule: "A fiscal year's budget has one figure; fundraising_year_budget wins over the legacy per-category fundraising_budget sum when both exist, on every screen that shows a budget.",
    source: "docs/DECISIONS.md, B4; 2026-12-15 (Dec 14 sweep fix)",
    enforcedBy: "src/laws/b4MoneyLaws.test.ts; src/laws/dec14SweepLaws.test.ts",
    checkerKind: "behavioral",
    proven: true,
  },
  {
    id: "b8_no_auto_reject",
    rule: "A Doc AI reading is never auto-rejected by arithmetic; every outcome short of a clean read waits for a person to look.",
    source: "docs/DECISIONS.md, B8",
    enforcedBy: "src/laws/b8VerdictLaws.test.ts",
    checkerKind: "unit",
    proven: true,
  },
  {
    id: "b9_every_call_recorded",
    rule: "Every Doc AI model call is recorded in docai_usage, success or failure, so spending and failures are never undercounted.",
    source: "docs/DECISIONS.md, B9",
    enforcedBy: "src/laws/b9SpendingLaws.test.ts",
    checkerKind: "behavioral",
    proven: true,
  },
  {
    id: "b10_one_counts_module",
    rule: "Every needs-attention count a screen shows has exactly one source function; two screens showing the same figure read it through the same call, never two filters that can drift.",
    source: "docs/DECISIONS.md, B10",
    enforcedBy: "src/laws/b10CountLaws.test.ts",
    checkerKind: "static",
    proven: true,
  },
  {
    id: "b11_school_name_matching",
    rule: "A school-list import resolves a name through one matcher (exact, then an official short-name map, then a core-key match); two schools behind one name are refused, never guessed.",
    source: "docs/DECISIONS.md, B11; 2026-12-05",
    enforcedBy: "src/laws/b11ImportLaws.test.ts",
    checkerKind: "unit",
    proven: true,
  },
  {
    id: "dec14_no_raw_json_to_user",
    rule: "A failed Doc AI call never shows a person the raw SDK error (status code plus JSON body); the detail reaches the server log only.",
    source: "docs/DECISIONS.md, 2026-12-15 (Dec 14 sweep)",
    enforcedBy: "src/laws/dec14SweepLaws.test.ts",
    checkerKind: "unit",
    proven: true,
  },
  {
    id: "sweep_one_status_one_level",
    rule: "An athlete's status and level (High School, High School Graduate, College, College Graduate, Drafted, or a kind of transfer) come from src/lib/placement.ts and src/lib/standing.ts on every screen, export and action; the recruit type is never printed as where someone is now.",
    source: "docs/DECISIONS.md, 2026-12-22",
    enforcedBy: "src/laws/standingLaws.test.ts",
    checkerKind: "behavioral",
    proven: true,
    notes: "The same rule in SQL, for the member screens, is proven against a real Postgres in scripts/run_rls_test.sh (0084).",
  },
  {
    id: "sweep_whole_reads",
    rule: "A read that can pass 1,000 rows is paged through readAll(); a total is never the first page's.",
    source: "docs/DECISIONS.md, 2026-12-22",
    enforcedBy: "src/laws/readAllLaws.test.ts",
    checkerKind: "behavioral",
    proven: true,
  },
  {
    id: "sweep_money_ties",
    rule: "Board committed, given and percent come from one calculation on every screen, each gift counted once, and a percent never reads 100 with money still to come.",
    source: "docs/DECISIONS.md, B4 and 2026-12-22",
    enforcedBy: "src/laws/moneyTiesLaws.test.ts",
    checkerKind: "behavioral",
    proven: true,
  },
  {
    id: "sweep_matching_reads_the_contract",
    rule: "A junior college is never read as NCAA, a pair with nothing to score on is never counted as scored, a failed read never clears scores, and a change to a school or a profile rescores.",
    source: "docs/MATCHING_CONTRACT.md; docs/DECISIONS.md, 2026-12-22",
    enforcedBy: "src/laws/sweepMatchingLaws.test.ts",
    checkerKind: "behavioral",
    proven: true,
  },
  {
    id: "gpa_alone_is_a_match",
    rule: "A school counts as a match on GPA alone: academic as the only scored part, at Reach or better, is listed and counted everywhere, still marked partial.",
    source: "docs/MATCHING_CONTRACT.md, amendment 2026-12-23 (Dave's ruling)",
    enforcedBy: "src/laws/sweepMatchingLaws.test.ts",
    checkerKind: "behavioral",
    proven: true,
  },
  {
    id: "two_way_outfield_transfer",
    rule: "A two-way player is scored as a pitcher and in the field and keeps the better one; an outfielder is held to the outfield arm number; the school a transfer is leaving is never one of their matches.",
    source: "docs/MATCHING_CONTRACT.md, amendment 2026-12-23",
    enforcedBy: "src/laws/threeRulingsLaws.test.ts",
    checkerKind: "behavioral",
    proven: true,
  },
  {
    id: "sweep_one_person_one_name",
    rule: "A board seat linked to a sign-in or a donor shows that record's name everywhere, and someone whose access was removed reads as Someone Who Left.",
    source: "docs/DECISIONS.md, 2026-12-22",
    enforcedBy: "src/laws/sweepRolesLaws.test.ts",
    checkerKind: "behavioral",
    proven: true,
  },
];

export interface LawFileEntry {
  file: string;
  proven: boolean;
}

const LAWS_DIR = join(process.cwd(), "src/laws");

// The same phrasing this project's own law files already use for their
// plant-fail-revert note (see copyLaws.test.ts, laws.test.ts,
// b10CountLaws.test.ts for examples); matched loosely on purpose; a
// false negative here just means a file's own wording did not happen
// to match, which is a reason to reword that file's comment, not a
// reason to loosen this pattern until it stops meaning anything.
const PROOF_PATTERN = /verified (this|these) laws? bites?|watched it fail|planted[\s\S]{0,60}(watched|fail)|proven to bite/i;

export function lawFiles(): LawFileEntry[] {
  return readdirSync(LAWS_DIR)
    .filter((f) => f.endsWith(".test.ts"))
    .sort()
    .map((file) => ({
      file,
      proven: PROOF_PATTERN.test(readFileSync(join(LAWS_DIR, file), "utf8")),
    }));
}

export interface RegistrySummary {
  standingRules: number;
  standingRulesEnforced: number;
  standingRulesProven: number;
  standingRulesUnenforced: string[];
  standingRulesEnforcedButUnproven: string[];
  lawFilesTotal: number;
  lawFilesProven: number;
  lawFilesUnproven: string[];
}

export function summary(): RegistrySummary {
  const files = lawFiles();
  return {
    standingRules: STANDING_RULES.length,
    standingRulesEnforced: STANDING_RULES.filter((r) => r.enforcedBy !== null).length,
    standingRulesProven: STANDING_RULES.filter((r) => r.proven).length,
    standingRulesUnenforced: STANDING_RULES.filter((r) => r.enforcedBy === null).map((r) => r.id),
    standingRulesEnforcedButUnproven: STANDING_RULES.filter((r) => r.enforcedBy !== null && !r.proven).map((r) => r.id),
    lawFilesTotal: files.length,
    lawFilesProven: files.filter((f) => f.proven).length,
    lawFilesUnproven: files.filter((f) => !f.proven).map((f) => f.file),
  };
}

// Scope limit, named rather than left silent (guarantee 4 applied to
// this registry itself): STANDING_RULES covers CLAUDE.md's own
// "Repo-specific hard rules" section and the B1-B11 / Dec 14 rules this
// build has full context on. docs/DECISIONS.md holds many more dated
// entries from before 2026-09-20 (the project's early migrations,
// earlier Stage 1-5 decisions) that are not yet individually catalogued
// here. Nothing there is known to be unenforced; it has simply not
// been audited into this registry yet. Extending coverage to those
// entries is unstarted work, not a hidden gap in what this registry
// claims.
