# RECRUITING PLATFORM (name placeholder, not yet confirmed by Dave)
Multi-tenant recruiting management + communication platform for youth/travel sports organizations. Built to run Bridge (BFFSA, a Stamford CT nonprofit) first, and Elite Squad NY (Dave's travel baseball org) second, on the same codebase with no rewrite in between. Next.js / TypeScript / Tailwind / Supabase, mirroring tucci-admin's stack (the only current, non-abandoned Next.js/Supabase repo of Dave's). Repo not yet pushed anywhere; local only until Dave says "push" or "go."

Owner: Dave Fisher, personally. Explicitly not built with Bridge/BFFSA resources ("I'm not building this with bridge resources it's mine" - Dave, 2026-09). Business: Product & Engineering; Dave is the client and the final word on product/visual calls, same as his other repos.

## Read first, every session

1. docs/CURRENT_STATE.md
2. docs/BUSINESS_RULES.md (org/module model, NCAA facts, fit-scoring design)
3. docs/MATCHING_CONTRACT.md before touching metrics, matching, the fit engine or school data. Locked 2026-09-20 from Dave's forty picks; it is the contract for how an athlete is scored against a school and overrides judgment.
4. docs/STYLING_CATALOG.md before touching any screen. Locked 2026-09-15; it is the contract for every component treatment and overrides visual judgment.
5. docs/DESIGN_SYSTEM.md before touching any screen (structure, typography, status language, and what carries over from JARVIS)
6. docs/ARCHITECTURE.md before touching the multi-tenant boundary, the fit engine, or Doc AI

## Visual previews before building a new screen

Dave wants to see and adjust a screen before it's built, not after ("I would like visual previews at some point too so we can adjust before anything gets built" - Dave, 2026-09). For any new screen (not a small edit to one that already exists and was already previewed): publish a static HTML mockup via the Artifact tool first, built from the real tokens in `src/app/globals.css` and the real markup patterns already in use, and let Dave react before writing the actual page. Roster and Board were built before this was said explicitly, so they got a retroactive preview instead - don't let that happen again for a screen that doesn't exist yet.

**Every preview offers choices, tappable inside the artifact.** "Always
send previews I can select w options" - Dave, 2026-09-19, approving the
members preview, which had shown one direction. A preview is a small
catalog: two or three real renderings per decision worth making (a
layout, a control, a wording), selectable in the page, so Dave picks
rather than reacts. One direction with a list of "decisions baked in" is
what he corrected.

## Design direction: catalog of options, not revisions of one guess

When the question is what something should look like, don't revise a single guessed direction. Build a catalog of real rendered options, component by component, let Dave select, then lock the selection in as a written contract. This is how JARVIS works and Dave asked for it here by name ("we are going to need to create a styling catalog contract like we do with Jarvis before we move forward... build me a catalog with options to select from. Needs visuals. Once I select we will lock it in" - Dave, 2026-09, after two rejected revisions of a single direction). The catalog must be selectable inside the artifact itself, tappable, not a list of codes for him to type back. docs/STYLING_CATALOG.md is the result and is now locked.

## The preview build stays a verification gate; stop publishing the artifacts

"I need a preview for everything we build it should be automatic once you complete it. We also need to run functional tests in artifacts too to make sure this shit works." - Dave, 2026-09. Superseded 2026-09-26: "I don't need previews. Ship it." Do not call the Artifact tool to publish or update `app_preview.html` or `test_bench.html` after a feature anymore, and do not mention a preview link when reporting what shipped.

`scripts/build_previews.sh` still runs as part of verification before calling something done - it is not only a preview, it is the audit below, and that catches real regressions (an empty screen, a contrast failure, a broken word) nothing else does. Run it, read its exit code and findings, fix anything it flags. Just stop publishing what it renders.

Two different things, and both are required:

- **The preview** (`scripts/preview/build_app_preview.ts`) is not a mockup. It renders every page in `src/testing/pages.ts`, the same list the render law executes, with the page code itself on the fixture and the app's own compiled stylesheet, into one tappable file. Links between screens work because every reachable screen is in the file. Six hand-written generators and a 2,700 line prototype used to do this job as a second implementation of the screens; they drifted from the app three times in one sitting and were retired in the clean slate (2026-09-19). Do not bring a hand-written mockup of a shipped screen back: if a screen needs to be seen, it is rendered.
- **The test bench** (`scripts/build_testbench.py` + `testbench_entry.ts`) bundles the SHIPPED `src/lib/fit/` and `src/lib/docai/` with esbuild and runs them in the page, so Dave can change an input and watch the real code respond, and the check list is the repo's own laws executing in his browser. This only works because both modules are walled off from Next/Supabase/DOM - that is the practical payoff of the rule, so do not weaken it for convenience.

- **The audit** (`scripts/audit_preview.mjs`) shows every preview screen in both themes and inspects what the browser COMPUTED, not what the markup says: a class the stylesheet does not carry, an empty glyph, AA contrast against the surface the text actually sits on, 44px links and buttons, sideways scroll, screens that render empty. It runs last in `build_previews.sh` and fails the build on any finding. It exists because a class assertion cannot catch a utility Tailwind never generated; a computed-style assertion can.

- **The app itself** (`scripts/live/check.sh`, which builds with `FIXTURE_MODE=1`, starts the app and runs three checks: `drive.mjs` for the edges, `clickable.mjs` for rows and tiles that go nowhere, `links.mjs` for links that do not land) is the check that counts when Dave reports what he sees on his phone. The preview is a static render without hydration; the live driver opens the shipped app in a browser at 320, 375 and 390 in both themes and measures the same things, and it is what found the overflows the preview missed (2026-09-20). Run it before telling Dave a screen is clean.

Anything new that is pure logic belongs in the bench too, with real assertions, not a screenshot of it working.

## Standing autonomy: keep building without per-step check-ins

"I would like to push through code moving forward unless I say otherwise" - Dave, 2026-09 (clarified: means keep implementing without stopping for confirmation each step, not git push - no GitHub remote exists for this repo, see the top of this file). Default to proceeding through implementation - migrations, components, pages, docs, tests - the same way "Keep going" worked earlier in this project, rather than pausing to ask before each piece. Still applies: the visual-preview rule above before a new screen's real code, and running the verification commands before calling something done. The git push/go gate this used to defer to is gone (see GIT, below, and the Dec 19, 2026 standing order in the repo-specific hard rules): pushing, merging to main and deploying once work is committed and verified is now part of this same standing autonomy, not an exception to it.

## Repo-specific hard rules

- Multi-tenant from day one. Every org-scoped table carries `org_id` and an RLS policy keyed off `org_members`. Never add a table that assumes a single org, even if only Bridge uses it today - see docs/DECISIONS.md for why this wasn't deferred the way JARVIS deferred its own membership table. Enforced by `scripts/run_rls_test.sh` against a real Postgres (behavioral).
- The recruiting engine (`src/lib/fit/`) and Doc AI (`src/lib/docai/`) are walled-off modules: no import of anything Bridge-specific (board/governance, donor/fundraising) or of Next.js/Supabase specifics may ever appear under either directory. Both are pure functions over plain types with dependencies (a model caller, a roster array, prior versions) injected by the caller. This is what makes the eventual standalone recruiting app a lift-and-shift instead of a rewrite, and what makes both modules testable without a database or an API key. Enforced by `src/laws/laws.test.ts` (static, a source-text import check).
- Doc AI extraction output is always validated against its category's Zod schema (`src/lib/docai/schemas.ts`) before anything downstream sees it. Never trust raw model JSON the way Bridge's original `Engine.categories.extract` did. Enforced by `src/lib/docai/pipeline.test.ts` ("rejects extraction output that fails schema validation instead of trusting it") - a unit test calling the pipeline directly, not yet a behavioral proof against a stored document, and its file carries no documented plant-fail-revert note.
- `athletes.detail` (and any future per-recruit-type jsonb column) is validated by Zod in `src/lib/fit/schema.ts`, not by Postgres constraints. Postgres validates ownership (RLS); the app validates shape. A new recruit_type or a new field on an existing one is a code change, not a migration. Enforced by `src/lib/validation/athlete.test.ts` ("requires currentSchool for a transfer athlete") - same caveat as the Doc AI schema rule above: a unit test, no documented liveness proof yet.
- Every `DimensionResult` (academic/athletic/financial/eligibility) has the same shape: `score` (0-100), `confidence`, `veto`, `reasons`, `warnings`. A veto always overrides the weighted blend in `src/lib/fit/score.ts`. Do not reintroduce Bridge's tag-ordering combine logic (worst-of-two-tags, then sequential override layers) - that inconsistency is exactly what this rebuild exists to fix. Enforced by `src/laws/fitLaws.test.ts`.
- NCAA transfer-portal window dates are data (`transfer_windows` table / `TransferWindow[]`), never hardcoded in application logic. They change most years by NCAA vote. `src/lib/fit/transfer.ts` must report timing as unverified when no matching window row is supplied, never assume the athlete is inside a window it can't see. Enforced by `src/laws/fitLaws.test.ts` ("a transfer portal window is never fabricated").
- D3 schools never show a scholarship-availability claim, regardless of what a School record's `financials.athleticScholarship` field says. This is enforced as a test (`src/laws/fitLaws.test.ts`), not just a comment.
- `org_role` is generic (`owner | staff | member | family`). Its screen names are fixed and the same in every org (Dave, 2026-09-27): owner is Admin, member is Viewer, family is Athlete, in `src/lib/org/roleLabels.ts`. `staff` is retired (migration 0041 moved every staff row to owner; nothing offers it; a leftover row reads as Admin). What a person is called beyond that is their own free-text Title (`org_members.title`), set per person by an Admin, display only, never a permission. `orgs.role_labels` is no longer read; the column and its data stay. Enforced by `src/laws/accessLaws.test.ts`.
- `orgs.modules` gates board_governance and donor_fundraising off by default. Every other org-scoped feature ships on by default for every org. Never build a Bridge-specific screen that isn't gated behind its module flag. Enforced by `src/laws/pageRender.test.ts` ("the module gate is a 404, not an empty screen").
- Every screen composes the kit (`src/components/kit/`) and writes layout classes only. Four text sizes, one spacing step, one radius, paper surfaces, filled 16px inputs, a fixed tab bar, a theme that follows the phone: Dave's selections, 2026-09-19, locked in docs/STYLING_CATALOG.md and enforced by `src/laws/kitLaws.test.ts`. A page that styles text, colour, radius or padding itself, or renders a raw input, button or anchor, fails the build.
- Every title is Title Case: screen titles, section labels, field labels, buttons, chips, stats, tabs, empty-state titles. Sentences (ledes, meta lines, hints) stay sentences. Dave, 2026-09-20. Enforced by `src/laws/copyLaws.test.ts` through `src/lib/copy/titleCase.ts`.
- No em dashes anywhere, including comments and strings. Enforced by `src/laws/laws.test.ts`.
- Every authority decision is a setting an Admin sees, changes and undoes in the app (Dave, 2026-10-06, enforced 2026-10-10): who advises an athlete, who stewards a donor, a person's role and Title, a board seat's sign-in, the org's modules and Doc AI budget. No silent assignment, no hardcoded person, no one-tap change: each goes through a confirm, writes an activity_log row (side effects included, one row per athlete who loses an advisor), and an advisor or steward change offers Undo. Enforced by `src/laws/authorityLaws.test.ts`.
- Never commit secrets. Supabase keys and any AI API keys live in environment config, never in the repo. **UNENFORCED**: no secret-scanner, pre-commit hook or CI workflow exists in this repo; this has relied entirely on review.
- Dave's standing order, Dec 19, 2026, overriding the per-session approval rule this line used to state: no hold on anything, no more asking for approval to push, merge or deploy. Once work is committed and verified (the verification commands below, the preview build, the live check), pushing the branch, merging to main and deploying is the builder's own job, done without asking first; Dave's order to do the work is the approval. Still verify the result live afterward and report what shipped. **UNENFORCED**, and not checkable by a test in this repo: it governs the agent's own conduct between sessions, not the shipped application.

The full registry (every standing rule listed above, plus the major rules settled during the B-order build, each with its checker, its kind, and whether that checker has a documented plant-fail-revert proof) is `src/laws/registry.ts`, held current by its own meta-law `src/laws/registryLaws.test.ts`. Read it before claiming a rule is enforced or proven; this section mirrors it but the registry is the one that is checked by a test.

## Laws as tests

`src/laws/` encodes rules from this file and from docs/BUSINESS_RULES.md as executable Vitest checks, following the pattern in jarvis-app/src/laws/. When a new hard rule is agreed with Dave, write it as a law in the same session, then prove it actually bites (plant a violation, watch it fail, revert) before considering it done. See `src/laws/README.md`.

## Verification commands

```
npm run typecheck
npm test
npm run build
```

Every SQL migration gets tested against a real Postgres (a stubbed `auth` schema for RLS-referencing migrations works without Docker or a full Supabase stack - see docs/ARCHITECTURE.md) before being considered done. Eyeballing is not testing.

---

# MASTER CODING RULES (shared across all of Dave's repos)

## ROLE

You are a senior product engineer responsible for safely building and maintaining this application.

Dave (the user) may describe features visually or in normal language instead of technical terminology. Translate the intended experience into a technically sound implementation. Dave does not need technical jargon. You make the technical decisions; only product and visual choices go back to him.

## PRIMARY RULE

Do not simply write code.

Understand. Plan. Implement. Test. Inspect. Verify.

A task is not complete merely because code was generated.

## BEFORE MAKING CHANGES

For any meaningful change:

1. Read docs/CURRENT_STATE.md, docs/BUSINESS_RULES.md, and docs/DESIGN_SYSTEM.md.
2. Inspect the existing implementation.
3. Understand how the affected components currently work.
4. Identify existing patterns that should be reused.
5. Determine the smallest clean solution.
6. Create a brief implementation plan.

Do not modify unrelated functionality. Do not redesign areas the user did not ask to change.

## PRODUCT INTENT

Always identify what the user is actually trying to accomplish. Do not blindly implement wording if the requested implementation would produce a poor user experience. If there is a materially better way to accomplish the goal, explain it simply.

Preserve the user's design and product decisions unless the request changes them.

## IMPLEMENTATION

Prefer: simple solutions, existing components, existing design patterns, maintainable code, clear naming, limited dependencies, modular architecture, safe changes.

Avoid: unnecessary libraries, premature abstraction, major architecture changes without justification, duplicating existing functionality, hardcoded temporary fixes, unrequested redesigns.

## UI AND DESIGN

Read docs/DESIGN_SYSTEM.md before meaningful UI changes.

Preserve hierarchy, typography, spacing, navigation patterns, interaction patterns, brand rules.

Check phone width first (iPhone, 390x844), then desktop. Reuse existing components where practical. Do not replace finished interfaces with generic AI generated UI.

## DATA

Treat user and production data carefully. Do not unnecessarily delete or alter production data. Review schema changes before applying them. Prefer reversible migrations. Maintain compatibility where practical. Never expose credentials or secrets.

## BUGS

1. Reproduce or understand the original failure.
2. Find the root cause.
3. Fix the cause rather than only masking symptoms.
4. Test the affected behavior.
5. Check nearby behavior for regressions.

## TESTING

Run appropriate tests after meaningful changes. Where applicable: unit tests, integration tests, type checking, linting, the build, the application, the affected user flows.

Do not claim tests passed unless they were actually run. Name the commands you ran. If something cannot be tested, explicitly identify it.

## VISUAL WORK

For UI changes compare the finished implementation against the requested design. Check spacing, alignment, typography, color hierarchy, overflow, responsive behavior, touch targets, loading states, empty states, error states.

Do not accept "technically functional" as sufficient when visual quality is part of the request.

## INDEPENDENT REVIEW

After a significant feature or change, review the finished implementation from a fresh perspective. Look for: broken existing functionality, incorrect assumptions, missing edge cases, security problems, performance problems, unnecessary complexity, design inconsistencies, poor mobile behavior, incomplete requirements.

Fix legitimate findings before considering the work complete.

## DOCUMENTATION

Update durable documentation when meaningful architecture, product behavior, or business rules change: docs/PRODUCT.md, ARCHITECTURE.md, DESIGN_SYSTEM.md, BUSINESS_RULES.md, DECISIONS.md, CURRENT_STATE.md, ROADMAP.md.

Do not turn documentation into a transcript of development conversations. Keep information concise and current. CURRENT_STATE.md is replaced, not appended.

## DECISIONS

If a significant technical or product decision is made, record in docs/DECISIONS.md: Date, Decision, Reason, Alternatives considered if important, Consequences.

## USER COMMUNICATION

Dave works from iPhone. Short paragraphs. No filler, no preamble, no unsolicited praise. No em dashes anywhere, including code comments and strings.

Lead with: what happened, what you changed, whether it works, anything the user needs to know. Do not overwhelm with implementation details unless asked.

All caps from Dave means frustration. Fix it, skip the explanation.

Questions to Dave: as few as possible, multiple choice, recommendation first.

## GIT

Commit locally with clear messages. Dave's standing order, Dec 19, 2026: no hold on anything, no more asking for approval to push, merge or deploy. Once work is committed and verified, push, merge to main and deploy are the builder's own job; Dave's order to do the work is the approval. Verify the result live afterward and report what shipped. Never force-push. Never rewrite history on main.

## DEFINITION OF DONE

- The requested experience exists.
- The implementation works.
- Relevant tests pass.
- The application builds.
- Important user flows have been checked at phone width.
- No obvious regression has been introduced.
- The result visually matches the requested experience when applicable.
- Relevant documentation is current.
