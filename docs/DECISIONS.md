# Decisions

## 2026-09 - Build generic from day one, not Bridge-first with a later extraction

**Decision:** The core product (recruiting, athletes, communication,
Doc AI) is built org-agnostic from the first commit. Board/governance
and donor/fundraising are the only Bridge-specific pieces, built as
toggleable modules, off by default.

**Reason:** Dave's own framing: "just imagine what a team... what
someone like me would need to run just like elite squad if it wasn't
bridge... I think pretty much the entire DNA of the app can be utilized
in that way." He wants the jump from Bridge to a second organization
(Elite Squad, then others) to be immediate once Bridge is right, not a
future rewrite project.

**Alternatives considered:** Build Bridge-specific first, extract a
generic core later (my initial instinct, framed as "avoid premature
abstraction"). Rejected because Dave explicitly weighed this trade-off
and chose generic-from-day-one, and because he is funding this
personally, separate from Bridge/BFFSA resources, which removes the
usual pressure to ship the one paying customer's exact shape first.

**Consequences:** Every schema table and every module needs an org
boundary considered up front, even when only one org uses a feature
today. Slightly more design work per feature; no rewrite when Elite
Squad onboards.

## 2026-09 - Multi-tenancy via a real membership table now, not deferred

**Decision:** `org_members` (a real many-to-many table with RLS) ships
in the first migration, not a single `owner_id` column deferred to a
membership table "later," which is the pattern JARVIS's own
architecture doc describes for itself.

**Reason:** JARVIS could defer that step because it started genuinely
single-user. This platform has two real organizations (Bridge, Elite
Squad) from day one, so the "later" that JARVIS's pattern defers to is
already now.

**Alternatives considered:** Copy JARVIS's exact deferred pattern for
consistency across Dave's codebases. Rejected: consistency with a
pattern designed for a different starting condition isn't worth
building a migration that would need to be redone almost immediately.

## 2026-09 - Framework/backend stack: mirror tucci-admin, not JARVIS or Bridge

**Decision:** Next.js 16 / React 19 / TypeScript / Tailwind / Supabase,
matching tucci-admin's dependency versions.

**Reason:** Dave chose this explicitly (AskUserQuestion: "Framework +
backend, like Tucci (recommended)"). tucci-admin is Dave's only current,
correctly-documented Next.js/Supabase repo; tucci-platform (an earlier
scaffold, last commit April 2026) is superseded by it.

**Alternatives considered:** JARVIS's stack (not directly transferable -
different app shape, offline-first, `item`-table entity model). Bridge's
own stack (single-file PWA, no build step - explicitly what Dave wants
to move away from).

## 2026-09 - Fit-scoring: a `veto` field replaces Bridge's tag-ordering combiner

See docs/ARCHITECTURE.md for the full design. Summary: every dimension
returns `{score, confidence, veto, reasons, warnings}`; a veto always
overrides a documented weighted blend, instead of Bridge's worst-of-two-
tags-then-five-sequential-override-layers approach.

**Reason:** This was the single feature Dave named as most frustrating
about Bridge: "it could provide so much value, and it just wouldn't
work cleanly."

**Consequences:** Every dimension file (`academic.ts`, `athletic.ts`,
`financial.ts`, `transfer.ts`) must decide, explicitly, whether a given
failure is a hard veto or a soft score penalty - there's no third option
to fall back on, which is intentional.

## 2026-09 - NCAA scholarship rules: corrected after user pushback

**Decision:** D3's scholarship ban is encoded as universal and
unrelated to the House v. NCAA settlement; the settlement's roster-
limit mechanic applies to D1 only; D2 is unaffected by either.

**Reason:** An earlier draft of this same session stated the House
settlement "eliminated sport-specific scholarship caps entirely,"
without scoping it to D1. Dave caught it: "Did you check the
scholarship thing for all divisions? I don't believe d3 can offer
scholarships." Re-verified via web search and corrected. See
docs/BUSINESS_RULES.md for the corrected rules and where each is
enforced.

**Consequences:** This is exactly the kind of fact that's cheap to get
wrong and expensive to get wrong silently in a recruiting tool families
rely on, which is why it's enforced as a law
(`src/laws/fitLaws.test.ts`) rather than left as a comment that could
drift.

## 2026-09 - Fixed a real RLS infinite-recursion bug found by testing as a non-superuser role

**Decision:** Added `_member_org_ids()`, a `SECURITY DEFINER` helper
function, and rewrote every org-scoped RLS policy (`athletes_by_org`,
`recruiting_targets_by_org`, `benchmark_sets_by_org`, `org_members_self`)
to call it instead of querying `org_members` directly.

**Reason:** `org_members`'s own policy has to query `org_members` to
decide who can see what. Any other policy that also queries
`org_members` directly, while `org_members` itself has an active RLS
policy, recurses: evaluating the outer policy evaluates `org_members`'s
policy, which queries `org_members` again, forever. Postgres reports
this as "infinite recursion detected in policy for relation
org_members." This was invisible in the original migration test
(`/tmp/smoke_test.sql`, superuser-only) because RLS is bypassed
unconditionally for superusers and table owners - the bug could not
have been caught that way no matter how many rows were inserted.
Building `scripts/run_rls_test.sh` (a genuine non-superuser role,
`NOBYPASSRLS`) surfaced it on the very first query.

**Alternatives considered:** Restructure the policies to avoid a
self-referencing subquery some other way (e.g., denormalizing org
membership onto a JWT claim, which is what Supabase's own docs suggest
for larger-scale deployments). Not pursued yet because a JWT-claims
approach ties this schema to actual Supabase auth-hook configuration,
which doesn't exist yet; the SECURITY DEFINER helper is the standard,
portable fix and doesn't foreclose moving to JWT claims later if
`org_members` lookups ever become a real performance bottleneck.

**Consequences:** Any future RLS policy that needs "which orgs does the
current user belong to" must call `_member_org_ids()`, never write
`select org_id from org_members where user_id = auth.uid()` inline
again - that's exactly the pattern that recursed. This should probably
become a law once `src/laws/` can usefully static-scan SQL.

## 2026-09 - Fixed a second real RLS bug: `orgs` had zero policies

**Decision:** Added `orgs_by_membership` (`select` only, via
`_member_org_ids()`) to `migrations/0001_core_schema.sql`.

**Reason:** `orgs` had `alter table orgs enable row level security`
with no `create policy` for it at all. In Postgres, RLS enabled plus
zero policies denies every row to every non-owner role for every
command - not "no extra restriction," but "nothing visible." A signed-
in member couldn't read their own org's name, `role_labels`,
`modules`, or `branding`. This was caught while building the
org-resolution page (a user's post-login redirect needs to read their
own org row to know where to send them), not by a dedicated test
written in advance - a reminder that `scripts/rls_test.sql` should grow
a case for every table as pages start actually reading it, not just the
tables that happened to get exercised first.

**Consequences:** Added the missing policy plus a regression assertion
to `scripts/rls_test.sql` (11/11 now pass). The general lesson: `alter
table ... enable row level security` with no policy is a silent
"nobody can read this" trap, not a safe default - worth treating every
new org-scoped table's policy as part of the same change that enables
RLS on it, never a follow-up.

## 2026-09 - Doc AI: port the categories/provenance/versioning design, fix a real double-penalty bug in the legibility downgrade

**Decision:** Rebuilt Bridge's Engine/EngineBridge document-extraction
pipeline (`src/lib/docai/`) as a faithful port of its categories
registry, confidence scoring, and versioning/reconciliation logic - this
part of Bridge was already coherent, config-driven design, unlike the
fit engine - with two changes: extraction output is now validated
against a Zod schema per category before anything downstream sees it
(Bridge trusted raw `JSON.parse` completely), and the pipeline is a
pure function returning a result instead of writing straight into a
global object, so persistence stays the caller's job where `org_id` and
RLS actually live.

**Reason:** Dave named Doc AI, alongside the recruiting engine, as one
of the two hardest-but-most-valuable pieces to get right.

**A bug found while porting, not before:** Bridge's EX-10 low-legibility
handling (bffsa-site/index.html ~2658-2664) caps the model's reported
confidence at 0.55 when a scan's legibility is below 0.6, then passes
that capped value into `effectiveConfidence()`, which multiplies by the
*same* legibility score again. Worked through the algebra:
`0.55 (cap) x <0.6 (legibility) x <=1.0 (role weight)` is always below
`CONFIDENCE_REVIEW_MIN` (0.40). So despite Bridge's own comment saying
this "routes to review queue," every low-legibility case actually fell
straight to reject - the review band was mathematically unreachable
whenever this branch fired. Fixed by making legibility suppress
confidence in exactly one place (`effectiveConfidence`'s multiplier);
the low-legibility branch now only adds a warning. Verified with a
regression test (`provenance.test.ts`, "a moderately low legibility
score can still land in the review band, not just reject") that fails
against the old double-penalty logic and passes against the fix.

**Alternatives considered:** Leave the bug in place for fidelity to
Bridge's shipped behavior. Rejected - matching a real bug isn't
faithfulness, and a rule this consequential (does a family's transcript
get auto-applied, sent to a human, or bounced back for a retake)
deserves to actually do what its own comment says it does.

**Consequences:** Any future change to confidence math must remember
legibility is applied once, in `effectiveConfidence`, not layered again
elsewhere - this should become a law once `src/laws/` has a reason to
static-check numeric logic like this instead of only strings/policies.

## 2026-09 - Add an eligibility dimension for the NCAA transfer portal

**Decision:** Support `transfer_4to4`, `transfer_juco`, and
`transfer_grad` recruit types alongside `hs`, with a fourth fit
dimension (`src/lib/fit/transfer.ts`) that Bridge never had.

**Reason:** Dave's explicit request: "this has to be set up for
transfer students as well. So research the transfer portal."

**Consequences:** Portal window dates must be modeled as data
(`transfer_windows` table), never hardcoded, since the NCAA changes
them most years by vote - this constraint shaped the whole dimension's
design (see docs/ARCHITECTURE.md and docs/BUSINESS_RULES.md).

## 2026-09 - Recruiting board: found and fixed a real schema gap, established the jsonb key-casing convention

**Decision:** Added `migrations/0002_athlete_intl_eligibility_fields.sql`
(five real columns on `athletes`: `is_international`, `toefl_score`,
`ielts_score`, `f1_visa_status`, `ncaa_eligibility_status`). Also
established that `schools.academics`/`financials`/`athletics`/
`conflicts` jsonb store camelCase keys matching `School` in
`src/lib/fit/types.ts` directly, validated by new Zod schemas in
`src/lib/fit/schema.ts` (`parseSchoolAcademics` etc., each `.catch()`-
guarded so one malformed field degrades to "not on file" instead of
throwing).

**Reason:** Building the recruiting board screen required a data
adapter (`src/lib/data/fitAdapters.ts`) converting raw Supabase rows
into the fit engine's plain types. `src/lib/fit/types.ts`'s `Athlete`
interface has declared `isInternational`, `toeflScore`, `ieltsScore`,
`f1VisaStatus`, and `ncaaEligibilityStatus` since the fit engine was
built, and `score.ts` already reads them (the international-athlete
TOEFL warning, the NCAA Eligibility Center warning) - but
`0001_core_schema.sql` never actually created columns for them. The
adapter had nowhere to read these from. Separately, `0001`'s own
inline comments showed snake_case example field names for the schools
jsonb columns (`gpa_min`, `avg_athletic_aid`, etc.) that never matched
`School`'s camelCase fields - nothing had been written to those
columns yet, so this was caught before it caused a real mismatch, not
after.

**Reason for real columns over jsonb:** These five fields are true for
every `recruit_type`, unlike the HS-vs-transfer fields that correctly
live in the type-varying `detail` jsonb. That's the same reasoning
`gpa`/`gpa_verified` already followed as real columns rather than
living in `detail`.

**Alternatives considered:** Silently drop these fields from `Athlete`
since nothing had wired them up yet. Rejected - `score.ts`'s
international-athlete and NCAA-eligibility warnings already depend on
them; removing the fields would mean quietly disabling functionality
the fit engine was built to have, not simplifying it.

**Consequences:** Reran `scripts/run_rls_test.sh` against both
migrations applied in sequence; all 11 assertions still pass. Any new
schools jsonb field must be added to both the relevant Zod schema in
`src/lib/fit/schema.ts` and `School`/`AthleteDetail` in
`src/lib/fit/types.ts` together, same discipline as `athletes.detail`
already required.

## 2026-09 - Visual previews before building a new screen

**Decision:** Publish a static HTML mockup via the Artifact tool for
any new screen before writing the real page, so Dave can react and
adjust before code exists. Roster and Board were built first and
previewed after, as a one-time retroactive catch-up (see the
`screen-preview.html` artifact); every screen after this point gets the
preview first.

**Reason:** Dave's explicit request: "I would like visual previews at
some point too so we can adjust before anything gets built." There is
also no deployed instance and no real Supabase project yet, so without
a preview Dave has no way to actually see a screen short of it already
being finished code.

**Consequences:** The mockup uses the real tokens from
`src/app/globals.css` and the real markup patterns from already-built
pages (phone-frame width, the same header/nav/row structure), not a
generic redesign, so what Dave reacts to is what will actually ship.
Adds one step to the build sequence for a new screen: mockup, feedback,
then real code - not a reason to skip building fast, just to sequence
it so feedback lands before the work, not after.

## 2026-09 - Accent red changed to Apple's system red

**Decision:** `--accent` in `src/app/globals.css` is now Apple's
`systemRed` - `#ff3b30` in light mode, `#ff453a` in dark mode - replacing
the original Bridge brand red `#c8180c`.

**Reason:** Dave created his own redesign mockup in ChatGPT and asked
to match its styling. Its red sampled from actual screenshot pixels as
`#fa123e`, noticeably pinker/brighter than the original Bridge red. Sent
Dave a side-by-side comparison artifact of the two; his answer was "I
like more of the bridge red but it's your call. Actually whatever Apple
uses. Let's just do that." Apple differentiates light/dark for
`systemRed`, so both values are applied the same way the existing
`[data-theme="dark"]` block already overrides other tokens, rather than
picking one flat value for both themes.

**Alternatives considered:** The redesign's own `#fa123e`. Not used -
superseded by Dave's explicit final call for Apple's red.

**Consequences:** Original Bridge brand red is no longer this app's
default accent (docs/DESIGN_SYSTEM.md updated). No law or test
hardcoded the old hex, so nothing else needed to change; `npm run
typecheck` still clean. bffsa-site's own red is unaffected - this only
changes the recruiting platform's shared default token, not
`orgs.branding` for any individual org.

## 2026-09 - Today dashboard rebuilt around org/recruiting management, not tasks/events

**Decision:** The home screen (`src/app/org/[slug]/page.tsx`, previously
just a redirect to roster) shows a pipeline snapshot, a "needs
follow-up" list, and "upcoming" visits/transfer-window dates - no
add-a-task or add-an-event widgets, even though Dave's ChatGPT redesign
had both on its home screen.

**Reason:** Dave's explicit correction after seeing the redesign's
home screen: "I don't know if add tasks and events should be there.
That's more for Jarvis purposes because it's a life management tool.
This is an organizational management and recruiting tool. So let's
make sure that's the central focus." The redesign's formatting and
component language carried over; its specific choice of home-screen
content did not.

**Alternatives considered:** Keep the redesign's task/event widgets and
just relabel them as recruiting-specific. Rejected - Dave's point was
about the pattern itself (JARVIS-shaped life management), not the
labels, and there's no task or event data model in this schema anyway.

**Consequences:** Every number on the Today screen is a real query
(athlete count, target-status counts, `updated_at`-sorted follow-ups,
`visit_date`/`transfer_windows`-sourced upcoming dates) - none are
placeholder stats, which meant adding `recruiting_targets.updated_at`
and `.visit_date` (migration `0003`) since neither existed. The
`donor_fundraising`-gated section renders as an honest "coming soon"
placeholder rather than inventing a dollar figure, since no fundraising
table exists yet.

## 2026-09 - Bottom tab bar replaces top nav; no standalone Tasks/Calendar tabs

**Decision:** `src/app/org/[slug]/layout.tsx`'s nav is now a bottom tab
bar - Today / Athletes / Board / More - replacing the old top-of-page
text links (Roster / Board). Tasks and Calendar, both present in Dave's
redesign's 5-tab nav, are not tabs here.

**Reason:** Matches the redesign's actual navigation pattern (bottom
tabs, not a top link row) while following the same "recruiting tool,
not life management" correction above - Tasks and Calendar aren't
built features in this schema at all, so tabs for them would either be
dead ends or invite building JARVIS-shaped scope creep into a different
product. Confirmed with Dave via multiple choice before building
(recommended option chosen: drop both).

**Alternatives considered:** A Calendar tab kept for visits/transfer
windows, since that data is real. Not chosen this round - Dave picked
the simpler 4-tab nav; revisit if a real calendar view is wanted later.

**Consequences:** Sign out moved off the top bar (no room / no reason
to keep it always visible) onto a new `more/page.tsx`, which is
otherwise a placeholder. `BottomTabBar.tsx` is a client component
(`usePathname` for the active-tab state) - the only client component
this app has needed so far.

## 2026-09 - Journey stepper logic built and tested; not yet wired to a screen

**Decision:** `src/lib/journey.ts` (pure, tested) and
`src/components/JourneyStepper.tsx` (presentational) implement the
4-stage Profile/In Contact/Visits/Committed indicator from Dave's
redesign, deriving the athlete's furthest stage live from their
`recruiting_targets.status` values. Nothing renders it yet - there's no
athlete detail route for it to live on.

**Reason:** Dave's answer when asked how the stepper should work:
"Derive it automatically" - confirmed, not a new stored field. Building
the derivation logic and proving it with tests was in scope for this
pass; building the screen it belongs on was not, since that screen
also implies Contacts and a real Visits log (per the full-preview
mock's Colleges/Contacts/Visits tabs), and neither has a table yet.

**Alternatives considered:** Build a minimal athlete detail route just
to host the stepper, without the Contacts/Visits tabs. Deferred - would
ship a screen that looks more complete than it is; better to scope the
whole athlete-profile screen with Dave at once. See docs/ROADMAP.md.

**Consequences:** `deriveJourneyStage` treats "Not Interested" targets
as non-progress (excluded from the "furthest stage" calculation
entirely, so an athlete isn't credited with contact they explicitly
lost), and "Offer" is tier-equivalent to "Visit" since the stepper only
has 4 labeled stages, not 6. 7 unit tests cover both.

## 2026-09 - Inter self-hosted instead of next/font/google

**Decision:** The heavy-weight Inter typeface Dave chose for headlines
is loaded via `next/font/local` from a woff2 vendored into
`src/app/fonts/InterVariable.woff2` (sourced from the
`@fontsource-variable/inter` npm package), not `next/font/google`.

**Reason:** `next/font/google` fetches from `fonts.googleapis.com` at
build time; this sandbox's network policy blocks that domain outright
(`npm run build` failed with a fetch error until this changed). Rather
than leave a build that only works on an unrestricted network, self-
hosting removes the external dependency entirely - it also means no
runtime CDN dependency or extra DNS/TLS round-trip in production,
which is a real improvement independent of this sandbox's restrictions.

**Alternatives considered:** Leave `next/font/google` in place since it
would work fine on Vercel's actual network. Rejected - `npm run build`
is one of the commands CLAUDE.md requires actually running and passing
before calling something done; shipping code whose build only works
under different network conditions than the ones actually available to
verify it isn't verifying it.

**Consequences:** One vendored binary file in the repo (47KB). The
variable font covers weight 100-900 in a single file, so Tailwind's
`font-extrabold`/`font-black` utilities render real heavy weights
rather than faux-bolding a single static weight.

## 2026-09 - Target add/edit does not let staff create schools

**Decision:** The new "Add target" form (`board/new`) only lets staff
pick from schools that already exist in the `schools` table. It does
not offer a "create a new school" option, even though that's the
obvious dead end when the list is empty.

**Reason:** `migrations/0001_core_schema.sql` already has an explicit,
reasoned policy here: "Schools and transfer_windows are shared reference
data: readable by any signed-in member of any org, writable only via
the service role." Only a `schools_read` SELECT policy exists - no
INSERT/UPDATE policy - so any org's staff writing to shared reference
data that every other org also reads was a deliberate non-goal, not an
oversight like the missing athlete columns or the missing
`recruiting_targets` timestamp columns were. Building a workaround
around an existing, reasoned architectural boundary is a product
decision, not a technical one - not mine to make unilaterally.

**Alternatives considered:** Add an INSERT policy scoped to
`STAFF_ROLES` so any org's coordinator/owner could add a school.
Rejected for now - shared reference data one org's staff can freely
edit risks another org's data quality (a Bridge coordinator fat-
fingering a GPA minimum Elite Squad also reads), and there's no dedup
story (no unique constraint on school name) to prevent duplicate rows
either. Worth revisiting deliberately, not as a side effect of building
target-add.

**Consequences:** An org with zero schools seeded sees an honest empty
state on `board/new` ("schools aren't editable from this screen... ask
Dave how school data should get in") instead of a form that looks
complete but has nothing to select. Getting real schools into the
system is now its own ROADMAP.md item, likely tied to Doc AI ingest
once that's ported, or a separate deliberate decision to open a
service-role-gated admin path.

## 2026-09 - Communication log wires real RecruitingSignals into the board

**Decision:** New `target_communications` table (migration `0004`):
call/text/email/visit/other, per target, logged from the target-edit
page. The board's `scoreFit()` call now passes real
`RecruitingSignals` built from this log
(`communicationsToSignals()`), instead of no signals at all.

**Reason:** `src/lib/fit/types.ts`'s `RecruitingSignals` and
`score.ts`'s handling of `commCount`/`visitCount` have existed since the
fit engine was first ported, but the board page never actually
constructed a `signals` object - every fit score on the board has been
computed as if no communication or visit had ever happened, silently.
`score.ts`'s own comment splits the two ("a visit is worth more than a
call"), so `kind = 'visit'` counts toward `visitCount` and everything
else toward `commCount`.

**Alternatives considered:** Derive `visitCount` from
`recruiting_targets.visit_date` (added in `0003`) instead of a separate
log. Rejected - `visit_date` is a single *scheduled* date for Today's
"Upcoming" section, not a count of visits that actually happened; conflating
the two would either undercount repeat visits or misrepresent a
scheduled-but-not-yet-happened visit as a completed one.

**Consequences:** Logging a communication also bumps the parent
target's `updated_at` - the same column added in `0003` for follow-up
staleness, now with a second real way to move besides the full edit
form. `offer` (the third `RecruitingSignals` field) is still not wired
to anything real; `recruiting_targets.status = 'Offer'` is a coarser
thing and wasn't substituted for it. 15/15 RLS assertions pass with the
new table, including its own cross-org isolation and insert-rejection
checks (`scripts/rls_test.sql`).

## 2026-09 - Real `offer` signal, independent of pipeline status

**Decision:** Two new columns on `recruiting_targets` (migration
`0005`): `offer_type` (enum: scholarship, written, verbal,
preferred_walk_on, admission_only, walk_on) and
`offer_scholarship_percent` (0-100, only meaningful when
`offer_type = 'scholarship'`). Set from the target add/edit form
(conditionally showing the percent field only for a scholarship offer,
same pattern as `AthleteForm`'s international-athlete toggle), and fed
into `RecruitingSignals.offer` on the board via
`fitAdapters.ts`'s `targetOfferToSignal()`.

**Reason:** This was the last of `RecruitingSignals`'s three fields
with nothing real behind it - `commCount`/`visitCount` were fixed by
the communication log above. `score.ts` treats a scholarship or
written offer very differently from a verbal or walk-on one, but
nothing captured which kind of offer existed, only the coarser
`recruiting_targets.status = 'Offer'` pipeline stage. Status and offer
are genuinely different things: a target can sit at status `Offer`
while a written offer is pending signature, and a committed athlete
(`status = 'Committed'`) still has an `offer_type` on file describing
what they committed to.

**Alternatives considered:** Deriving a synthetic offer signal from
`status = 'Offer'` alone (e.g. treating any target at that status as a
generic offer). Rejected - it would have thrown away exactly the
distinction `score.ts` needs (scholarship vs. verbal vs. walk-on) and
produced a plausible-looking but fake signal, the same mistake the
board's missing-signals gap was.

**Consequences:** `offerScholarshipPercent` is validated (via a Zod
`.refine()` in `src/lib/validation/target.ts`) to only apply when
`offerType === "scholarship"`, and the DB has its own `check`
constraint (0-100) as a second line of defense. 15/15 RLS assertions
still pass; no new assertions were needed since these are plain
columns on an already-tested table, not a new org-scoped relationship.

## 2026-09 - Athlete profile screen: real Contacts and Visits tables, visitCount re-sourced

**Decision:** Two new tables (migration `0006`): `contacts`
(athlete-scoped: name, role enum, optional linked `school_id`, email,
phone, notes) and `target_visits` (target-scoped: visit type enum,
date, impression, next step, notes). New screen at
`src/app/org/[slug]/roster/[id]` shows both plus the athlete's
recruiting targets and `JourneyStepper` (built earlier, unused until
now). `RecruitingSignals.visitCount` is now sourced from
`target_visits` (`fitAdapters.ts`'s `visitsToVisitCount`) instead of
counting `target_communications kind='visit'` rows;
`communicationsToSignals` now folds every communication-log row,
'visit' kind included, into `commCount`.

**Reason:** Dave approved the full build (Contacts + Visits tabs) from
the ChatGPT full-preview mock. That mock's Contacts tab is a real
person directory (name, role, email, phone) shared across an athlete's
targets, not the single free-text `recruiting_targets.coach_name`
field. Its Visits tab is a richer per-visit record (official/unofficial/
junior day/camp, impression, next step) than a bare `kind='visit'` log
entry ever captured. Re-sourcing `visitCount` from the new table
avoids two different definitions of "a visit happened" feeding the fit
score depending on which surface logged it.

**Alternatives considered:** Keep `visitCount` derived from
`target_communications kind='visit'` and add the richer fields there
instead of a new table. Rejected - `target_communications` is a flat
log (kind/date/notes) shared across five very different kinds of
contact; bolting visit-specific columns (impression, next step) onto
every row regardless of kind would leave them null for four out of
five kinds and blur the table's purpose. A dedicated table matches how
`target_visits` and `target_communications` are actually used
downstream (`fitAdapters.ts`, the two different forms on the target
edit page).

**Consequences:** No real production data exists yet (repo not on
GitHub, no live Supabase project), so this re-sourcing has no migration
cost - if it did, any historical `kind='visit'` rows would need
backfilling into `target_visits` to avoid silently changing past fit
scores. The 'visit' option stays in `target_communications_kind`'s enum
and `CommunicationForm`'s picker (harmless, just no longer counted
separately) rather than forcing an enum-recreation migration for a
cosmetic cleanup. 21/21 RLS assertions pass with `contacts` and
`target_visits` added, including their own cross-org isolation and
insert-rejection checks.

## 2026-09 - Schools admin form: owner-gated, through the service-role client

**Decision:** `src/app/org/[slug]/schools/new`, gated by `requireOwner()`
(not `requireRole(..., STAFF_ROLES)` - Dave's ask was specifically
"owners"), writes through `createAdminClient()`
(`src/lib/supabase/admin.ts`, previously written but never called).
Linked from the target-add form's header and its "no schools yet"
empty state, for owners only.

**Reason:** `schools` has no INSERT policy for any authenticated role
by design (migration `0001`'s comment) - it's shared reference data
across every org, and letting RLS authorize writes to it would mean
authorizing every org's owners to write rows every other org also
reads, which RLS's per-row `org_id` model can't express (there's no
`org_id` column on `schools` to scope against). The authorization has
to happen in the app layer instead: `requireOwner()` is the actual
gate, and the write goes through the service-role client specifically
because no RLS policy would allow it otherwise. Dave asked for this
alongside a future Doc AI-ingest path for schools, not instead of it -
both are legitimate ways to add a school, this is just the one that
doesn't need Doc AI ingest to exist first.

**Alternatives considered:** Add a real INSERT policy scoped somehow
(e.g. any `owner`-role member of any org can insert). Rejected - this
would make the authorization rule itself part of the schema, so
tightening it later (e.g. requiring admin review before a new school
goes live platform-wide) becomes a migration instead of an app-layer
change, and `_member_org_ids()`-style policies are already the thing
this repo works hard to keep simple.

**Consequences:** No duplicate-school prevention was added (no unique
constraint, no dedup check in the action) - same open item flagged in
the original target-add decision, still worth revisiting deliberately
rather than as a side effect of this. Added an explicit RLS assertion
proving an ordinary authenticated user's direct insert into `schools`
is still rejected, so this door staying "owner-gated app code, not an
RLS policy" is actually verified, not just asserted in a comment.
22/22 RLS assertions pass.

## 2026-09 - Doc AI file ingest: trust the browser for EXIF, not a hand-rolled parser

**Decision:** `src/lib/docai/ingest.ts` sniffs a file's real type from
its magic bytes (`magicBytes.ts`, pure/unit-tested), then for
JPEG/PNG/GIF/WEBP decodes it via `createImageBitmap(blob, {
imageOrientation: "from-image" })` and re-encodes through canvas, with
no manual EXIF parsing or rotation logic anywhere. HEIC is detected but
not decoded (an honest `fallbackReason`, not a silent failure); PDFs
pass through as base64; oversized files (> 4MB) are rejected before any
decode work.

**Reason:** the first implementation ported Bridge's approach more
literally - hand-parse the JPEG's EXIF orientation tag, request
`createImageBitmap(blob, { imageOrientation: "none" })` to get
unrotated pixels, then apply the rotation manually via a canvas
transform. Built the standalone Playwright harness
(`scripts/docai_ingest_browsertest.mjs`, real headless Chromium, not a
mock) specifically to verify this against actual images before calling
it done, per CLAUDE.md's "porting it now and claiming it was tested
would be dishonest." The harness caught a real bug on the first run (13
of 17 checks passing, not 17): this sandbox's Chromium auto-rotates on
`createImageBitmap` regardless of the `"none"` option for a
Blob-sourced JPEG - the option is simply not honored here for that
input type. The manual rotation code was therefore rotating an
already-correctly-rotated image a second time, which for a 4x2
orientation-6 JPEG produced wrong final dimensions. (A second, separate
bug was also caught by hand before running the harness: the manual
transform was being called with the post-swap canvas dimensions instead
of the pre-swap source dimensions, which the standard rotation-matrix
recipe requires the other way round.)

**Alternatives considered:** Keep the manual EXIF/rotation code and
special-case around the browser's auto-rotation (detect it, then skip
the manual step when it would happen). Rejected - it would mean
carrying dead code whose only job is to run in browsers where the
auto-rotation behavior differs, which is more surface area for exactly
the kind of bug this one already was, for zero behavioral gain over
just trusting the browser's native (spec-default) handling.

**Consequences:** `src/lib/docai/exif.ts` and its test file were
deleted entirely - there is no EXIF-parsing code left in the repo.
`normalizeImage()` is simpler and shorter than the original port. If a
future browser or environment doesn't auto-rotate on decode, this
would need revisiting, but `{ imageOrientation: "from-image" }` is the
spec default precisely so that a compliant browser always handles it
consistently. Re-ran the harness after the fix: 18/18 assertions pass
(the count includes the size-guard, unknown-bytes, and
magic-byte-beats-extension checks, none of which existed in the first
13/17 run).

---

## 2026-09 - Styling catalog locked by selection, not by another revision round

**Decision:** Stopped iterating on a single guessed visual direction and
built a component-level catalog instead: fourteen component categories,
each with three to five real rendered options, published as an
interactive artifact where Dave taps the one he wants. His fourteen
selections are now docs/STYLING_CATALOG.md, locked, and the checkable
rules are enforced by `src/laws/stylingLaws.test.ts`.

The picks: P1 solid pills, H1 dot-and-dotted-rule section headers, B1
solid square icon badges with one hue per field type, C2 solid cards
with a colored left rail, S2 solid numeric score pill, AV1 gradient
avatars, BT3 rounded-rectangle buttons, ST1 tinted stat tiles, TB1 solid
pill behind the active tab icon, J1 connected-dot stepper, F3 filled
borderless inputs, G3 tinted pill group tabs, E1 icon-plus-text empty
states, T3 solid pill toasts.

**Reason:** Two full-app preview revisions were both rejected on look
("This does not look like it referenced the Jarvis styling catalog at
all", then "Better but"). Each revision was a guess at one direction,
and a rejected guess teaches almost nothing about which direction was
wanted. Dave's own instruction was to stop and build the catalog first:
"we are going to need to create a styling catalog contract like we do
with Jarvis before we move forward." Showing options side by side on
identical sample content turns a taste question into a selection, which
is both faster and produces a contract as a byproduct.

**Alternatives considered:** A third revision mirroring the JARVIS
screenshots more literally. Rejected for the reason above, and because
it would still have left no written contract, so the fourth screen built
months from now would drift again. Also considered presenting the
options as three fixed packages (A/B/C); rejected after Dave asked for
a "FULL design catalog", and component-level picking turned out to
matter, since his final set mixes boldly (solid pills) and quietly
(tinted stat tiles and group tabs) in a way no single package offered.

**Consequences:** Three new color tokens were needed, since B1 requires
one hue per metadata field type and the existing five could not cover it
without reusing status colors as field types. They are named for their
role (`time`, `people`, `place`), not their hue, so a screen cannot
quietly start using the due-date amber for something unrelated.

More significant: solid fills forced a foreground problem into the open.
White on `--accent` (Apple systemRed) is 3.4:1 and fails WCAG AA, and
pills render at 11px bold, which is below the large-text threshold, so
the exemption does not apply. Every fill therefore ships as a
contrast-checked pair, `--solid-X` with `--solid-X-on`, and
`--solid-accent` is a deeper red than `--accent` rather than the same
value. `--accent` keeps its job (borders, underlines, text on dark) and
the new token takes the filled-background job. All seven pairs clear
4.5:1; the ratios are recorded in the catalog.

The catalog also overrides one inherited JARVIS structural rule: C2
(solid card, colored rail) replaces "chassis, not a card pile" for this
app's rows. That was Dave's call, made with both rendered in front of
him, and docs/DESIGN_SYSTEM.md now says so rather than contradicting it.

Only the tokens, `StatusPill` and the laws were converted in this pass.
The remaining screens still render pre-catalog treatments and get
converted screen by screen; the catalog's closing section lists exactly
which.


---

## 2026-09 - The palette is Apple's, and red stopped being a status

**Decision:** The app's palette is Apple's published iOS system colors,
verbatim, declared once as `--ios-*` primitives. What those colors mean
is a separate, generated tier. Red is reserved for the primary action and
pink for destructive ones; it is no longer a pipeline stage. The five
stages read as one progression (gray, blue, mint, orange, green) with
Committed green. The fit score renders as a tint rather than a solid.
Approved by Dave, 2026-09-15.

**Reason:** Dave rejected the previous color usage, naming the purple
(the old indigo `--info` carrying "In Contact") and adding "we could do
better overall." He then supplied a set of colors from a tool he already
uses. Sampling that screenshot gave approximations, but its indigo landed
on systemIndigo almost exactly, which identified the set as Apple's
system colors, so the values used are Apple's published ones rather than
JPEG samples of them.

Three problems were visible once the assignment was looked at rather than
the palette. Red was both the brand action color and the Committed stage,
so the Add button never stood out and the best outcome in the pipeline
looked like a button. Green meant both "Active" and "Offer". And the five
stages had no visual progression, so a board read as five unrelated
labels rather than as distance travelled.

**Alternatives considered:** Swapping the indigo for another hue and
leaving the assignment alone. Rejected: the purple was the symptom, and
the same collisions would have survived the swap. Four assignment options
were built and shown (progression, health-signal, near-monochrome, and a
no-blue variant); Dave instead supplied the palette and delegated the
assignment, so one proposal was built rather than four.

**Consequences:** The token tier is generated by `scripts/gen_tokens.py`
from a role map, emitting 42 contrast-checked pairs (worst case 4.52:1).
Changing what a status means is now a one-line edit there rather than a
contrast audit by hand.

Pair direction follows Apple's own convention rather than pure math:
white on red, pink, blue and indigo with the fill darkened until white
clears, dark text on yellow, orange, green, mint and teal with the fill
left at its exact Apple value. An earlier pass inverted this for mint and
produced a dark teal with no mint left in it, which is why the rule is
written down rather than left to the solver.

One law was retired: the old neutral fill sat at 1.87:1 against the page
and needed a hairline border to read as a shape. Apple's systemGray
clears 3:1, so the special case became a general law that every fill
reads as a shape.

The preview generator now parses the color maps out of
`src/components/statusHue.ts` rather than holding its own copy. The copy
drifted three times during this change alone, each time showing a color
the app does not use. A preview that disagrees with the app is worse than
no preview.

---

## 2026-09 - Doc AI gets a front end, on a stub model rather than no model

**Decision:** Built the upload, review-queue and apply screens on a stub
`ModelCaller` (`src/lib/docai/stubCaller.ts`) instead of waiting for an
Anthropic API key. Category detection is both automatic and overridable,
per Dave. Persistence is a new `documents` table (migration `0007`).

**Reason:** The extraction pipeline had been built, tested and wired to
nothing for several sessions, blocked behind a key that does not exist
yet. The pipeline already takes its model caller by injection precisely
so it can run without one, so the screens, the table, the routing and the
review flow can all be built and used now, and the only thing that
changes when a key arrives is which caller is passed in.

The stub is not a fake pretending to be real. It derives a deterministic
result from the file's own name and size, so one upload always behaves
the same way, and **every screen that displays a stubbed result says
"Simulated reading" out loud**. Shipping something that looked like it
had read a transcript when it had not would be the worst possible version
of this feature.

**Alternatives considered:** Writing the real Anthropic caller blind and
marking it untested. Rejected: it could not be run, so claiming it worked
would be a guess, and a wrong guess would surface as a production bug the
first time a key was added rather than here. Also considered leaving the
pipeline unwired until a key existed, which is what had already happened
for several sessions.

**Consequences:** `detectCategory()` is new in `pipeline.ts`. The triage
prompt already returned `detectedType` regardless of the category it was
told to expect, so detection costs one triage call and no new prompt. It
returns null rather than guessing on an ID document or an unreadable
page: guessing would send the wrong extraction prompt at it and produce
confident nonsense.

Ingestion runs in the browser and the pipeline runs on the server. That
split is forced: `ingest.ts` needs File, FileReader, createImageBitmap
and canvas, which is why it was verified with Playwright rather than
vitest in the first place.

The first version of the stub could not produce an auto-apply at all. Its
best case was 0.99 model confidence against 0.88 legibility, which is
0.83 effective once the coordinator weight applies, just under the 0.85
threshold in `provenance.ts`. The Applied screen was unreachable and the
stub looked fine in isolation. It is now banded once per file so triage
and extraction agree, and `stubCaller.test.ts` asserts the pipeline
actually reaches all three routes rather than only the easy one.

One law was added while doing this, for a rule that already existed and
had nothing enforcing it: the fit engine and Doc AI must not import
Next, Supabase, components, or read the environment. The stub was written
with a `process.env` check in it and that was caught by hand. It is now
caught by `src/laws/laws.test.ts`.

---

## 2026-09-16 - Grading scales: an org-scoped table, plus a labelled default

**Decision:** Two changes that together unblock the NCAA core GPA for
real athletes.

First, a new `org_grading_scales` table (migration `0009`), org-scoped
with ordinary RLS, writable by staff through the normal client. The
shared `high_school_grading_scales` table is unchanged and still
service-role only. Precedence, resolved in
`src/lib/fit/ncaa/gradingScale.ts`: a verified shared row wins, an org's
own entry is next, an assumed default is last, and the eligibility screen
says which one produced the number.

Second, when no table exists at all, numeric grades convert on the common
ten-point scale rather than being dropped. Dave's call: "we need a
default if the school isnt on file its not that big of a deal."

**Reason:** Migration 0008 locked the shared table behind the service
role because a wrong conversion table silently rewrites every eligibility
verdict for every athlete at that school, in every org. That was right
for shared data and wrong as a final answer, because it left the flagship
feature unusable: Dave's real transcripts print numbers, so no Bridge
athlete could be scored and there was no way to supply the missing table.

The objection was entirely about blast radius, and an org-scoped table
has the blast radius of one org. That is the same blast radius as an
athlete's GPA or a course grade that staff already type in, so ordinary
RLS is the boundary and staff is the right role. No owner gate and no
service role, unlike `createSchool`.

**Consequences:** The engine no longer refuses to produce a number, which
was a deliberate property before this. That trade is only honest while
the assumption travels with the number, so it does, in four places: the
GPA carries an adapter warning naming the school, the verdict screen
shows a "How the grades were converted" attribution per school, the
missing-scale note links straight to the entry form, and an assumed
conversion never earns the weighted-grade bonus. Three laws in
`src/laws/ncaaLaws.test.ts` hold those conditions, each proven to fail
against code without them.

Two real defects fell out of the work:

- `gradingScaleProblem()` rejected every band wider than 40 points,
  which is every complete grading table there is, because an F band runs
  0 to 64. The Doc AI path would therefore have refused any transcript
  legend that printed an F row and reported that the table "was not
  saved" without anyone understanding why. The span check now skips the
  lowest band, which is open-ended by nature.
- That check lived inside `src/lib/actions/documents.ts`, so only the
  Doc AI path could reach it and it could not run in the test bench. It
  moved to `src/lib/fit/ncaa/gradingScale.ts` and both paths import the
  one copy. It also gained an ordering check: a table whose A band sits
  below its C band passed every previous check and produced a core GPA
  that looked perfectly ordinary.

This also closes the "weighted bonus is unreachable" gap recorded in
ROADMAP.md. `reports_weighted_grades` had defaulted false with nothing
ever setting it, so every AP athlete got an understated core GPA and a
warning about their school not being on record that nobody had been
asked about. The entry form asks both conditions and the real bonus
amount, because the NCAA's 1.00 is a cap and not the value.

---

## 2026-09-16 - RLS enforces the role, and the server checks the bytes

**Decision:** Migration `0010` replaces every `for all` org-scoped policy
with a read policy keyed off membership and three write policies keyed
off a new `_staff_org_ids()` helper. `src/lib/docai/acceptance.ts`
re-validates every uploaded file on the server before anything is
written.

**Reason:** Both were real holes, both found by the adversarial audit and
recorded rather than fixed at the time.

The anon key ships to the browser, so a user with role `member` could
open a console and write to any org-scoped table in their own org
through PostgREST with their own token: change a GPA, delete a target,
rewrite a grading scale. `requireRole(..., STAFF_ROLES)` guards the
server actions, but a server action is not the only way in.

Separately, the size cap, format sniffing and HEIC refusal all lived in
`ingest.ts`, which runs in the browser. A direct call to `processDocument`
skipped all three.

**Consequences:** The policy loop in `0010` is written as a `do` block
over an explicit table list rather than 36 hand-typed statements,
because the failure being guarded against is one table quietly not
getting the same treatment as the others.

`benchmark_sets` was the one table that could not go through the loop,
and it turned out to hide a second bug: its policy was
`for all using (org_id is null or org_id in (...))`, which made the
shared null-org benchmark row, the one every organization reads,
writable by any member of any org.

The test suite is the other half of this. Every assertion in
`scripts/rls_test.sql` ran as an owner, which is precisely why the
missing role check survived a test suite that otherwise proved
cross-org isolation properly. It now seeds a third user who is a
`member` of Bridge and `staff` of Elite Squad at the same time, which
also proves the role check is scoped per org rather than global: a
helper that forgot its org filter would pass every other assertion in
the file. 55 assertions, up from 35, and reverting the policy to the
old shape fails it.

`MAX_INGEST_BYTES` moved from `ingest.ts` to a new `limits.ts`. It had
to, because the server could not import the browser-only module to
reach it, which is part of why the server had no size check at all. Two
copies of a size cap is how they end up different, and the server's
being the larger of the two is the failure mode, so a law now checks
there is only one.

The acceptance check compares the decoded byte length, never
`originalSize`, which is the client's own claim about a file. It also
refuses a PDF sent as an image and an image sent as a PDF, because that
mismatch makes the pipeline send the wrong content block type and fails
downstream in a way nobody can diagnose from the error.

---

## 2026-09-16 - Discarding a document undoes it, and says what it could not undo

**Decision:** An apply records what it changed on
`documents.applied_changes` (migration `0011`), and `discardDocument`
reverses it: course rows removed, the athlete's previous GPA, verified
flag and date of birth restored, and a shared grading scale deleted if
this document is the only reason it exists. The plain-language account of
what happened is stored in `documents.undo_note` and shown on the screen.

**Reason:** Discarding set a status and left everything in place, with no
path anywhere in the app to remove it. A transcript applied to the wrong
athlete stayed on that athlete's record permanently, indistinguishable
from data somebody had typed in, while the screen said it had been
discarded. That is worse than not being able to discard at all.

The Discard button also only appeared on `pending` documents, so an
applied one could not be undone even in principle. It now appears on
applied documents and says "Undo and discard".

**Consequences:** The undo is deliberately conditional. Each field is
restored only when its current value still matches what the document
wrote, because somebody may have corrected the GPA by hand afterwards,
and reverting their correction to a number from before the document
existed would be the worse mistake. That comparison is the subtle part:
`numeric(3,2)` comes back from Supabase as a string, so `===` would have
refused every GPA undo and the feature would have silently done nothing.
The rule lives in `src/lib/data/undoPlan.ts` rather than in the server
action, because a `"use server"` module can export nothing but async
actions and therefore cannot be unit tested.

Three things an undo honestly cannot do, all of which it says out loud
rather than papering over:

- Course rows from an earlier transcript for the same school were
  already deleted when this document superseded them. They are gone. The
  count is recorded at apply time so the undo can report it.
- A field changed since the apply is left as it is.
- A grading scale somebody has confirmed since is kept. The shared table
  is read by every org, and removing a row another organization may now
  rely on is not this document's call once somebody has vouched for it.

A document applied before this existed has no record to work from. Its
course rows are still removed, because they carry `document_id` and are
found by query, but the undo says plainly that any GPA or date of birth
it wrote is still there.

---

## 2026-09-16 - A course carries its own school

**Decision:** `courses[].school` added to the transcript extraction
schema and prompt, null when the row does not say. The write resolves
per course, falling back to the transcript header, and supersedes once
per distinct school in the batch.

**Reason:** `athlete_courses.school_name` and `buildEligibilityView` had
supported two schools since the core-GPA work, but the extractor could
not express it, so every course from one document took that document's
single header school. A transfer student's transcript legitimately
covers two schools that convert numeric grades differently: an 85 is a C
at one and a B at the other. Half the transcript converted through the
wrong table, and the error is invisible, because the resulting GPA looks
perfectly ordinary either way.

**Consequences:** A second bug was sitting behind the first. The course
write deleted existing rows for the header school only, so as soon as a
document could name two, the second school's existing rows would have
survived alongside the new ones and every credit at that school would
have doubled. That delete now runs once per distinct school in the
batch, which also feeds the undo's superseded count correctly.

The stub caller produces a transfer transcript above a seed threshold,
so the path is reachable without an API key, the same way the three
eligibility outcomes already were. Not on every seed, or every stubbed
athlete would look like a transfer student.

---

## 2026-09-16 - Fundraising, modelled on what Bridge already tracks

**Decision:** Migration `0012` adds donors, gifts, pledges, campaigns,
grants and a per-category budget. The rollup is pure and testable
(`src/lib/fundraising/rollup.ts`). Screens live under
`/org/[slug]/fundraising`, gated on `orgs.modules.donor_fundraising` in
both the pages and the server actions.

**Reason:** Today's "Program overview" had been a coming-soon
placeholder with no table behind it since the redesign. The model is not
invented: Dave's existing BFFSA platform app already tracks donors, a
transaction ledger and a P&L with five revenue categories against a
full-year budget, so this uses the same five categories with the same
labels and a report out of this system reconciles against the one his
board already sees.

**Alternatives considered:** Copying that app's shape exactly. Rejected
in three specific places, each for a reason.

**Consequences:**

- `total`, `last` and `init` are not columns on the donor. They are
  derived from the gift rows. A stored lifetime total drifts the first
  time a gift is corrected or removed and nobody fixes it by hand, and a
  wrong donor total nobody can explain is worse than a sum.
- A pledge is its own table rather than a gift with a flag, so no query
  summing donations can accidentally include money that has not arrived.
  Dave asked for pledges explicitly.
- Grants are a table, not only a revenue category. Dave: "We don't have
  grants yet but build it for when we do." Most of a grant's life is
  dates that matter before any money exists. Awarded money still arrives
  as an ordinary gift in the `grant` category, linked back, so nothing
  is counted twice.

Four rules are enforced as laws, each proven to fail against code
without it, because each is a way a board report goes quietly wrong
rather than visibly wrong:

1. A pledge is never inside a total, only beside it. Overstating the
   year is the most damaging thing this feature could do, because nobody
   questions a number that is too good.
2. An in-kind gift is support and never cash. A donated case of food in
   the cash figure tells a treasurer there is money to spend that does
   not exist. An in-kind gift with no description of what was given is
   refused, because that is the first thing an auditor asks about.
3. Money is integer cents everywhere. Postgres returns numeric as a
   string, forms return strings, and JSON returns numbers; all three
   convert once, in `toCents`. A long enough donation list summed as
   dollars drifts by a cent.
4. The module gate is checked in the actions, not only on the screens. A
   server action is a public endpoint, and a page that never renders for
   Elite Squad is not the same thing as an endpoint they cannot call.

The unique index on `(org_id, external_ref)` is what stops a replayed
Stripe webhook booking the same donation twice, which would be wrong in
the direction nobody questions. Bridge takes donations through Stripe
payment links today, so that path is real and not hypothetical.

---

## 2026-09-16 - Two orgs on one database, and what that found

**Decision:** `scripts/seed_two_orgs.sql` stands up Bridge and Elite
Squad as real organizations on one database and asserts the claims the
architecture has been making since day one. `scripts/run_two_org_test.sh`
applies every migration in order and runs it.

**Reason:** Multi-tenancy has been a rule in CLAUDE.md, a column on every
table and a policy on every table, all on the strength of an intention.
Nothing had ever run two actual organizations side by side. The point of
doing it now rather than later is that there is still nothing to migrate
when it turns out to be wrong.

**Consequences:** The seed asserts that the two orgs differ in exactly
three jsonb columns and nowhere else. If anything but `role_labels`,
`modules` and `branding` has to differ for both to work, the claim is
not true, and the test says so.

It found one real gap immediately. `orgs.role_labels` has existed since
migration `0001` and was never read anywhere: `getOrgBySlug` did not even
select the column. The whole reason `org_role` is generic
(owner | staff | member) is that what a person is CALLED is org config,
Bridge saying Executive Director and Coordinator while Elite Squad says
Owner and Coach. Every screen was showing the enum value or nothing.
`src/lib/org/roleLabels.ts` parses it the same way `modules` is parsed,
and three laws now hold it: the query selects the column, at least one
screen renders the label, and no screen prints a raw role value as if it
were a title.

The seed contains no real athlete, donor or member data. Every name in
it is invented, because real student and donor records do not belong in
a repo.

What this does not yet prove: signing in as a member of each org and
using the app. That needs a Supabase project, which does not exist.

---

## 2026-09-16 - Board governance, and what "give/get" actually requires

**Decision:** Migration `0013` adds `boards` and `board_members`, and
adds a `solicited_by` column to both `gifts` and `pledges`. The give/get
rollup is pure and tested (`src/lib/governance/giveGet.ts`). Four screens
under `/org/[slug]/board-governance`, gated on
`orgs.modules.board_governance` in the pages and in the actions.

**Reason:** The last module still gated off with nothing behind it, and
Bridge is actively restructuring its board. The structure is not
invented: it comes from Bridge's own governance document, which sets five
tiers with an amount each (Executive $10K, General $5K, Sport $5K,
Development $1K, Junior $500) and says a sport board starts at three
seats and can grow to five with a Sport Director, a Board Chair and a
Recruiting Lead.

**Consequences:** The phrase is "give/get" and both halves count. A
member meets their commitment by giving the money themselves or by
bringing it in from somebody else. That is a schema requirement, not a
display choice: without a column recording who brought a gift in, the
app can only ever report personal giving. Most board software gets this
wrong, and the effect is that every member who is good at fundraising
looks like they are behind.

Four rules are held as laws, each proven to fail against code without
it:

1. Money brought in counts. Dropping the "get" half is the default
   failure mode of this whole feature.
2. A gift somebody both made and is credited with soliciting counts
   once, or a $10,000 commitment clears on $5,000.
3. A pledge sits beside progress and never inside it, and an in-kind
   gift does not discharge a cash commitment. Both carried over from the
   fundraising rollup, which this module reuses rather than duplicating.
4. Only an active seat carries a commitment. A prospect has not joined
   and an emeritus member is not on the hook, so counting either makes
   the board look further behind than it is, which is the mirror of
   overstating and just as wrong.

A seat's commitment is copied from the board rather than referenced, so
changing a tier's amount later does not silently rewrite what a sitting
member agreed to. A founding member on a reduced commitment is a real
thing, and the alternative is somebody keeping a spreadsheet.

The tier amounts and seat ranges ship as defaults to edit, stored per
board. Bridge's numbers are Bridge's; another organization with a board
sets its own and no code changes.

## 2026-09-16 - A partial approved-course list may confirm a course but never exclude one

**Decision.** `ncaa_approved_course_lists` and `org_approved_course_lists`
each carry an `is_complete` flag, and
`src/lib/fit/ncaa/approvedCourses.ts` treats a list marked partial as
able to answer only "yes". A course absent from a partial list stays
unchecked. A course absent from a complete list is excluded from the
core GPA.

**Reason.** Absence is only evidence when the list is exhaustive. The
Eligibility Center's published list for a school is exhaustive; a list
somebody typed from the three courses in front of them is not. Without
the distinction, a half-entered list silently drops real core courses
out of an athlete's average and tells them they are short on credits
they actually earned. That failure is invisible: the GPA still renders,
and it renders as confidently as a correct one.

**Alternatives considered.** Treating every list as complete, which is
simpler and wrong in exactly the direction that costs an athlete a
season. Treating every list as partial, which makes the feature
pointless, since excluding off-list courses is the entire mechanism by
which a transcript average becomes a core GPA.

**Consequences.** `approvedListProblem()` refuses to accept fewer than
eight courses as a complete list, because a handful of rows is never a
high school's whole catalog. Entry screens have to ask which kind of
list is being entered, and say what the answer costs. Two laws in
`src/laws/ncaaLaws.test.ts` hold the line, both proven to fail on a
planted violation.

## 2026-09-16 - An ambiguous course title is never resolved by guessing

**Decision.** When a transcript title matches two or more entries on a
school's approved list equally well, `matchCourseTitle()` returns
`ambiguous` and the course stays unchecked. It never picks one.

**Reason.** Picking an entry picks its subject area and its credit cap
too, and both feed the per-subject minimums the engine checks. A wrong
pick does not shade a number, it can report a subject minimum as met
when it is not. "Biology" against a list carrying both "AP Biology"
(science) and "Biology Honors" (other academic) is a real shape, not a
contrived one.

**Consequences.** The screen distinguishes ambiguous from unchecked even
though the engine treats both the same, because they need different
actions from a human: one needs a list, the other needs somebody to say
which course it was. The abbreviation table in `approvedCourses.ts` is
kept deliberately short for the same reason: every entry in it is a
chance to collapse two different courses into one.

## 2026-09-17 - The type glyph replaces the coloured left rail

**Decision.** C2's 5px coloured left border becomes a leading type glyph
in the same colour. `RailCard` takes an optional `kind`; with one it
renders the glyph, without one it still renders the stripe. Drawings live
in `src/components/rowIcons.json`, read by the component and by every
generator.

**Reason.** Dave, 2026-09-16, after clicking through the prototype:
"let's use icons like Jarvis does to identify categories instead of the
color highlight." The stripe could only ever say status. Every row in a
list wore one, so eight rows read as eight coloured stripes with no
indication of what any of them was. The glyph carries the kind and keeps
the status in its colour, so a row answers both before it is read.

**Alternatives considered.** JARVIS's tiled form (`RowIcon`, a glyph on a
tinted square). Rejected for the same reason JARVIS keeps it off list
surfaces: a filled tile on every row is heavier than the stripe it was
meant to lighten. It remains the right treatment for stat and banner
surfaces here too.

**Consequences.** The stripe is retained deliberately for rows that are
prose rather than records, because a type mark on a paragraph labels the
wrong thing. Two laws hold the single icon set. A third law checks every
role has a foreground colour class, after the first pass of this shipped
with orange and mint glyphs rendering black: the Tailwind classes had
never been generated, and the markup looked perfectly correct. The
prototype walkthrough now asserts computed colour, not class names.

## 2026-09-17 - Detail gets its own page rather than grey under every row

**Decision.** Explanatory text comes off the working screens and onto
pages built for it. The eligibility screen's stack of caveats collapses
to one row that opens a "Things to know" page carrying all of them in
full. A "How this works" page under More explains core GPA, approved
lists, grading scales, fit scoring, pledges and give/get at length.

**Reason.** Dave, 2026-09-16: "if we don't have to use subtext in
certain spots or can tighten it up, that would be great. Could also have
a page that's very informative where it doesn't matter." The caveats are
all real and none can be dropped, so the choice was never whether to say
them but where. Five stacked paragraphs were the lower half of the
eligibility screen and pushed the core-course breakdown below the fold.

**Consequences.** A screen may now assume its explanation exists
somewhere reachable, which is what lets a row carry a fact instead of a
justification. The caveats page also carries the actions the caveats
imply (enter a grading scale, enter an approved list), so reading them
leads somewhere.

## 2026-09-17 - An audit that renders every screen, not just the ones somebody walks

**Decision.** `scripts/audit_prototype.mjs` renders all 103 prototype
screens in both themes and both organizations (412 renders) and inspects
what the browser computed: every token utility resolves to a real value,
every glyph has a drawing, no sideways scroll at phone width, body text
clears WCAG AA against the surface it actually sits on, every tappable
row is at least 44px, nothing throws, nothing renders empty. It runs as
the last step of `scripts/build_previews.sh`.

**Reason.** `verify_prototype.mjs` walks the paths a person takes and
asserts behaviour, which is the right tool for "does the app do the right
thing" and the wrong one for "does it look right where nobody looked."
The type glyphs shipped rendering black because `text-ios-orange` was in
the class list and absent from the stylesheet. No assertion about markup
would have caught it, and no walkthrough visits every screen in both
themes.

**Consequences.** The first run found three real defects, all invisible
to the existing tests and all now laws:

- `text-solid-accent` used as a text colour in 16 places. A solid fill
  exists to be painted behind its paired `-on` foreground; used as text
  it bypasses the pairing and read 4.65:1 on white and 3.74:1 on the dark
  card, so it passed in light and failed in dark. Replaced with
  `text-tint-accent-on`, which is the themed, paired, legible foreground
  for that hue (6.87 and 6.24).
- `--muted` at #6b7280 cleared AA on `--paper` (4.83:1) and missed it on
  `--bg` (4.40:1). Muted text on the page background is most of the app:
  every section header, every back link, every date. Darkened to
  #646e7a, which clears both.
- The back link was 15px tall on all 23 screens that have one, and it is
  the control people use most. Stage chips were 17px, inline actions
  18px, rows 43px. All now clear Apple's 44px minimum.

The audit exits non-zero on any finding, so the preview build fails
rather than publishing a screen nobody can read.

## 2026-09-17 - Every grading scale in the product was being ignored

**Found** while wiring the approved-course screens, not by a test.

The eligibility page queried only `high_school_grading_scales`, never the
org-scoped table migration 0009 added, and cast the result to
`GradingScaleRow` without an `origin`. No such column exists: the app
derives that label. So every row arrived with `origin: undefined`,
`resolveScale()` matched none of its three cases and returned null, and
every school on every athlete fell through to the assumed ten-point
default. Both halves of the feature were inert, and the screen reported
the resulting number the same way it reports a real one.

**Fix, in three places.** The page queries both tables and maps each row
explicitly with its origin, so a missing field is now a type error rather
than a silent undefined; the `as GradingScaleRow[]` cast that hid it is
gone. `resolveScale()` falls back to the first candidate rather than
returning null, because a real table with an unrecognised label is still
a real table and dropping it substitutes a guess. The adapter labels such
a row "org" rather than "verified", so it is used but never presented as
confirmed and never earns the weighted bonus.

**Consequences.** Two laws in `src/laws/ncaaLaws.test.ts`, both proven to
fail on a planted violation: a real scale is never silently replaced by
the assumed default, and the eligibility screen reads the org's own
scales. The general lesson is about the cast: `as` on a query result
turns a missing column into undefined at runtime and silence at compile
time, which is exactly the shape of this bug.

## 2026-09-17 - Paste is the primary way a course list gets entered

**Decision.** The approved-list entry screen leads with a paste box, not
a row builder. `parseApprovedListPaste()` splits the pasted table, works
out which cell is the title and which is the NCAA category, and returns
per-row problems. Adding a row by hand is the fallback.

**Reason.** A high school's approved list is eighty to a hundred courses.
Entering that through a form with a subject dropdown per row is an
afternoon on a phone, and an afternoon is the same as never: the feature
would ship and go unused. The list is already a table on the Eligibility
Center's page, so selecting it and pasting it is ten seconds.

**Consequences.** The parser refuses to guess a subject, the same way
`matchCourseTitle()` refuses to pick between two candidates, because the
subject decides which per-subject minimum a course counts toward. Rows
needing a decision sort to the top of the review list and the save button
stays disabled until none are left. One real parser bug was caught by its
own tests: stripping digits before matching a category turned "English 9"
into "english", so the title was consumed as the subject and the course
imported with no title. A cell containing a digit is now never a
category.

## 2026-09-17 - Laws about the app as a whole, not about one function

**Decision.** `src/laws/dataLaws.test.ts` checks properties that are only
visible across the whole codebase at once: no table is written and never
read, no query takes its table name from a variable, and a file that
computes with a shared reference table also reads the org-scoped half of
the pair. The RLS coverage check lives in `scripts/rls_test.sql` instead,
where it asks the real database which tables carry `org_id` and which of
those are unguarded.

**Reason.** The grading-scale bug was correct on both ends and broken in
the middle: the entry screen wrote, the index listed, the eligibility
page never read. Every unit test passed because each half is right on its
own. Nothing that looks at one function can see it.

**Alternatives considered.** Checking RLS coverage by regex over the
migration SQL. It cannot work: the fundraising and governance policies
are created in a DO loop with `format()`, so the policy names never
appear as literals. The first version of this law reported eight false
failures before it moved to Postgres.

**Consequences.** Two allowlists, `NOT_APP_TABLES` and
`DYNAMIC_ALLOWED`, each entry carrying a reason, so adding to one is a
decision rather than a way to quiet the check. The dynamic-table rule
also drove a real change: the approved-list detail page picked its table
with a variable, which would have hidden that table from the orphan
check, and it now uses two literal branches.

Applying the laws immediately surfaced a second defect. Doc AI saves a
grading table it read off a transcript into the SHARED table with
`verified_at` null, so "shared" and "confirmed with the school" are
different claims. The eligibility page was labelling every shared row
verified, which let a scale OCR'd from a parent's phone photo outrank a
table a coordinator typed off the school's printed legend. Precedence is
now: confirmed shared, then the org's own entry, then unconfirmed shared,
then the assumed default.

## 2026-09-17 - One loader for every screen that needs a core GPA

**Decision.** `src/lib/data/loadEligibility.ts` owns the query behind the
eligibility verdict, the transcript and the per-course approval check:
the athlete, the courses, both grading-scale tables with their origin
labels, both approved-list tables, the division, and the built view. The
eligibility page no longer carries it inline.

**Reason.** Three screens want the same thing. Left inline on one page,
the second screen's obvious move is a second copy, and a second copy that
reads one grading-scale table instead of two is exactly the bug that sat
in that file for a release. `pickDivision` was already a second copy of
the engine's normalizer once, and had drifted.

**Consequences.** The laws that check both scale tables are read, and
that a confirmed shared scale is told from an unconfirmed one, now point
at the loader rather than the page. Both were re-proven to fail on a
planted violation at the new location.

`CoreCourse` gained an optional `term`, carried through from the
transcript and used in no calculation. Without it the only key back to
the transcript row is the title, and both halves of a year-long course
answer to that, so the transcript screen would show one half's grade
against both rows.

## 2026-09-17: pills lose their colour fills; one type scale step up; icons redrawn

**Decision.** Three changes Dave asked for in one pass, after clicking
through the prototype on his phone.

1. No pill, chip, badge, group tab or card carries a `bg-tint-*`,
   `bg-solid-*` or `border-l-[5px]` fill. The 5px rail went in the same
   pass, an hour later, when Dave looked at the roster and said "there's
   color right here": it was the last coloured block left, and on that
   row it was the third thing on one line saying status, after the avatar
   and the stage pill. `RAIL` is deleted from `statusHue.ts` rather than
   left unused. Each is a glyph in the role's hue plus a plain
   label, which is the anatomy the type glyph already used. `Chip` in
   `src/components/catalog.tsx` is the single implementation.
2. Every `text-[Npx]` moved up one step of the scale, in a single pass.
   Body copy 12.5 to 13.5, the smallest label 10.5 to 11.5, titles 20 to
   22. The table is in docs/STYLING_CATALOG.md.
3. `src/components/rowIcons.json` redrawn: 2.0 stroke at 20px instead of
   1.75 at 18px, everything inside a 20x20 safe area, no feature under 2
   units, `visit` and `pledge` given marks that mean what they say, and a
   new `stage_*` set for the recruiting stages.

**Reason.** Dave: "let's make sure there's no color highlights on the
pills like in pic two, we said we were going with icons, make sure it's
consistent throughout. Also let's improve the quality of the icons. Font
size in the app is a little small as well."

The inconsistency was real and was ours. The type glyph landed on
September 16 and the pills kept their fills, so a roster row carried a
bare coloured mark at one end and a filled coloured block at the other,
both saying status.

**Consequences.**

- `TEXT_ON` is a new map in `statusHue.ts` and the reason it exists is
  worth keeping in mind: dropping the fill moves the colour onto the
  mark, and `FG` (the raw iOS hue) is fine as a 2px stroke and 2.02:1 as
  text. The first build of the bare coloured score number produced
  twenty-six AA failures. A glyph takes `FG`; a word or a number takes
  `TEXT_ON`.
- Five laws in `src/laws/stylingLaws.test.ts` hold the line: no fill in a
  `rounded-full` class string, no `${TINT[...]}` interpolated into one,
  no text size in the same class string as an `FG` lookup, no
  `border-l-[5px]` or `border-l-ios-*` anywhere, and no `RAIL` map to
  rebuild one from. All five were planted, watched to fail, and reverted.
  The rail law immediately found six hand-written rails outside
  `RailCard` that nobody had been looking at.
- Selectable controls (subject picker, stage picker, Doc AI categories)
  show "chosen" with a ring rather than a fill. A control has to show
  state; it does not have to show it with a coloured block.
- Buttons keep their solid fills. Reserving red for the primary action is
  older than any of this, and an action that does not look like a button
  is not a styling problem.
- The prototype had a hand-written copy of `STATUS_ROLE` that predated
  the generator parsing it, missing three of the eight statuses. Deleted
  in this pass; the generator now parses `STATUS_ROLE`, `STAGE_KIND`,
  `TEXT_ON` and `FG` out of the component, like the rest.

**Alternative considered.** Keeping the fill on the stage pill alone, on
the grounds that a stage is the one status worth shouting. Rejected: that
is exactly the "it is different here" reasoning that produced the
inconsistency in the first place, and the stage is now the most legible
mark on the row anyway, since it is the only one with both a shape and a
hue.

## 2026-09-17: org_members stays service-role only, and the RLS suite checks policy SHAPE

**Decision.** `scripts/rls_test.sql` gained a structural check: every table
carrying `org_id` must have a SELECT policy, an INSERT policy, and no
`for all` policy. `org_members` is the one exemption, with its reason in
the script.

**Reason.** The suite had 69 hand-written assertions and one structural
one ("has RLS and at least one policy"). "At least one policy" is weaker
than it sounds in two directions, and both have already happened in this
repo:

- Too few. A table with only a SELECT policy is readable and writable by
  nobody. A feature built on one saves nothing and reports no error,
  which is the shape of the grading-scale bug that produced
  `src/laws/dataLaws.test.ts`.
- Too many. A single `for all` policy satisfies "has a policy" and lets
  any MEMBER write, which is exactly what migration 0010 was written to
  undo. Nothing had stopped one coming back since.

Running it immediately found `org_members` with a SELECT policy and
nothing else.

**That one is deliberate, and now says so.** Membership is what grants
access to everything else, and the row carries its own `role` column. An
INSERT policy keyed off `_staff_org_ids()` would let any staff member
write themselves a second row as owner of their own org. There is no
invitation flow yet; when there is, it belongs behind the service role or
a SECURITY DEFINER function that cannot be handed a role, not behind an
ordinary policy.

**Consequences.**

- The check covers tables that do not exist yet, which is the point. A
  planted `plant_notes` table with a read policy and nothing else was
  caught by name; no hand-written assertion could have, because no
  hand-written assertion exists for a table nobody has written.
- Three assertions written in the same pass, about the shared NCAA
  approved-list table being readable by all and writable by none, were
  deleted rather than kept: lines 387 to 400 already covered exactly that
  and the plants proved it. Two checks that pass for the same reason are
  one check and a maintenance cost.
- All fourteen migrations apply cleanly to a real Postgres 16 and the
  whole suite passes, which is also the first time `0013` and `0014` have
  been run end to end in this session rather than trusted.

## 2026-09-17: a law that compares every select against the schema

**Decision.** `src/laws/schemaLaws.test.ts` parses the column list out of
every `create table` and `alter table ... add column` in `migrations/`,
parses every `.from("t").select("...")` in `src/`, and fails if a query
names a column the schema does not have. Embedded tables and
`alias:column` are both checked.

**Reason.** The same mistake happened twice in one afternoon, in both
directions: `loadTarget.ts` selected `coach_email`, which does not exist,
and the donor page put `board_id` in a cast and not in the select. A
column name is a string, and a string is invisible to TypeScript. The
schema is also a string, in a .sql file, so this is the only place the
two can be compared.

**It found a live bug on its first run.** `target_communications` has
`occurred_on` and `target_visits` has `visit_date`; both the target page
and `loadTarget.ts` were asking for `occurred_at`, which neither table
has. PostgREST would have errored on every load of the target page and
the whole contact log. The target page has been wrong since it was
written; `loadTarget.ts` inherited it by copy an hour after.

**Consequences.**

- Three plants, all caught: the real `occurred_at`, the same column
  hidden behind an `at:occurred_at` alias, and a `jersey_number` inside
  an `athletes(...)` embed.
- It deliberately does not validate the whole PostgREST select grammar.
  It checks plain columns, embeds and aliases, and skips what it cannot
  parse confidently rather than guessing. A law that reports a false
  failure earns an allowlist entry within a week and stops meaning
  anything.
- A sanity assertion guards the parser itself: the schema must have more
  than fifteen tables and the app more than forty queries, and
  `recruiting_targets` must have `coach_name` and not `coach_email`. A
  broken regex would otherwise show up as zero problems and zero work.
- No select in the app is built by interpolation, which is a third
  assertion. A runtime-built column list is invisible to this check for
  the same reason a runtime-built table name is invisible to
  `dataLaws.test.ts`.

**The bug this did not catch and nothing yet does:** the pages are all
`force-dynamic` server components, so nothing in the repo ever executes
one. `npm run build` type-checks them and never runs them. A real
rendering harness against a seeded database is the next honest gap.

## 2026-09-17: every page is executed by a test, against a fake client

**Decision.** `src/laws/pageRender.test.ts` calls every page function
directly, renders the element tree it returns to a string, and asserts on
the output. `src/testing/fakeSupabase.ts` stands in for the client and
`src/testing/fixture.ts` is the invented dataset. 33 routes, plus the
awkward-row, module-gate, signed-out and member-role cases.

**Reason.** Nothing in the repo had ever executed a page. Every one is a
`force-dynamic` server component, so `npm run build` type-checks them and
stops. The click-through prototype is a second implementation of the same
screens sharing the engine modules and none of the page code, so it
proves nothing about them.

That left a class of bug with no check anywhere: a field read off a null
row, an embed mapped as an array when PostgREST returned an object, a `!`
on something genuinely absent. None of it is visible to tsc through an
`as` cast, and each one is a blank screen.

**How it works.** The pages are async functions returning ordinary JSX,
so awaiting the function is enough and React never has to resolve an
async component. `notFound()` and `redirect()` throw sentinels, as Next
does, so a page that bails is asserted on rather than counted as a pass.

**Consequences.**

- The fake reproduces PostgREST's embed shape rather than always
  returning an array: many-to-one arrives as an object, one-to-many as an
  array. Always returning an array is precisely the assumption the
  `unwrap()` helpers in three files exist to survive, so a fake that did
  that would hide the bug it is meant to catch.
- It throws on any builder method it does not implement rather than
  returning an empty result. An empty result would render a blank page
  and pass.
- The fixture is deliberately awkward: an athlete with no GPA, a target
  with no coach, a gift with no donor, a donor on no board, a seat with
  no donor record, a course at a school with no grading scale, a failed
  document. A fixture where every row is complete tests only the happy
  path, which is not where a page throws.
- A separate assertion checks the hand-written page list against the
  filesystem, because a list written by hand rots the moment somebody
  adds a route. A planted `plantscreen/page.tsx` was caught by name. The
  list stays hand-written rather than globbed: a glob would let a new
  page join without anybody deciding what its arguments are.
- Writing the fixture found one bug in the fixture itself, which is
  worth recording because it is the kind of thing a reader will hit:
  `route` and `status` are separate enums in 0007, and putting the route
  value "review" into `status` made the queue render nothing.

**Three plants, and two of them failed the first time.** A field read off
a possibly-null row passed, because the fixture had no donor without a
board seat. An embed treated as an array passed, because the assertion
checked only the page title and the row degraded to "Unknown athlete"
rather than throwing. Both were gaps in the harness, not in the code, and
both are fixed: the fixture gained the missing row and the assertion now
checks the row rather than the heading. A plant that does not fail is the
only way to find out that a test was never testing anything.

## 2026-09-18: the server actions are executed by a test, and vitest went to 5

**Decision.** `src/laws/actionRun.test.ts` runs the server actions against
the same fake client the page harness uses, now extended to record every
write. The fifteen form screens joined the render harness at the same
time, and nothing in `src/app` is exempt from it any more.

**Reason.** The actions were the largest untested surface in the repo.
What was tested is the pure validation module each one calls, which is
the easy half. The untested half is the glue, and the glue is where the
dangerous mistakes live: the authorization check, the org stamp on the
row, the cross-org guard on a foreign key, the error branch.

A missing `org_id` on an insert is not a crash. It is a row in the wrong
org that reads back as missing data weeks later, and nothing in the type
system has an opinion about it.

**Six laws, each planted and watched to fail:** a created row carries its
org; a member cannot write; a module-gated action checks the gate; a
foreign key from another org is refused; an update is scoped to the org
and not just the id; the error branch reports rather than redirecting.
Plus one on `revalidatePath`, because forgetting it produces the most
confusing bug a form can have: it saved, and the screen says it did not.

**One test was passing for the wrong reason and the plant is what found
it.** The cross-org guard test used `"foreign-athlete"` as an id. The
form parser rejects a malformed UUID before the guard is ever reached, so
removing the guard entirely did not fail the test. It uses real UUIDs
now, and asserts the guard's own message rather than merely that some
error came back.

**The fake gained a `boards` embed** because a form screen asked for one
and the fake threw by name rather than returning an empty object. That is
the behaviour it was built for, working.

**vitest 2 to 5.** `npm audit` reported 5 vulnerabilities including one
critical, all in vite and vitest, both dev-only and never shipped. The
fix needed a major bump. All 585 tests, the build, the RLS suite and the
prototype audit pass on the new version unchanged. `npm audit` now
reports zero.

**Consequence worth noting.** The render harness has no exemptions left.
The forms were excluded on the grounds that "a render proves nothing
about a form that has to be posted", which was true of the posting and
false of everything else: a form that throws while listing the athletes
to choose from never gets as far as being posted.

## 2026-09-19: membership helpers move to an unexposed schema

**Decision.** `_member_org_ids()` and `_staff_org_ids()` move from
`public` to a new `private` schema (migration 0015), and every policy is
rewritten to call them there.

**Reason.** PostgREST publishes every function in an exposed schema as an
RPC endpoint. In `public`, both helpers were callable over HTTP at
`/rest/v1/rpc/_member_org_ids` by anon and by any signed-in user, and
both are SECURITY DEFINER. Found by Supabase's own security advisor the
first time the migrations were applied to a real project, which is a
class of finding local Postgres cannot produce because there is no
PostgREST in front of it.

**Alternative considered and rejected.** Revoking EXECUTE. A policy's
USING clause is evaluated as the querying role, so a role without EXECUTE
cannot be checked against a policy that calls the function: every
org-scoped read would fail with a permission error instead of returning
no rows. Verified rather than assumed.

**Consequences.** The 78 affected policies are rewritten programmatically
from the catalog rather than from a hand-written list, because they were
written across three migrations in three shapes and a hand list silently
misses one. The migration raises if it rewrites fewer than 40.
`scripts/rls_test.sql` now asserts no `%_org_ids` function remains in
`public` and no policy references one; skipping 0015 makes it fail.

**What this says about the verification stack.** Six layers of local
checking could not have found this. A real project is now the seventh.

## 2026-09-19: the first real deployment, and what it found

**Decision.** The code lives at `github.com/davefisher813/bridge-app`
on `main`, production is the Vercel project `commit-app`, and Vercel
Authentication is off. dave@bffsa.org signs in with a password set
directly in the database, because the sign-in screen was email and
password while every document said magic link.

**Reason.** The GitHub integration available to the session could push
to `bridge-app` and could not create a repository, so the existing empty
repo was used with the real history force-pushed over its one README
commit. Renaming a repo later is one field with redirects, and Vercel
tracks the repo by id, so the name did not need deciding to ship.

**Consequences.** An audit of the whole app against the live project
followed and produced the four changes below in one sitting. The
handoff document written for a session on Dave's machine was deleted;
docs/SETUP_CHECKLIST.md now carries the three dashboard settings only
Dave can set.

## 2026-09-19: every foreign key is indexed, and auth is evaluated once

**Decision.** Migration 0016 indexes the nineteen foreign keys Supabase's
performance advisor listed as uncovered, most of them `org_id`, and
rewrites the seven policies that called `auth.uid()` or `auth.role()`
bare to call them in a subselect. A schema law now fails if any column
declared with `references` is not the leading column of an index.

**Reason.** Every page filters by `org_id` and every RLS policy checks
it; with no index that is a sequential scan per query and another per
policy evaluation. Bare `auth.uid()` in a policy is re-evaluated per
row. Neither shows on two orgs and zero athletes, which is exactly why
it needed a law rather than a memory.

## 2026-09-19: documents go through Storage, never through the action body

**Decision.** The browser uploads each file to a private `documents`
bucket under `<org id>/<request id>/<n>-<name>` and hands the server
action a `StoredRecord` (an `IngestedRecord` with the bytes replaced by
the path). The action reads the bytes back with the caller's own client
and runs the same acceptance checks on what arrived. The row records
`storage_paths`. A law forbids any exported action from accepting an
`IngestedRecord` or a `base64` field.

**Reason.** Next caps a server action's request body at 1MB. The app's
own document limit is 4MB, and base64 adds a third. Every real scanned
transcript would have failed on the way in, and the harness could not
see it because the fake client never crosses HTTP. The original file was
also discarded after extraction, which is the one thing a coordinator
wants back the day an extraction is questioned.

**Alternative considered and rejected.** Raising `bodySizeLimit`. It
moves the ceiling rather than removing it, still discards the original,
and still routes megabytes through a serverless function invocation.

**Consequences.** The bucket's policies key off the first path segment
the way every table policy keys off `org_id`, and the RLS suite gained a
storage stub so they are exercised as a non-superuser: staff write inside
their org, members read, nobody else sees anything. The fake client
gained `storage.from().download()` and `.upload()`.

## 2026-09-19: profile rows follow auth.users

**Decision.** A trigger on `auth.users` (insert, and update of email)
creates and maintains the matching `public.users` row, reading a name
from `raw_user_meta_data.full_name`. Existing auth rows were backfilled.

**Reason.** `public.users` was a mirror nothing wrote to. The one row in
it was typed by hand. Any account created by an invitation or the
dashboard would have had no profile row, `org_members`' foreign key
would have refused it, and `getCurrentUser()` would have shown a blank
name.

## 2026-09-19: membership is written by the service role, behind requireOwner

**Decision.** `inviteMember`, `changeMemberRole` and `removeMember` are
owner-only server actions that write `org_members` through the admin
client. An org can never be left without an owner: the only owner
cannot be demoted or removed, including by themselves. Without the
service role key each action returns a message saying so. An existing
account is added directly; a new address gets Supabase's invitation
email. Magic link is the default way in for everyone invited;
`sendMagicLink` runs with account creation off so the form never
creates a user and never confirms which addresses exist. `/auth/callback`
accepts both a `token_hash` and a PKCE `code`, and only ever lands on a
path of this site.

**Reason.** `org_members` deliberately has no write policy (2026-09-17):
a row there grants everything and carries its own role. The gate is the
owner check in the action and the hand is the service role, which is the
shape that entry already prescribed. Token hash over PKCE because a link
tapped in Mail on an iPhone opens Safari, not the installed app that
asked for it, and PKCE needs them to be the same browser.

**Consequences.** The screens (members list, invite, the magic link
sign-in form) are drawn in a preview and wait on Dave, per the
visual-preview rule. The password stays as a fallback for the one
account that has one. Three Supabase dashboard settings are owed by
Dave and listed in docs/SETUP_CHECKLIST.md.

## 2026-09-19: the screens around the pages, and icons from the tokens

**Decision.** `error.tsx`, `not-found.tsx` and `loading.tsx` exist at the
root and inside the org chrome. The root layout exports viewport and
Apple web app metadata; `manifest.ts`, `icon.tsx` and `apple-icon.tsx`
are generated at build. The few server files that need a literal colour
read it out of `globals.css` through `src/lib/theme/cssTokens.ts` rather
than repeating the hex.

**Reason.** A thrown error was Next's white default and a slow query a
blank screen, which on a phone reads as the app having died. Add to Home
Screen with no manifest or icon installs a generic Safari tile. The
no-raw-hex law exists so a colour has one source; reading the stylesheet
keeps it that way for the two places CSS variables cannot reach.

## 2026-09-19: previews carry options, not one direction

**Decision.** Every screen preview from now on is a small catalog:
where a real choice exists (a layout, a control, a wording), the artifact
shows two or three rendered options and Dave selects inside the page.
Written into CLAUDE.md under the preview rule.

**Reason.** The members preview showed one direction with a list of
"decisions baked in". Dave approved it and corrected the format in the
same breath: "Always send previews I can select w options." The catalog
rule already said this for the styling contract; it now applies to every
preview.

**Consequences.** The members screens, invite, one-person view and the
magic link sign-in were built as approved. Two things the preview could
not show were decided in code and are worth knowing: "invited" means the
person has never signed in, read off a mirror of `auth.users.last_sign_in_at`
kept by the profile trigger (migration 0018); and members of an org can
now read each other's profile rows, which the list needs and which
`users_self` alone forbade.

## 2026-09-19: the clean slate

**Decision.** Every screen is rebuilt on a strict kit
(`src/components/kit/`) with the scale Dave selected in the audit
artifact: four text sizes (13/16/20/28), one spacing step (12/16/24),
one radius (12px), paper surfaces with no border, filled 16px inputs, a
fixed tab bar, and a theme that follows the phone. Sign-in leads with
email and password on one screen; the magic link sits behind a link.
`tailwind.config.ts` replaces the theme rather than extending it, so a
class outside the scale does not exist. Five laws in
`src/laws/kitLaws.test.ts` keep a page from styling anything itself.
The engine, the schema, the actions and the tests are untouched. The
catalog of 2026-09-15 and `src/components/catalog.tsx` are gone.

**Reason.** Dave, after a day on the deployed app: "The app is extremely
buggy. Screens slide all over the place, typing is glitchy, cursors are
no good, visuals are not uniform, borders and spacing clearly have not
been established... I want to work from a super clean slate this time."
The audit found the causes rather than the symptoms: 15px inputs make
Safari zoom on focus and not always zoom back (the "glitchy typing"), a
sticky tab bar rides Safari's own bar (the "sliding"), and fourteen text
sizes, seven radii and seventeen paddings across 53 screens with no
shared field or row component (the "not uniform"). A styling contract
that pages were trusted to follow had not held; a kit that pages cannot
step outside of is the version that does.

**Alternatives.** Fix the three iOS bugs and leave the screens. That
would have cleared the symptoms he named and left the cause, and he
asked for the slate. Add a kit alongside the catalog and migrate
screen by screen. That leaves two vocabularies in the app for months,
which is the drift this exists to end.

**Consequences.** Two kit choices were forced by the audit rather than
picked: text links, quiet and destructive buttons and field errors use
the AA-safe `text-tint-*-on` tokens because the raw accent is 3.23:1 on
the light page, and the avatar is one flat indigo because white on the
old blue-to-indigo gradient was 3.65:1 at its blue corner. The stat
tile has no sub-line and a row has two lines, so a few captions moved
into the meta line or a note beside it. Dave does his page-by-page
audit against the deployed result, not against the artifact.

## 2026-09-19: the preview is the app, rendered

**Decision.** `scripts/build_previews.sh` no longer runs six hand-written
Python generators and a 2,700 line prototype. The preview is every page
in `src/testing/pages.ts`, the list the render law executes, rendered
by the page code on the fixture with the app's compiled stylesheet into
one tappable file (`scripts/preview/build_app_preview.ts`).
`scripts/audit_preview.mjs` inspects what a browser computed on every
screen in both themes. The test bench stays: it runs the shipped engine
modules, which no render can.

**Reason.** The generators were a second implementation of every screen.
They drifted from the app three times in one sitting even after they
were taught to parse the colour maps, because the markup itself was
still a copy, and rebuilding 8,000 lines of copies onto the new kit
would have produced a fourth drift by the first edit. A preview that IS
the app cannot disagree with it.

**Consequences.** The preview shows fixture data and does not post
forms. What the prototype could do that this cannot, change an input
and watch a number move, the bench does with the real modules. A screen
that only renders in a state the fixture does not carry needs a fixture
row, which is the same thing the render law already requires.

## 2026-09-20: a save lands on the record, and the app runs beside its database

**Decision.** Creating an athlete, target, donor, campaign or board opens
the record that was just made; editing one returns to it; recording a
gift or a pledge lands on that list. Every insert selects its new id
back for this. Vercel functions run in `pdx1`, the region Supabase's
`us-west-2` database lives in (`vercel.json`). `createClient`,
`getOrgBySlug` and the auth check are wrapped in React `cache()` so the
layout, the page and its loaders share one client and one lookup per
request. `overflow-wrap: anywhere` on the body lets a word wider than
the phone wrap. The audit now checks every link against the routes the
app has, every form for an action and a submit, and every element at
390 and 375 wide for text painting past its box.

**Reason.** Dave, on the deployed app: screens take forever to load,
text bleeds out of the screen, buttons and back links do not land where
they should. The load time was five serial round trips from Virginia to
Oregon before a page read a row of its own: the layout's org lookup,
the page's repeat of it, the auth call, the membership row, then data.
The bleed was an invited person's address as a row title, and a stat
row three tiles wide at 375. A form that sent someone back to a list
made them find what they had just typed.

**Consequences.** The fixture carries an invited member with no name
and a long address so the spill check has something to catch, and the
planted-bug run proved it does. The kit's `Stat` has 12px sides. The
catalog Dave selects from (published the same day) decides the rest of
the flow rules: delete confirmation, the back arrow, module-off rows.

## 2026-09-20: the kit catalog, twenty-five picks

**Decision.** Dave went through the kit catalog artifact (twenty-five
decisions, each rendered two or three ways with the app's stylesheet)
and picked. Eleven change the app: hairline borders on every paper
surface, dark paper lifted to #202024, the first fact of a meta line in
ink, outlined secondary and destructive buttons, a 44px accent disc for
the add action in a header, the next action inside an empty state, no
explanatory sentence under a screen title (a factual line stays),
field examples as hints below instead of placeholders, a confirm sheet
before a delete, stat labels in sentence case, and a 672px column on a
laptop. Fourteen confirm what the app already did. The full table is in
docs/STYLING_CATALOG.md.

**Reason.** "There's still no borders on the pages... it just looks
very elementary." A catalog of rendered options is how this project
decides looks (CLAUDE.md), and the picks were read back from the
artifact's store rather than typed.

**Consequences.** The first round of picks never reached the store
because the page wrote with update() to a document that did not exist;
the page now writes with set() and pushes phone-saved picks up on open.
The pill law exempts the kit's AddButton by its 44px size. Explanatory
ledes were removed from the pages rather than hidden, so the strings
are gone.

## 2026-09-20: the app itself is what gets looked at, not a render of it

**Decision.** `FIXTURE_MODE=1` builds the real Next app with exactly two
modules swapped, `@/lib/supabase/server` and `@/lib/supabase/middleware`,
for the fixture (`src/testing/fixtureServer.ts`, `fixtureMiddleware.ts`)
via `next.config.ts` aliases. `scripts/live/drive.mjs` then opens every
route in `src/testing/pages.ts` in Chromium at 320, 375 and 390 wide,
light and dark, and measures: page scroll width, every element's right
edge, text wider than its box, and any word whose client rects sit on
two lines. The preview embeds Inter as a data URI and its audit now runs
at 320 and checks for broken words too.

**Reason.** Dave, on his phone: "shit is literally off the fucking
screens", after a review that had found nothing. The preview was the
real page code but not the real font: it fell back to the system face,
which is narrower on the machine the audit runs on, so an overflow Inter
causes never showed. And the fixture was short: the real Bridge org name
is 38 characters and Dave's one athlete is a transfer, neither of which
the fixture had.

**Consequences.** The fixture carries the long org name and a transfer
athlete shaped like Dave's, with four page entries for them. The kit
changed where the check bit: a row's trailing slot is capped at half the
row and may wrap (a nowrap "Awaiting decision" had squeezed a title to
one pixel), a stat tile keeps its figure on one line and the row wraps
instead (a 96px basis), a row's meta clamps to two lines instead of one,
and the journey stepper runs to the panel's edges. Vercel never sets
`FIXTURE_MODE`. WebKit cannot be installed here, so iOS-only control
rendering stays unverified.

## 2026-09-20: the org's mark, and the app is Bridge's until it has a name

**Decision.** `orgs.branding.logo` (a path under /public or an https
URL to a white shape on a transparent PNG) is the org's mark. The kit's
`OrgMark` draws it: inverted to ink in the light theme, white in the
dark one, so one file serves both. It sits beside the org name in the
chrome and on the org chooser. The sign-in screen and the app icons
carry Bridge's mark and lockup outright, because the app already calls
itself BFFSA; when the platform has a name of its own, `login/page.tsx`
and `icon.tsx` are the two places that change.

**Reason.** "Put our logo." Dave sent the mark and the lockup as white
on black JPEGs; they were cut to transparent PNGs in a browser canvas
(`public/logos/`). The column already existed since 0001 for exactly
this; migration 0019 is the first row to use it.

**Consequences.** The body pads by the top safe-area inset (the same
change fixed the org name sitting behind the iPhone status bar in the
installed app). Elite Squad has no mark on file and shows its name
alone. The preview inlines the PNGs so the one file still carries them.
Same day, Dave: "use the word mark for the logo and words, get rid of
that default title," then "make it small in the upper right hand
corner across from good morning, put it there on all pages."
`orgs.branding.lockup` is the wordmark; migration 0020 sets Bridge's.
It sits small and out of the flow in the top right corner of every org
screen, so the screen title shares its line rather than sitting under
it, and the org name survives for screen readers only. `Screen` keeps
that corner clear: the title reserves it, and a header action (the add
disc, an Edit link) drops below the mark instead of colliding with it.

## 2026-09-20: no viewport-fit=cover

**Decision.** The viewport drops `viewport-fit=cover`. iOS lays the
installed app out below the status bar and fills that strip with
`themeColor` instead. The body keeps `padding-top:
env(safe-area-inset-top)` as a guard, which now measures zero here.

**Reason.** Dave's screenshot: the screen title and the wordmark sat on
top of the clock and the signal icons in the home-screen app. With
cover, iOS draws the page under the status bar, and with the status bar
style left at `default` it reports a zero safe-area inset, so the
padding that was supposed to clear it measured nothing. The other way
out, `black-translucent`, forces white status bar text, which is
unreadable on the light theme.

**Consequences.** `env(safe-area-inset-bottom)` is zero too, so
`pb-safe` and `pb-bar` now pad by the tab bar's height alone; iOS keeps
the viewport clear of the home indicator itself. Nothing in the layout
changes in a browser.

## 2026-09-20: matching and metrics, forty picks

**Decision.** Dave went through the Matching and Metrics catalog and
answered all forty decisions. docs/MATCHING_CONTRACT.md is the result.
The shape: a dated metrics log with sources that set confidence, staff
grades on the 20 to 80 scale blended into the athletic score by position
group, matches stored per athlete and school and recomputed only when an
input changes, a Program Tier on the school, a family budget and net
cost driving a money-first default preset, an athlete goal that shifts
the blend, positional need per org, offers and visits shown but never
scored, CSV import into a shared school table with a private per-org
overlay.

**Reason.** "I don't see the school matching feature or anywhere to log
metrics. It was the most important function in the app." Neither had
been built; the engine was ported without the screens that feed it or
run it. And the old site's version "drained API usage like crazy, data
never stored, we had to always rerun the matches", which is why storage
and no outside calls are hard rules in the contract.

**Consequences.** Three numbers in the contract are interpretations of
his words rather than picks (the preset weights, the goal shift, the
grade blend) and are marked as such; all of them live in
`src/lib/fit/contract.ts`. Matching lands in phases: data model and
engine first, the metrics log, then matching screens, then the CSV
import, each behind the laws and the preview.

## 2026-09-20: grey only where it means something

**Decision.** After the matching screens shipped Dave said "let's make
sure all the visual rules stay intact and let's keep all grey subject to
need only and minimal." The grey roles (target, neutral, low) are now
reserved for a status: the Target stage, a seat status with no colour,
a low score, an empty state, a section whose point is absence (Not
Counted, Not Carrying a Commitment). Every other section and row takes
the role for what it is. A neutral stat prints in ink.

**Reason.** The new screens had leaned on role="target" for anything
about matching, and on the neutral default for reference and settings
rows, so the Matches section, the Ranked list, the preset and the
positions of need all read grey next to a board where grey means "not
in contact yet".

**Consequences.** A law in `src/laws/kitLaws.test.ts` lists the four
literal grey roles that remain, each with its reason, and fails on any
new one. docs/STYLING_CATALOG.md carries the rule.


## 2026-09-21: the family role is a fourth tier, not a narrower member

**Decision.** A student or parent signs in as `family`, a new value of
`org_role`, and is linked to the athletes they may see through
`athlete_guardians` (one row per person per athlete). The RLS helper
every read policy hangs on, `private._member_org_ids()`, excludes the
family role from here on; athlete-keyed tables get an `or athlete_id in
family athletes` clause instead. A family member writes nothing. A role
is never changed to or from family through the members screen: it is a
remove and a fresh invite, which carries the athlete.

**Reason.** Dave, in the matching catalog: "Of course the students see
this. They need the same access to their own personal data." A member
reads the whole org, so narrowing that role would have meant a
per-table exception list that grows with every new table and fails
open when someone forgets one. Excluding the role from the shared
helper fails closed: a table added tomorrow with the standard
`_read` policy shows a family nothing until somebody decides it should.

**Alternatives.** An `athlete_id` column on `org_members` (one athlete
per login, no siblings, no second parent). A separate `families` table
with its own sign-in (a second auth model to secure). Both rejected.

**Consequences.** Migrations 0022 (the enum value alone, because
Postgres cannot use a new enum value in the transaction that added it)
and 0023. A trigger keeps a guardian row inside one org. The RLS suite
seeds a family member and asserts what they see and cannot see, and
fails when the exclusion is removed. The screens wait on the Family
Access catalog.

## 2026-09-21: what a family sees, twelve picks

**Decision.** From the Family Access catalog, tapped by Dave: the
athlete and each parent get their own login (never a shared household
login); one login can be linked to more than one athlete; the athlete's
page is home, with a picker only when there is more than one; three
tabs, Athlete, Colleges, More; every match shows score, tag, the four
dimensions and every reason; Colleges shows each school's status and
score plus visits, and never staff calls, notes or the coach's contact;
their own documents are listed read only, no upload; a family edits
nothing, not even the goal and budget; More lists the owner and staff
with emails; the role is called Family; staff invite a family from the
athlete's page. His answers to the two questions: nothing on the org
side is ever visible to a family, and the athlete gets access first,
then a parent or legal guardian.

**Reason.** "Of course the students see this. They need the same access
to their own personal data." Read only follows his earlier pick that
metrics are logged by staff only; the same line holds for the rest of
the record. Calls and notes stay with staff because they are written
for staff; visits are shown because the family is usually the one
driving.

**Consequences.** The family screens live under `/org/[slug]/family`
with their own tab bar; the athlete screens both roles share (the
eligibility set, the transcript, the metrics log) are the roster's
pages served under `/family`, building every link from
`athleteHome()`. Migration 0024 opens the two reads the picks needed.
The render law proves the boundary from the app side, the RLS suite
from the database side. Invite Family on the athlete's page is the one
pick not yet built; the invite is under Members with an athlete picker
until it is.

## 2026-09-21: the mark alone in the corner, and the screen starts under it

**Decision.** The top right corner carries the org's mark
(`orgs.branding.logo`) only, never the lockup, and every screen with no
back link starts one working step below it: the title, the add disc,
an Edit link, all on their own line under the mark. A screen with a
back link keeps the back link level with the mark, since it is small,
and the title follows as before.

**Reason.** Dave, from his phone on Today and Athletes: "Just the logo
in the corner no word mark and drop all content under it down. It's
way too cluttered at the top." The lockup beside a 28px title was two
wordmarks fighting on one line.

**Consequences.** `Chrome` renders `logo` and ignores `lockup`; the
lockup stays on the org record and on the sign-in screen. `Screen`
drops the corner reservation (`pr-20`) and the action's drop
(`mt-6`) and adds `mt-12` above the title block when there is no back
link. This replaces the 2026-09-20 "across from good morning"
arrangement.

## 2026-09-21: no pink, the danger hue is the red

**Decision.** The danger axis (destructive buttons, the Conflict tag,
the failed document, form errors) takes the same red as the primary
action. systemPink leaves the palette in use.

**Reason.** Dave, on the More screen: "Get rid of the pink and use the
red we selected." The pink Recalculate and Sign Out beside a red Add
disc read as two brands.

**Consequences.** `scripts/gen_tokens.py` maps danger to red; the
generated pairs in globals.css and the two `--danger` aliases follow;
the status glyph and dot for danger are systemRed. Nothing else names
pink. A destructive button stays outlined, not filled, which is the
remaining difference from Add.

## 2026-09-21: Doc AI reads for real, with a ledger and a cap

**Decision.** The real `ModelCaller` lives at
`src/lib/ai/anthropicCaller.ts`, on the official Anthropic SDK, outside
`src/lib/docai`. Triage runs on Haiku 4.5 and extraction on Opus 5.
Every call's tokens and list-price cost land in `docai_usage`; each org
carries a monthly cap in cents (`orgs.docai_budget_cents`, $20 by
default), set by an owner under More, and an upload is refused before
it starts once the calendar month's ledger reaches the cap. The action
chooses the real caller when `ANTHROPIC_API_KEY` is set and the stub
otherwise.

**Reason.** Bridge's original Doc AI "drained API usage like crazy" and
kept its budget in one browser's localStorage. A server-side ledger per
org is the multi-tenant answer, and a cap that stops the upload before
the model is called is the only cap that actually bounds the bill.
Keeping the SDK out of `src/lib/docai` preserves the walled module: the
pipeline still runs in the test bench and under vitest with a scripted
model.

**Alternatives.** An SDK call inside the pipeline (rejected: breaks the
wall). A daily cap like the original (rejected: a month is what the
bill is). Streaming responses (unneeded: a few thousand tokens of JSON).
The `fallbacks` beta for refusals (left off: a refused transcript should
surface as a failed document for a person to look at, not be retried on
another model unseen).

**Consequences.** Migration 0025. `max_tokens` is floored at 16,000 so
thinking on the current models never truncates the JSON. The caller's
unit tests run on a fake client; the action laws prove the ledger row,
the cap, the month boundary and the zero-means-off rule on the fixture.
Dave owes the key on Vercel; until then reading stays simulated and
labelled.

## 2026-09-21: the review of the day's work, and what it changed

**Decision.** An independent review of everything shipped today (the
family role and its screens, the corner, the red, the real Doc AI
caller) found nine things; six were bugs and were fixed the same hour,
with a law or an RLS assertion for each.

- A family link now dies with the membership (migration 0026: the
  helper joins org_members), and removing a member deletes their links.
  Before, a removed parent's account could still read the athlete
  through the API.
- Staff rows open to a family per org, as (org, person) pairs, never by
  a person's role in some other org.
- A family member can be invited for a second athlete: the link is
  added rather than the email refused. A parent with two kids was the
  case the fixture named and the invite could not produce.
- A ledger write that fails now fails the reading: the document is
  filed as failed with the reason, rather than the spend vanishing and
  the cap never filling.
- Cost is priced on the model that was asked for, with dated snapshot
  ids matched by prefix, so a Sonnet or Haiku call is never charged at
  the Opus rate.
- The month's spend is read with a date filter through the index the
  migration created, not the whole ledger summed in JavaScript.

Also: the budget is whole dollars only, a discarded document reads
"Set aside by staff" to a family, `Chrome` no longer carries a lockup it
does not render, and the two pages that read a document declare a
300-second function limit so a real model call is not cut off by the
platform default.

**Reason.** Dave: "fully proof your work." A same-day review by a
reader who did not write the code is the cheapest proof there is.

**Consequences.** Migration 0026 applied to the live project. The RLS
suite is at 125 assertions.

## 2026-09-21: every document type applies, and an award letter is the financial truth

**Decision.** Test scores, offer letters, award letters and
recommendation letters apply to the record, not only transcripts. An
award letter's net cost replaces the financial estimate for that
athlete at that school; a loan never reduces net cost. A letter naming
a school not on file applies nothing rather than guessing a school. A
FAFSA or EFC report is kept on file and changes nothing.

**Reason.** Four of the five document types extracted and stopped: the
reading was done and nothing on the record moved, which is the half of
Doc AI that Dave would actually notice. Money is "arguably the biggest
driving factor" (Dave, matching catalog), and a school's own award
letter is the best number there is for it.

**Alternatives.** Storing the award on the athlete (rejected: it is
about one school). Matching schools loosely by first word (rejected:
"State" would land on the wrong campus). Applying offers without a
matching school row by creating one (rejected: schools are shared
reference data, entered on purpose).

**Consequences.** `src/lib/data/applyExtraction.ts`, migration 0027,
`KnownAid` on `scoreFit`, the contract's financial section extended,
the bench checks it, and `applied_changes` carries the target, the
detail fields and the contact so discard can put each back.

## 2026-09-21: the athlete form follows the sport

**Decision.** Sport is a picker of the sports the engine knows
(Baseball, Softball, Basketball, Soccer, Football, Volleyball,
Lacrosse; a record with any other word keeps it as its own option).
The IQ grade is named for the sport (Soccer IQ, Basketball IQ) and
"Game IQ" for a sport the engine does not know. The position hint lists
that sport's positions. One `normalizeSport()` in the contract serves
the form, the metrics list and the athletic score.

**Reason.** Dave, from the Add Athlete screen: "I selected soccer and
it has baseball stuff." The label was a constant and the sport was a
free text field with a baseball example.

**Consequences.** `SPORTS`, `sportSpec()`, `gradeLabel()` and
`normalizeSport()` in `src/lib/fit/contract.ts`; the metrics and
position group lookups normalize through it, so "Boys Soccer" and
"Soccer" score the same. A law covers the label, the spellings and
that a soccer athlete is never asked for a fastball.

## 2026-09-21: metrics while the profile is built, and metrics reports read by Doc AI

**Decision.** The Add Athlete form carries a First Metrics section:
the sport's metrics (the position's first), one measured-on date, one
source, each number saved as a dated entry in the log at the same time
as the athlete. Doc AI gains a sixth document type, Metrics Report: a
showcase profile, an event results sheet or a dashboard screenshot is
read into the same log with the date and the source the report names.
Both write exactly the rows the Metrics screen logs by hand.

**Reason.** Dave: "when building the athlete's profile, I should be
able to log metrics. As of now I can only add them after the profile
is built. Make sure doc AI is wired to add metrics properly and
seamlessly when someone uploads them." The log was the right store
(catalog pick, 2026-09-20); it just had one door.

**Alternatives.** A metrics column on the athlete (rejected: the log is
what makes "best verified, else most recent" possible). Reading video
(still not built; the film type now points at the metrics report).

**Consequences.** `parseFirstMetrics()` in the athlete validation, the
create action logs then rescores; `metricsReportSchema`, a prompt that
lists the engine's own keys and units, a stub case, and
`applyMetricsReport()` with the ids recorded for discard. A metric key
the engine does not know is refused at extraction and dropped on apply.

## 2026-09-21: Doc AI hardened against errors and misreads

**Decision.** The document pipeline is strict about meaning and
lenient about shape, checks what a schema cannot after validation,
shows every doubt on the document, and makes every state change
happen once. Specifically: a lenient value layer under every schema
field; a plausibility pass (metric ranges, test ranges, dates) that
drops the unusable and holds the doubtful; a What It Flagged section
on the document screen; the name on the page outranking a pinned
athlete; one triage on the detect path and a stop on a failed model
call; claims on apply and discard; a crash guard around the reading;
transcript applies rescoring matches; the stub returning every
category's real shape.

**Reason.** Dave: "deep deep dive into the logic and functionality of
the doc ai. Make it bulletproof from errors and bugs and misreads."
The audit found that four of six stub payloads failed their own
schemas, a quoted number or a slashed date lost a whole transcript,
the detect path paid for triage twice, a triage call failure was
swallowed and followed by a paid extraction, warnings were stored and
never shown, a pinned upload auto-applied another student's transcript
onto the pinned athlete, two taps on Apply logged every metric twice,
a throw mid-reading left a row at processing forever, and a
transcript's GPA change never rescored the matches.

**Alternatives.** Coercing every string to a number (rejected: a
course grade of "85" must stay a string). Refusing the whole document
on one implausible metric (rejected: the rest of the sheet is fine and
the human sees what was dropped). Correcting a slipped decimal point
automatically (rejected: the fix is a human reading the page, not the
engine guessing which digit moved).

**Consequences.** `src/lib/docai/lenient.ts`, `plausibility.ts`, a
walked-brace `parseModelJson`, `EXTRACTION_RULES` on every prompt,
`temperature: 0` on the real caller, and the fake Supabase client now
updates rows in place so a conditional claim can be tested. 52 new
tests across the lenient layer, the pipeline guards, the stub and the
document actions.

## 2026-09-21: Doc AI, the second pass

**Decision.** Walk every scenario from the phone to the row and close
each gap: camera photos (HEIC not listed so iOS converts, photos scaled
to 2000px, a 10MB cap on both sides), the same file twice (a content
hash on the document, refused unless the first copy was discarded),
what the API's errors mean (translated to what to do, with a per-call
timeout inside the function's limit), a reading killed mid-way (shown
as stuck after ten minutes, discardable), a college or middle school
transcript (kept by its level), a metric from the wrong sport (left
out and named), a wrapped model answer, per-year award amounts, one
best value per metric, and instructions printed on a page treated as
content.

**Reason.** Dave: "think through every scenario and bulletproof it as
best as you can." Two of these would have hit him on day one: every
camera photo from an iPhone was refused because the uploader asked for
HEIC, and a four page scanner PDF did not fit the old cap.

**Alternatives.** Decoding HEIC on the server (rejected: iOS converts
for free when not asked for HEIC, and no decoder is wired). Reading
the whole multi-student sheet (deferred: it is a real Elite Squad
scenario, but a feature, not a hardening).

**Consequences.** Migration 0029, `MAX_IMAGE_EDGE`, `explainApiError`,
`documentState.ts`, a `level` on the transcript schema, and 14 more
tests. The ingest browser test still passes 18/18 in real Chromium.

## 2026-09-21: an Academics First preset

**Decision.** A fourth scoring preset, Academics First, weighted 50 /
30 / 20 (academic / athletic / financial), the mirror of Baseball
First. Migration 0030 widens the check constraint. Money First stays
the default.

**Reason.** Dave, looking at the preset picker on More: "This should
have academics first as well." The matching contract is locked to his
picks, and this is one of his picks, added to the table there.

**Consequences.** `PRESETS` in `src/lib/fit/contract.ts`, the table in
docs/MATCHING_CONTRACT.md, and a law that each named preset leads with
what it is named for and that the presets the app offers are the ones
the database accepts.

## 2026-09-21: the third preset is labelled Sport First

**Decision.** The preset stored as `baseball_first` is labelled Sport
First everywhere a person sees it. The key does not change.

**Reason.** Bridge is baseball; the platform is not. A soccer org's
More screen offering "Baseball First" is wrong on its face. Dave's pick
from three (Sport First, follow the org's sport, keep it).

**Alternatives.** Following the org's sport (rejected for now: an org
does not carry one sport, its athletes do). Renaming the key
(rejected: a data migration for a label).

## 2026-09-21: what a board member sees, ten picks

**Decision.** From the Board Access catalog, tapped by Dave: home is
the program first, then their seat; the tabs are Home, Program, Giving
and More, and an org without the fundraising module drops Giving;
athletes appear as names with a stage (Committed, Offers, Targeting)
and never a grade, a score or a record to open; each athlete's schools
appear with their stage and never the calls, notes, visits or the
coach's contact; fundraising is the year against budget and the
campaigns, never a donor's name; their own seat shows the whole
give/get account with every gift credited to it; the rest of the board
appears as a total without names; a member changes nothing; More lists
who to ask and the way out. His answers: nothing is missing from what
they must never see, and all four board members and their friends and
family try it first.

**Reason.** "Did you set this up for student and board access /
versions?" The honest answer was that a Board login saw everything
staff saw, and Dave picked a version built for them. The privacy
picks (no grades, no donor names, no notes) are the ones that decided
the database side: a member's own token could read every row, so the
screens alone would not have kept the promise.

**Alternatives.** Keeping the read-only staff view and verifying it
(offered, not picked). Reading only summaries in the app while leaving
the rows readable (rejected: the anon key ships to the browser).
Computing give/get in SQL (rejected: two implementations of one number;
the function ships the rows with names stripped and the app's own
arithmetic runs on them).

**Consequences.** Migration 0031 (applied live): `_member_org_ids()`
is owner and staff only, `_observer_org_ids()` and
`_observer_staff_rows()` for members, and three SECURITY DEFINER
functions. Five screens under `/member`, `requireMember()`, a member
tab bar, `src/lib/data/member.ts`, `SeatCard`, a fake `rpc()` mirrored
in `fakeRpc.ts`, the fixture chair's seat linked to the member login,
five page entries and a render law for the boundary. The recruiting
board is labelled Targets everywhere a person sees it (Dave: "board
isn't a great name. Most won't get what that means"); the route stays
/board.

## 2026-09-22: staff may invite a family, and only a family

**Decision.** `inviteMember` is behind `requireRole(STAFF_ROLES)`
rather than `requireOwner()`, and refuses any role but `family` unless
the caller is an owner. Invite Family lives on the athlete's page with
the athlete pinned, asks the relationship (parent, guardian, the
athlete themselves, other), and returns to the athlete rather than to
Members.

**Reason.** Dave picked the athlete's page as the place to invite a
family from, and a coordinator adding a parent is the everyday case;
routing it through an owner makes the owner a bottleneck on the one
invite that happens most. Who somebody is to the athlete is worth
recording at the moment it is known.

**Alternatives.** Keeping the owner gate and putting a link on the
athlete's page that lands on the Members form (rejected: the athlete
would have to be picked again, and the owner is still the bottleneck).
A separate action for family invites (rejected: two implementations of
one flow; the role check is one line).

**Consequences.** `relationship` on `athlete_guardians` is written
where it was always null. `returnTo` is read from the form and refused
unless it starts with this org's path, so the redirect cannot be
pointed off the app. Three action laws: staff may invite a family and
the relationship lands, staff may not invite staff, a foreign return
path is ignored.

## 2026-09-22: a board seat points at one sign-in, linked by staff

**Decision.** A seat's page links or unlinks a sign-in.
`board_members.user_id` may only name an owner, staff or member of the
same org (never a family login), and one sign-in holds at most one seat
in an org.

**Reason.** Migration 0031 gave a member their own Giving screen, and
`member_giving()` decides whose seat is whose by
`board_members.user_id = auth.uid()`. Nothing in the app ever set that
column, so the feature shipped with no way to turn it on. A second seat
for the same person would show them one and hide the other.

**Alternatives.** Matching a seat to a login by email (rejected: a
board member's org email and their sign-in address are often different,
and a silent match on a typo is a privacy failure). A unique constraint
in the database (worth doing later; the check is in the action today
because the column is nullable and shared with seats that have no
login).

**Consequences.** `linkSeatSignIn` in `src/lib/actions/governance.ts`,
a Sign-In section on the seat page, `userId` carried through
`BoardMember`, and six action laws covering every branch.

## 2026-09-22: transfer windows are entered, not seeded

**Decision.** An owner enters NCAA transfer-portal windows under More,
Reference. The source URL is required. No window dates ship in the
repo or in a migration.

**Reason.** The rule in CLAUDE.md is that window dates are data, never
code, because the NCAA changes them by vote most years. The same logic
forbids seeding them from memory: a date nobody can trace is worse than
no date, because `src/lib/fit/transfer.ts` reports timing as unverified
when no window matches and that is an honest answer. Requiring the
source makes every row checkable later.

**Alternatives.** Seeding the current windows (rejected: they would
have to come from recall rather than from an NCAA-published page).
Scraping the NCAA site (rejected: a scraper is a second thing to
maintain for a handful of rows a year).

**Consequences.** `transfer_windows` gets its first writer, through
the service role behind `requireOwner()`, like schools. A duplicate of
the same sport, division, season and label is refused in the action,
since the table is shared reference data with no org to scope a
constraint to.

## 2026-09-22: search appears when a list outgrows the screen

**Decision.** A search field renders on the roster and on Schools once
the list passes five rows, filters in the URL, and filtering happens
in memory over the rows already loaded rather than in the query.

**Reason.** A field above a four-row list is clutter; a hundred-row
list without one is unusable. Filtering in memory keeps the list, the
count and the empty state reading from one array, which is where they
disagreed in every version that filtered in the query.

**Alternatives.** Always showing the field (rejected: clutter on a new
org's screens). Filtering with `.ilike()` in the query (kept in
reserve: the fake client now understands it, so the switch is testable
the day a roster is big enough to need it).

**Consequences.** `SearchField`, a `q` search param on both screens,
and their own empty states. `.ilike()` and `.or()` implemented in the
fake Supabase client with PostgREST's meaning, with laws for the
pattern anchoring and for an `.or()` narrowing alongside other filters.

## 2026-09-22: region is derived from the state, never stored

**Decision.** `src/lib/fit/regions.ts` maps a state to one of seven
regions and the matches screen filters on it alongside the state
filter.

**Reason.** "The Northeast" and "the Carolinas" are how a family talks
about distance; the state list is fifty long on a phone. A derived
region cannot drift from the school's state, which a stored column
would the first time a school moved conference and somebody edited one
field.

**Alternatives.** A region column on `schools` (rejected: two sources
of truth). Census regions unchanged (rejected: four buckets put
Connecticut and Maryland together and split nothing usefully).

**Consequences.** Plain data in the walled-off engine directory, a
Region select before State, and the region options built from the
schools actually in the list.

## 2026-09-22: a search box stays while its term does

**Decision.** Every long list's search field renders when the list
passes five rows OR when a term is in the address, and the term is kept
alongside any filter already in the URL rather than replacing it.

**Reason.** A term that narrows a list to one row, or to none, used to
take the field off the screen with it, because the threshold read the
filtered list. The only way back was the browser's address bar, which
on a phone is the way nobody takes. The same applies to the gift
ledger, where a category filter and a search have to coexist.

**Alternatives.** Always rendering the field (rejected: clutter on a
new org's four-row screens). Clearing the filter when a search starts
(rejected: silently throwing away what somebody chose).

**Consequences.** `SearchField` reads `useSearchParams()` and rewrites
only `q`. Six screens carry it. Seven page entries render the searched
state, including a term nothing matches, and a law asserts the field
survives on each of them.

## 2026-09-22: a row wraps its trailing rather than squeeze its title

**Decision.** The kit's Row and Option lay their children out with
`flex-wrap`, the body asks for a 96px basis and does not shrink below
it, and the trailing is pushed right with `ml-auto`. The section
heading is left alone.

**Reason.** Below about 300px of layout width, which is Safari at 150%
page zoom on the phone Dave uses, the trailing kept its width and the
title's box shrank until ordinary words broke in half. The live driver
counted 72 broken words at 260 and 300 across both themes; it counts 14
now, and none at 320 and above.

**Alternatives.** `overflow-wrap: break-word` in place of `anywhere`
(tried and measured: no change, because every text box in the kit
already carries `min-w-0`, which zeroes its minimum width whatever the
wrapping rule says). Making the section label hold its width the same
way (tried and measured: it pushed the widest heading past the right
edge at 260, so it was reverted; a page that scrolls sideways is worse
than a heading that wraps). A container query (no container query
plugin in the config, and the wrap needs no breakpoint).

**Consequences.** A row whose trailing is wider than about a third of
the row stacks at any width, which is the same intent as the existing
`max-w-half` cap. A kit law pins all three classes on both components,
planted and watched to fail before it counted.

## 2026-09-22: the member summary functions are for signed-in callers only

**Decision.** `member_program`, `member_program_schools` and
`member_giving` are granted to `authenticated` and revoked from both
`public` and `anon` (migration 0033). The private helpers keep their
public grant.

**Reason.** Migration 0031 granted them `to public` because the local
test harness has no `authenticated` role, and PostgREST exposes
everything in the public schema, so `/rest/v1/rpc/member_program` was
reachable without signing in. Nothing leaked: each function checks
membership through `auth.uid()`, which is null for an anonymous caller,
and a probe as `anon` on the live database returned zero rows. But the
call should not be reachable, and Supabase's own linter said so.

Two revokes were needed, not one: `from public` drops the grant 0031
wrote, and `from anon` drops the one Supabase's default privileges
write for every new function in the schema. The first migration only
did the former, and the probe still came back true, which is why the
live database carries a follow-up named `member_rpc_revoke_anon`.

**Alternatives.** Moving the functions into the private schema
(rejected: PostgREST cannot call them there, and calling them is the
whole point). `SECURITY INVOKER` (rejected: the functions exist
precisely to read rows the caller's own policies hide).

**Consequences.** The local harness creates the two Supabase roles when
they are missing and gives `app_user` the `authenticated` role, so the
suite exercises the same grants production has. An assertion in
`scripts/rls_test.sql` fails if an anonymous caller can execute any of
the three, or if a signed-in caller cannot. The remaining linter
warning, that a signed-in person can call them, is the design.

## 2026-09-25: a record opens, a sentence does not

**Decision.** Every kit row, card and stat tile that stands for a
record links to that record's screen. A tile counts something and opens
the list it counts. An empty state carries the button that fills it. A
sentence on paper (a caveat, a reason, an explanation) stays still, and
says so in code: `Card` takes `isStatic`, and the kit tags the other
three with `data-kit` so a browser can tell them apart.

**Reason.** Dave, from his phone: "I can't click on anything pretty
much ... virtually anything should be clickable." Driving the app found
234 rows, cards and tiles that went nowhere. It also found the athlete
screen throwing outright, and a link inside a link.

**Alternatives.** Linking literally everything (rejected: a caveat that
navigates is a trap, and a tile that opens the screen it is already on
is noise). A hand-written list of what may stay static (rejected for
the general case: 50 entries nobody would maintain; a per-screen count
in `qa/clickable-baseline.json` that may only go down does the same job
and needs no upkeep).

**Consequences.** `Stat` takes an href. Targets filters by `?status=`
and `?athlete=`, so a tile and a stage line have somewhere to land.
Three browser checks run from `scripts/live/check.sh`: the edge driver,
the clickability baseline, and a link follower that opens every link as
the login that saw it. The driver also fails on a tap target inside
another, which is what the Edit link inside a row had become.

## 2026-09-25: a line earns its place by changing what somebody does

**Decision.** Screen copy carries warnings, refusals, rules and
caveats. It does not carry explanations of how the app works, or
restatements of what the screen already shows. An empty state with a
button does not describe the button. A field hint gives the format, not
the reasoning.

**Reason.** Dave, from his phone: "eliminate as much instructional
subtext as possible. Leave only what we will actually need." Explaining
the mechanics on every screen reads as an app that does not trust
itself, and on a phone it pushes the thing somebody came for below the
fold.

**Alternatives.** Keeping the explanations behind a tap (rejected: a
screen nobody opens is not documentation, it is dead weight; what is
genuinely load bearing belongs on the screen, and the rest belongs in
docs/). Cutting everything including the caveats (rejected: the NCAA
projection warning and the D3 scholarship rule are the app's own
promises about what it does not know).

**Consequences.** Eight paragraphs, four notes, thirty-seven empty
state bodies and twenty-five hints cut or shortened. The copy law still
holds every remaining title to Title Case, and the preview audit still
proves no screen renders empty.

## 2026-09-26: Enrolled is the status after Committed, and it closes recruiting out

**Decision.** A new `athletes.status` value, Enrolled. Reaching it (from
the dedicated Mark Enrolled screen, or from the plain Edit form's status
dropdown) runs one shared function, `applyEnrollment`
(`src/lib/data/enrollment.ts`): every other open target on the athlete
(not Committed, not already Not Interested) closes to Not Interested
with an appended note saying why and when; the Committed target is left
alone; `first_full_time_enrollment` backfills from the enrollment date
only if it was null. Once Enrolled, the athlete's stage stepper and
Matches section (staff and family screens both) give way to a single
Enrolled row and disappear, respectively; the Colleges section keeps
showing every target's real status as history.

**Reason.** Dave, after trying to update an athlete's status and
watching nothing else change: "their status should change and
everything should shift based on that status... the schools that
they're interested in, all that should no longer be relevant, it should
be cleared out. Right now, everything is stagnant. So if I update
anybody, nothing really changes." `athletes.status` already had a
"Committed" value with nothing reading it beyond a roster pill, which
is the exact bug: a status column that looked meaningful and did
nothing.

He also ruled out one shape before I ever proposed it: "it can't just
be like high school recruiting to transfer recruiting, it needs to make
sense." `recruit_type` describes what kind of recruit an athlete is
being evaluated as (`hs`, `transfer_4to4`, `transfer_juco`,
`transfer_grad`); flipping it after enrolling would misrepresent the
athlete's own history and would re-trigger transfer-specific reasoning
that does not apply to someone who was never a transfer. Enrolled is a
new, orthogonal, athlete-level lifecycle fact instead.

**Alternatives.** Reusing `recruiting_targets.status = "Not Interested"`
as the athlete-level signal (rejected: it already means something else,
a school-specific coaching decision, and conflating it would make the
Colleges history dishonest - which is why the auto-close writes a note
rather than a bare status flip, so a staff member reading it later
knows why). A new terminal `recruiting_targets` status distinct from
"Not Interested" (considered; rejected for now: "Not Interested" is
already excluded from the journey stage calculation, Today's Needs
Follow-Up, and the board's forward-progress ordering, so reusing it
needed zero changes to any of those, and the note makes the reason
explicit without adding an enum value everywhere else has to learn
about). Enforcing enrollment only through the dedicated screen
(rejected: the plain Edit dropdown would still silently no-op, which is
the exact bug being fixed - so both paths run the same close-out, with
the dedicated screen additionally requiring a Committed target first
and letting the date be picked).

**Consequences.** `ATHLETE_STATUSES` gains "Enrolled" (no migration:
both status columns are app-validated free text, not a Postgres enum).
New screen `/roster/[id]/enroll`, new action `markEnrolled`, `updateAthlete`
reads the prior status before writing so the cascade runs once, on the
transition, never on an ordinary later save. Not touched: the recruiting
board's own Committed grouping; the member/board role's Program screen,
which still reads only the Committed target (docs/ROADMAP.md); Today's
Strong Matches, which does not exclude an Enrolled athlete's stored fits
(a narrow, self-healing gap, docs/ROADMAP.md). Two new fixture athletes
(Committed, Enrolled) and a law that plants a violation (Matches shown
after enrollment) and watches it fail before counting.

## 2026-09-26: stop publishing preview artifacts; the build stays a verification gate

**Decision.** No more `Artifact` publish of `app_preview.html` or
`test_bench.html` after a feature, and no preview link in the report
back to Dave. `scripts/build_previews.sh` still runs before calling
anything done - it is the audit, not only the render, and it catches
what unit tests cannot.

**Reason.** Dave: "I don't need previews. Ship it." Supersedes the
2026-09 "a preview for everything, automatic" rule in CLAUDE.md.

**Consequences.** CLAUDE.md's preview section rewritten. The pre-build
design catalog rule (a new, undesigned screen gets a tappable catalog of
options before code is written) is untouched - a different purpose,
not what this message was about.

## 2026-09-26: Mark Enrolled no longer requires a Committed target

**Decision.** Loosened the just-shipped Mark Enrolled flow: it reads
which school from a Committed `recruiting_targets` row when one exists,
but no longer refuses to run without one. Every other open target still
closes to Not Interested with the same automatic note; `schoolName` is
simply null, so the notice reads "Enrolled." instead of "Enrolled at
{school}."

**Reason.** Dave: "I can't mark enrolled for guys already in college
which I understand but it's showing a bunch of schools for them... Why
are the other guys in college not following the same logic?" An athlete
already in college - a transfer, or a historical roster entry - often
has no clean Committed row in this system, and the original hard
requirement meant their open targets never closed, unlike an athlete who
went through the normal HS-committed-then-enrolled path.

**Alternatives considered.** A free-text or school-picker field to name
a destination when there is no Committed target (rejected: introduces an
untyped destination name outside the existing `schools`/
`recruiting_targets` relational model for no real product gain - the
close-out cascade, which is the actual complaint, does not need a school
name to run). Removing the Committed-target read entirely (rejected: it
is still the right, zero-typing source of truth when it exists).

**Consequences.** `markEnrolled` (`src/lib/actions/enrollment.ts`) and
the enroll screen (`src/app/org/[slug]/roster/[id]/enroll/page.tsx`) no
longer branch on `!committed`. The athlete profile's Mark Enrolled
button shows for any staff-editable, non-enrolled athlete, not only one
with a Committed target. `src/lib/data/enrollment.ts` needed no change -
it already handled a null `schoolName` correctly.

## 2026-09-26: Committed and Enrolled are one fact with a school, everywhere

**Decision.** A shared rule, `placementOf()` in `src/lib/placement.ts`,
decides whether an athlete is Committed or Enrolled and where, and every
screen that shows it reads that rule. The school is the Committed
target, else (Enrolled only) the Current School on the athlete's record.
Board commits sync `athletes.status` (Active and Committed only).
Enrolling always has a school: the enroll screen asks when nothing on
file names one, and a picked school is recorded as the Committed target.
Matches hide once an athlete is Committed, not only once Enrolled. The
athlete page's "Colleges" section is renamed "Targets".

**Reason.** Dave: "when they commit, it doesn't say the school they're
committed to anywhere. And when they're enrolled, it doesn't say it
anywhere either... I think you just added one thing and didn't think of
the chain reaction." Each screen read a different source
(athletes.status, a Committed target, nothing), the Current School he
typed was read by none of them, and a board commit never reached the
athlete. "Colleges" was the Targets board under a second name, next to
Matches, and read as a third list.

**Alternatives considered.** A new athlete column for the enrolled
school (rejected: needs a migration, and would be a second place a school
can be named that the board does not see; the Committed target plus the
existing Current School cover every case). Syncing athletes.status on
every board save rather than on transitions (rejected: would overwrite a
status staff set by hand whenever any target was touched).

**Consequences.** Superseded: the same-day "Mark Enrolled no longer
requires a Committed target" entry's no-school path; enrolling without a
school is now refused rather than allowed. The member program screen's
SQL summary (`member_program()`) follows the same rule from migration
0034, since a member reads no athlete rows and so cannot call
`placementOf()` itself.

## 2026-09-26: Graduated and Drafted end recruiting the way Enrolled does

**Decision.** Two more athlete statuses. Graduated means graduated from
college, only follows Enrolled, and is named by the same school.
Drafted records the team (required), round and year, and can follow any
status. Both close open targets through the shared close-out, hide
Matches, and read through `placementOf()` everywhere, including
`member_program()` (migration 0035). The Edit dropdown cannot set
Drafted, since the team has no field there.

**Reason.** Dave: "I should be able to say graduated or drafted." His
picks from the options offered: Drafted records team, round and year;
Graduated means college.

**Alternatives considered.** A single "Outcome" screen with a type
picker (rejected: one more tap, and the three need different fields).
Storing the draft in `athletes.detail` (rejected: that jsonb is
per-recruit-type and Zod-shaped by recruit type; a draft can happen to
any type, and the member summary reads it in SQL). Closing the Committed
target on Drafted (rejected: the commitment is history, the same as
after Enrolled).

**Consequences.** New columns `draft_team`, `draft_round`,
`draft_year`, `graduated_on` (nullable, meaningful only under the
matching status). `member_program()` gained `draft_round` and
`draft_year` columns, so it was dropped and recreated with 0033's
grants; the RLS suite checks the grants survive.

## 2026-09-26: the app icon and manifest are public

**Decision.** `/icon`, `/apple-icon` and `/manifest.webmanifest` load
without signing in.

**Reason.** Dave's Home Screen showed a letter "R" instead of the logo,
even after re-adding it. iOS fetches the icon without the session; the
sign-in redirect handed it the login page. The first diagnosis (a stale
iOS cache) was wrong because it was checked against the fixture build,
which skips sign-in.

**Consequences.** Nothing else opens up; a law in
`src/laws/publicPaths.test.ts` holds both sides.

## 2026-09-26: the school and coach data another tool loaded, made real

**Decision.** A handoff from another AI tool reported 125 schools, a new
240-row `college_coaches` table and two migrations applied to
production. An audit against the live database found the counts right
and most of the rest wrong. What was done:
- **Schema recorded.** The table and `schools.location` had been
  created with SQL run outside the migration history, under numbers
  (0021, 0022) this repo already uses. Recorded as 0036 and 0037, tested
  on real Postgres, applied to production through the migration tool.
- **Coach access (Dave's pick).** Owners and staff of any org read the
  directory; members, family, signed-in users with no org and signed-out
  callers read nothing; only the service role writes. It had arrived
  readable by every signed-in account. One row per coach per school
  (unique index), coaches cascade with their school.
- **The reader fixed.** The school jsonb parser fell back per object,
  so the sheet's true/false scholarship flag silently erased every cost
  figure beside it (42 schools), and a sentence where a majors record
  belonged erased every GPA and test range (all 12 that had them). It
  now falls back per field. A law holds it.
- **The data normalized, with a backup** (`private.schools_backup_20260926`,
  `private.recruiting_targets_backup_20260926`): the scholarship flag
  mapped (below), the majors sentence moved to a new display-only
  `academics.majorsNote` shown as Programs of Interest, the prose
  playing-time sentence appended to the depth chart notes (the field
  takes one of three words), `state` filled from `location`. Every one
  of the 122 schools was then parsed through the app's own reader with
  zero keys lost.
- **Cleanup (Dave's picks).** Bloomfield no longer lists baseball.
  Three pre-existing rows were duplicates of sheet rows and were merged
  into them, moving their Committed targets intact: New Jersey Institute
  of Technology into NJIT, Holy Cross University into Holy Cross
  (Worcester), Dominican University into Dominican (NY), which renamed
  itself Dominican University New York in 2022. Bergen and Cayuga
  Community Colleges were marked D1; both play NJCAA Division III and
  are now JUCO D3. Nothing was deleted that held a target.
- **Athletes: the app is the master copy** (Dave's pick). The sheet
  sync the handoff proposed was not run: athletes have no natural key,
  so it would duplicate or overwrite, and a delete-and-reload cascades
  away targets. The sheet was compared read-only and the differences
  handed to Dave.

**Athletic scholarship mapping (Dave: "make sure it's accurate and not
misleading").** The sheet only says yes or no. No, and anything at D3,
became `none`. Yes became `partial`: baseball and soccer are NCAA
equivalency sports, where an award is normally a share of a scholarship
split across the roster, so "partial scholarships available" is the
claim a yes supports; "full" would promise more than the sheet knows.
The school page already tells staff to confirm aid with the coaching
staff before a family plans around it. Absent stays absent.

**Alternatives considered.** Running the handoff's sync script with a
service role key pasted into chat (rejected: the key is not one-time
use, it bypasses every policy until rotated, and the sync could not
match athletes). Parsing the majors sentences into a list (rejected:
it would put words in the sheet's mouth). Deleting the five empty
schools (rejected: each carried a real athlete's commitment).

**Consequences.** Stored match scores predate all of this: an owner
presses Recalculate All under More once the code is deployed, and that
action now reports how many matches it wrote or says plainly that it
failed. Coaches show on the school and target screens, head coach
first, tap to email or call. The AI question and answer the handoff
described does not exist and is on the roadmap.

## 2026-09-26: Stage 1 of the rebuild, the athlete lifecycle

**Decision.** Transferring joins the statuses. Only Active and
Transferring are scored; a Committed, Enrolled, Graduated, Drafted or
Inactive athlete has no score anywhere and their stored fits are
deleted when recruiting ends. The close-out records `closed_from` on
each target it closes. Recruiting History is its own screen; the
profile shows only open targets. Reopen Recruiting restores exactly
what the close-out took (In Contact when unknown), closes the old
commitment as history, rewrites the record as a transfer record, and
scores again. Drafted cannot reopen. Today counts every status. Active's
hue moves from the green check to the target hue so seven tiles read as
seven, and Transferring takes the contact hue.

**Reason.** Dave's list, 2026-09-26: "why is scoring even relevant at
that point? It's a match, it worked"; "the recruiting history should
stay for each student, but it shouldn't be at the forefront"; "if
someone reopens their process, we want all that info there as well";
"the dashboard should be reflective of what's actually in the app."

**Alternatives considered.** Parsing the close-out note to know what to
restore (rejected: a column is a fact, a note is prose). A new target
status such as Attended for the old commitment (rejected: touches every
Not Interested consumer; the reopen note says what happened). Keeping
Inactive scored (rejected: Dave's intent is that scoring is for a kid
who is recruiting). Keeping the hs detail alongside the transfer detail
on reopen (rejected for Stage 1: a schema change to athletes.detail;
the reopen screen says the hs detail is replaced).

**Consequences.** This amends the locked MATCHING_CONTRACT on Dave's
word. Family logins have no Recruiting History screen yet
(target_communications has no family read policy). Visits moved off the
profile into History. The Edit dropdown refuses to walk a placed athlete
backwards. Stored scores for placed and Inactive athletes were deleted
by 0038 on production.

## 2026-09-26: the school directory for every role

**Decision.** One directory and one school profile, rendered under three
per-role paths (staff `/schools`, family `/family/schools`, member
`/member/schools`) with each role's own guard. Search plus four
dropdown filters built from the data, A to Z. Shared facts for every
role; coaches, notes and the org's athletes for owner and staff only.
Entry is a row on each role's home screens; no tab bar changed. The
three academics tiles have no link for a non-owner, accepted in the tap
audit baseline at 3 per family and member school screen.

**Reason.** Dave, 2026-09-26: the school database should be browsable
by anyone signed in, including the kids, with buttons and dropdowns
rather than only a search.

**Alternatives considered.** One role-neutral `/directory` route
(rejected: every family link must stay under `/family/`, every member
link under `/member`, and the tab bar lights by path prefix). A Schools
tab (rejected for now: the tab counts are Dave's locked picks).

**Consequences.** A member page now reads `schools` directly; it is
reference data with no org_id, so the member contract about org rows
is unchanged. The member render law bans athlete and org-side text on
member school pages instead of the words GPA and SAT, which a school
legitimately prints. Filtering is in memory over the whole table, fine
at 122 schools. The member Program screen's school rows stay unlinked
until the RPC returns a school id.


## 2026-09-26: advisors, the family thread and staff check-ins

**Decision.** Stage 3, migration 0039.
- **Advisor as a column.** `athletes.advisor_id`, one per athlete, held
  to owner or staff of the athlete's org by a trigger, and cleared by
  the app when that person is removed or made a member. Display and
  reminders only, never a permission.
- **Check-ins are staff only.** `athlete_checkins` has no family read
  clause; a family or member login reads no row. The family's athlete
  page shows no check-in, and the form's notes hint says "Staff only."
- **The first table a family writes.** `athlete_messages` accepts a
  family insert only when the family login is the author and is linked
  to the athlete; update and delete stay with staff. A trigger keeps
  every row's `org_id` equal to its athlete's org.
- **Unread is a per-thread watermark** (`athlete_message_reads`, one row
  per person per thread), upserted when the thread page renders.
- **No email in Stage 3.** The unread count is the only signal.
- **Production `advisor_id` stays null.** Dave assigns from Edit.

**Reason.** Dave's brief: every athlete has someone on staff who checks
in with them, and staff and families talk through the app. These
athletes are minors, and row level security hides rows, not columns: a
family read policy on the check-in log would hand every call note to a
parent through the API whatever the page chose to show. A thread is
the one write a family needs, so the policy admits exactly that row and
nothing wider. The app sends no email of its own; Supabase Auth only
sends sign-in mail, and dressing a sign-in link up as a notification
would count against auth rate limits. Dave's notes name Dave, Mike and
Kev as advisors, but nothing maps those names to logins, so guessing
would put the wrong name in front of a family.

**Alternatives considered.** An assignments table (rejected: a table for
one relationship nobody asked to be many). Check-ins readable by the
family with a private flag on notes (rejected: a flag is one forgotten
tap from a parent reading a staff note; revisit only if Dave asks). A
staff-only thread with a mailto link to the family (rejected: Dave asked
for communication through the app). Per-message read receipts (rejected:
a family-writable update on a staff table for no gain over a
watermark). Email through `signInWithOtp` (rejected, above).

**Consequences.** "A family changes nothing" becomes "a family writes
only its own messages and read marker", asserted in
`scripts/rls_test.sql` along with the two-org filing case, each planted
and watched to fail. The thread page is the first page that writes on
render (idempotent). Until Dave picks advisors, My Athletes is empty and
Today shows no check-in reminders. Message notifications are Stage 3b
on the roadmap; a Spanish body column waits for Stage 5.


## 2026-09-27: Stage 4 (autofill and the high school directory) and the add, edit and delete audit

**Decision.** One build, migration 0040, covering the Stage 4 autofill
design and every confirmed finding of the 2026-09-27 audit (eleven
"wired" findings about data wired into the app, twenty-three "crud"
findings about records that could not be edited or removed). The lead
decisions, each final:
- **The high school directory ships empty.** 0040 creates
  `high_schools` with no rows; `scripts/load_high_schools.ts` fills it
  from the public NCES CCD and PSS files, run by hand with the service
  role key, never as a migration. Suggestions put the org's own high
  school names first (athletes, transcripts, grading scales, approved
  lists), then directory rows in the states its athletes live in.
- **Fills only when blank.** Picking a high school fills Home State,
  picking a college fills Current Division, picking a coach fills email
  and phone, picking a donor fills a seat's contact details, each only
  when the field is empty. A typed value always wins. The server
  resolves the pick itself and never trusts an id sent by the browser.
- **Athlete notes are a staff-only table, never a column.**
  `athlete_notes`, read and written by owner and staff only, filed with
  the step that wrote it (general, enrolled, graduated, drafted,
  reopened), deletable by staff and never edited. RLS hides rows, not
  columns, so a note column on `athletes` would reach a family.
- **Nothing the stand-in read is ever applied** (wired F1).
  `documents.read_by` records 'stub' or the model id at processing
  time; a trigger makes 'stub' permanent. Apply and auto-apply refuse a
  stub reading forever, refuse everything while no key is set, and
  refuse a pre-0040 document (read_by null) unless `docai_usage` shows
  a real model call for it. The review screen hides Apply and says why.
- **Branding left as is** (wired F2). Dave asked for the Bridge mark as
  the app icon. The name now lives in one constant, `src/lib/product.ts`,
  still "BFFSA"; nothing that shows changed.
- **No data in migrations from 0040 on** (wired F3), enforced by
  `migrationLaws.test.ts`. 0019 and 0020 stay as applied.
- **Organizations are made and set up in the app** (wired F4). An owner
  edits the name, the role labels and the two optional modules under
  Organization Settings; anyone signed in creates an org through
  `public.create_org(name, slug)`, a security-definer function that
  inserts the org and the caller as owner. The web address is fixed
  once made. Logo upload and deleting an org are not built.
- **Shared schools, coaches and windows stay shared** (wired F6), with
  owner-only writes as before. The coach directory is now editable by
  an owner through the service role.
- **A fixture build can never reach Vercel** (wired F7): `next.config.ts`
  and the fixture client both throw when FIXTURE_MODE meets VERCEL.
- **Production backup tables are not touched by code** (wired F9).
- **Remove Athlete is a staff soft delete** (crud F1), behind a
  confirm. The row keeps `deleted_at`, stored matches are cleared, the
  targets stay on file, and every screen that lists athletes or targets
  skips it. No Restore yet.
- **A school is removed only when nothing points at it; a duplicate is
  merged** (crud F3). Removal is refused while any org's target, note,
  coach or contact references it, wider than targets alone so another
  org's private rows are never cascaded away. Merge moves targets
  (joining two targets for one athlete into one), notes where the kept
  school has none, coaches, contacts and a transfer's current school,
  recomputes fits and deletes the duplicate. An org with notes on both
  keeps the kept school's note; the duplicate's text is lost.
- **Enrolled and Graduated only through Mark Enrolled and Mark
  Graduated** (crud F8). Edit refuses a hand change to either and no
  longer stamps today's date on the NCAA clock; it corrects an
  Enrollment Date or Graduated On already set.
- **Names are edited in place** (crud F17): an owner renames any member
  on their page; owner and staff rename themselves on More. The admin
  client writes only after the target is checked. The family and member
  More screens do not have it yet (their render laws say those screens
  change nothing; a product call for Dave).
- **Advisors are assigned from the member page** (crud F18), several
  athletes at once, and taken off one at a time.
- **Role changes to and from family happen in place** (crud F23): to
  family needs an athlete, from family needs a confirm, and the links
  follow.
- **Everything else** in the audit was built as its FIX or BETTER:
  edit and remove for contacts, metrics, check-ins, messages, the
  contact log, visits, targets (with the award), coaches, grading
  scales, approved lists (edited in place instead of re-pasted),
  transfer windows (with notes), transcript courses, a pending reading,
  documents (only discarded or failed, files first), family links,
  boards, seats, donors (a soft delete), gifts, pledges, campaigns and
  grants. A board with seats cannot be removed. A pledge's Fulfilled is
  worked out from its payments; Written Off is a choice.

**Reason.** Dave, 2026-09-27: "everything should be very easy for
anyone to edit anything... add and delete and all that good stuff...
There shouldn't be data like student athlete data wired into the
app... if somebody used this as a new app, there shouldn't be
pre-existing data in it." And "more buttons, less typing". The stub
reader was the one path that could write an invented GPA and birth date
onto a real athlete, and production has never had a key, so it was
first. School names are unique by name key in the app only (Add School,
Edit and the CSV import check it); there is no database index.

**Alternatives considered.** Seeding the directory in a migration
(rejected: data in the schema history, the thing wired F3 bans). A hard
delete for athletes (rejected: messages, check-ins and history hang off
the row, and a mistaken tap would take them with it). Letting Edit set
Enrolled with today's date (rejected: it starts the five-year clock on
the wrong day). Appending the duplicate's note on a merge (possible;
Dave's call). Moving schools and coaches to per-org rows (rejected for
now, wired F6).

**Consequences.** Every document already in production was read by the
stand-in, so none of them can ever be applied: once the key is set they
are discarded, deleted for good and uploaded again. The directory is
empty until someone runs the loader on a machine that can reach
nces.ed.gov (this session's proxy refused it). `scripts/run_rls_test.sh`
now copies Supabase's default grants to anon and authenticated before
the first migration, so an anon revoke that is missing fails locally
the way it would matter in production. `scripts/seed_two_orgs.sql` sets
profile names with `on conflict` since 0017's trigger makes the rows.
Eight new law files (205 tests) and a new render-law block, each
planted and reverted; the render laws prove the screens show each
control only to the people allowed it.

## 2026-09-27: shared-directory editors and who may create an organization

**Decision.** Writes to the shared schools, coaches and transfer windows
need an owner of an organization flagged `edits_shared_directory`.
create_org refuses any caller with a non-owner membership, and flags
only the first organization of a fresh install. Bridge is flagged in
production by a one-off statement.

**Reason.** The review of the Stage 4 build found that create_org let
any signed-in person, a parent included, become an owner, and owning
any organization unlocked service-role writes every organization reads.

**Alternatives considered.** A platform admin table (rejected: another
table for one flag). Org-scoped copies of the directory (rejected for
now: Dave wants one shared school database).

**Consequences.** A new organization reads the directory but cannot
change it until flagged. Doc AI's grading-scale writes to the shared
scale table are still gated by staff, with first-writer-wins checks.


## 2026-09-27: Today's header in Dave's layout

**Decision.** The greeting shares the first line with the org mark, and
the Athletes card is a kit component (StatusCounts): the title and total
open the roster, each status is a bordered tile (number, status in its
colour, chevron) opening the roster filtered to it, Active emphasised.
Two tiles across on a phone, three from a tablet up.

**Reason.** Dave sent the layout as "the perfect format and layout",
in the app's own styling. It reverses the 2026-09-21 choice to start the
title under the mark, on Today only.

**Alternatives considered.** Three across on a phone, as in his picture
(rejected: at the locked type sizes a 390 screen leaves about 100px per
tile, and "Committed" or "Transferring" with its number and chevron
needs 110 to 130).

## 2026-09-27: yellow Active, Graduated from any status, placed athletes off the board, tab bar above the home indicator

**Decision.** Active takes the yellow role. Mark Graduated is offered to
any athlete not yet Graduated or Drafted, naming the school when nothing
else does. The Targets board shows a placed athlete's Committed target
only; their other targets live in Recruiting History. In the installed
app the tab bar keeps at least 24px clear of the bottom edge.

**Reason.** Dave, 2026-09-27: Active "should be color coded to yellow";
"no way for me to mark someone as graduated. They should not have to be
left as inactive"; Derek, committed, still showed Yale and Bucknell under
Not Interested; "The icons are too low", with the home indicator over
the tab labels.

**Consequences.** viewport-fit stays unset (the status bar fix of
2026-09-21), so iOS reports no bottom inset in the installed app and the
24px floor is what keeps the bar clear there.

## 2026-09-27: search for the school on Mark Enrolled and Mark Graduated, add one inline

**Decision.** The school on Mark Enrolled and Mark Graduated is a search
field over every school on file, matched by name. A name not on file can
be added right there with its division, by an owner of a directory-editor
org (the same rule as Add School); anyone else is told an owner can add
it. Date fields drop the native iOS appearance so they fit their column.

**Reason.** Dave, 2026-09-27, on Mark Graduated: "Should be a search bar
for schools. Should be able to add a school. Date row/pill is WAY too
long."

## 2026-09-27: the login tied to one athlete is called Athlete, not Family

**Decision.** Every word a person reads for the `family` role says
Athlete: the default role label, Invite Athlete, No Athlete Login Yet,
the Athlete Logins section on an athlete's page, the message author
fallback, and the action errors ("Athlete access is tied to an
athlete"). The enum value, the `/family` routes and the code names stay
`family`, so no guard, policy or migration changed. (The per-org label
override was removed the same day; see the next entry.) "Family Budget per Year"
and "what the family pays" are the household's money, not the login,
and are unchanged. `src/laws/copyLaws.test.ts` fails the build on the
old wording.

**Reason.** Dave, 2026-09-27: "Change family to a more generic term."

**Alternatives considered.** Renaming the enum value: a migration and a
policy rewrite for a word on a screen.

## 2026-09-27: three access levels with fixed names, and a Title per person

**Decision.** Every org has the same three access levels, shown with the
same names everywhere: Admin (`owner`), Viewer (`member`), Athlete
(`family`). `staff` is retired: migration 0041 moves every staff
membership to owner (`update org_members set role = 'owner' where role =
'staff'`, a no-op on production, which had four owners), no invite or
role picker offers it, and `inviteMember` / `changeMemberRole` refuse it
before any write. The enum value stays so no policy, guard or
`STAFF_ROLES` list changed, and a leftover staff row still reads as
Admin. `labelForRole` returns the fixed names and no longer reads
`orgs.role_labels`; the role-label editor left Organization Settings and
the column keeps its data. What a person is called inside an org is now
their own Title, `org_members.title` (null, or 1 to 80 trimmed
characters, checked by the database), set or cleared by an Admin on the
person's page under Members, written by the service role behind
`requireOwner`, scoped by `org_id` and `user_id`. It shows next to the
name on the members list, the member page, the athlete page's Advisor
row, the Athlete screen's Your Advisor row and the Advisor picker
("Name, Title"); with no Title the access level shows. Board members get
Admin or Viewer as Dave picks per person. Nothing is backfilled.
`src/laws/accessLaws.test.ts` holds the names, the refusal of staff and
the Title's write gate; `scripts/rls_test.sql` proves the length check
and that no session (Viewer, Athlete or Admin) updates an
`org_members` row.

**Reason.** Dave, 2026-09-27: "Admin, athlete, viewer. I control access
of all that. Within admin I can set board, title, role, whatever." Asked
whether Admin should be one level or two: "I already said what I
wanted." Board members: "They will get whatever access I see fit." A
Title per person: "Yes, a Title per person." This replaces the
2026-09-16 rule that each org names its roles in `orgs.role_labels`
(Bridge: Executive Director / Coordinator; Elite: Owner / Coach): what
varied per org turned out to be what a person is called, not what a
level is called.

**Alternatives considered.** Renaming or dropping the enum value:
rebuilding the type and every policy that names it, for a word the app
no longer offers. Keeping staff as a second Admin tier: Dave said one
level. Storing the Title on `users`: a person can hold different titles
in two orgs, so it belongs on the membership row.

**Consequences.** Every Admin can do everything an owner could,
including inviting, changing roles and settings. `orgs.role_labels` is
dead data until someone decides to drop it. A Title is words only; the
day it needs to gate anything, it becomes a role instead.

## 2026-09-27: Matches ranking, search, sort and the compact row

**Decision.** Stage 5 Phase 1 of the rebuild, Dave approved the whole
plan ("finish all of the work and merge it"). One ranking rule wherever
stored fits are listed: `rankFits` (`src/lib/fit/rank.ts`, pure and
benchable) puts fully scored rows before partial ones, each by score,
school name A to Z and then id on a tie, and `loadFitsForAthlete`
returns rows already in that order with no database ORDER BY. A partial
row wears "Partial · N of M scored", M read off the row (3 for a high
school athlete, 4 for a transfer), never a constant. Matches and the
family's Matches take a search by school name (`?q=`) and a sort
(`?sort=`: Best Fit, Academic, Athletic, Financial, Net Cost, A to Z);
`MatchFilters` reads the live address so a filter change keeps both.
Net cost is a stored column, `athlete_school_fits.net_cost` (migration
0042), written from `estimateNetCost` in the engine, `FIT_ENGINE_VERSION`
3 so Recalculate All fills it. The Matches row is compact (school, then
"division · score · tag" or the partial label first) with "Add Target"
inside the row through a new kit `Row` slot, `trailingAction`, rendered
as a sibling of the row's link; an existing target shows its stage pill
opening the Board. 25 rows then Show More (`?show=50`). The athlete
page and the family's athlete page show the top ten under "N Schools
Evaluated" with See All past ten. Today's Strong Matches headline and
the school page's athlete list go through the same helper. The
family's Matches has no target action. Distance sort is left out.

**Reason.** Dave's Stage 5 spec asked for search, sort, more rows and
the action in the row, and the audit found a partial Safety could
headline over a full Fit because every list was database `score desc`.
The plan's four open questions went to Dave with recommendations and he
approved the plan as written: "N of M" with M from the row (the spec's
literal "N of 4" would be wrong for every high school athlete); "Add
Target" over "+ Target" (Title Case safe for copyLaws); net cost stored
rather than computed on view (the contract's "a screen reads rows; it
never scores"); the family gets search and sort too (same helper, no
filters exist there). Distance: both sides carry state only, no
coordinates, so a distance sort would be the Region and State filters
again.

**Alternatives considered.** Sorting in the database with a partial
tiebreak: the fake client and Postgres disagreed on ties already, and a
screen could bypass it. Computing net cost on view: contradicts the
contract. Putting the button inside the row's link: invalid markup and
the live driver fails a tap target inside another. A second Row
component for the action row: one slot on the kit Row keeps every row
one component.

**Consequences.** A deploy recomputes every fit (Recalculate All, 122
schools by the roster, trivial). The Viewer read policy did not change
and `scripts/rls_test.sql` pins that a Viewer reads no fit row and a
family login cannot update its own athlete's net cost. Laws: ranking,
sort vocabulary, the partial label and the member guard in
`matchingLaws.test.ts`; the screens in `pageRender.test.ts`, each
planted. `docs/MATCHING_CONTRACT.md` section 2 carries the amendment and
`docs/STYLING_CATALOG.md` the `trailingAction` addendum to the Row
contract.

## 2026-09-27: the advisor managed on the athlete's page, and More as the control center

**Decision.** Stage 5 Phases 2 and 3 of the rebuild, Dave approved the
whole plan on 2026-09-27, so its recommendations are the decisions.

The advisor. The Advisor section is the first section on the athlete's
page, directly under the header and any notice, with Messages and
Check-Ins travelling with it. It is managed where it is seen: Change
(or Assign, with "No Advisor Assigned") opens a sheet of the org's
Admins, most recently used first, with a search once there are more
than three, one tappable row per Admin, Clear Advisor when somebody is
assigned, and Add Admin. Add Admin is the existing invite screen with
the role preset to Admin and the athlete pinned (`members/new?role=owner&assignAthleteId=`),
titled Add Admin with the lede "They will be assigned as {name}'s
advisor."; sending it writes the membership first, then the advisor,
and returns to the athlete; an address that is already an Admin here is
assigned rather than refused as "Already a member". The plan's separate
`roster/[id]/staff/new` page was not built; the invite already existed.
Every Admin may add an Admin, because after migration 0041 there is one
Admin level and "owner only" names nobody narrower. Who may advise is
one function, `src/lib/org/advisors.ts` (`ADVISOR_ROLES`, `canAdvise`,
`isEligibleAdvisor`), and the database trigger `private.advisor_is_staff()`
is its only twin; the five app copies are gone. Recency is a
trigger-stamped column, `athletes.advisor_assigned_at` (migration 0043,
stamped when `advisor_id` changes to a person, never written by the
app, no backfill). The Advisor select is off the Edit form and stays on
Add; `updateAthlete` ignores an `advisorId` it is sent. The member's
page keeps its tick list and gains the same sheet as Assign Athlete.
The sheet is a presentational kit `Sheet` (scrim, bottom panel,
`role="dialog"`, only the kit may be `fixed`) under `AdvisorSheet`.

More. Six sections in this order: People (Members, owner only as today;
Advisors, new, every Admin), Program (Documents), Reference (Schools,
Grading Scales, Approved Lists, Transfer Windows), Matching (the preset
and Recalculate All), Foundation (Fundraising, Board; the whole section
is left out when neither module is on), Organization (Organization
Settings, Doc AI Spending with the budget form beside it, Start Another
Organization, the identity row, Your Name, Sign Out). Work, Document
Reading and This Month are gone. Advisors (`/advisors`) lists every
Admin with "Title · N athletes", counting Active and Transferring
athletes only, the reminder rule, and says how many athletes have
nobody in its lede rather than as a row that goes nowhere. Assignments,
View As and Activity join their sections with the phases that build
them.

**Reason.** Dave's Stage 5 spec: the advisor should be handled where
you see it, not on a form two taps away, and More should read as the
control center. Production has every advisor null because picking one
meant opening Edit. Edit writing `advisor_id` meant every Save from a
stale form could undo a pick made from the sheet, so Edit stopped
writing it. Six copies of "owner or staff" was how the rule would drift.
Trigger-stamped recency over a per-Admin picks table: org-wide recency
is enough and it adds no table a Viewer would need excluding from.
"Add Admin" over "Add Staff Member": the app's own word after the roles
rework, and honest about what the person can then do.

**Alternatives considered.** A new page for Add Admin: the invite with
a preset does the same job with one screen fewer. Keeping the Advisor
select on Edit: the race above. Sorting Admins by name: the person you
used last is the one you want again. A "No Advisor" row on Advisors
linking to `/roster?advisor=none`: the roster has no such filter yet
and a dead row raises the clickable baseline.

**Consequences.** Migration 0043 is added to `scripts/run_rls_test.sh`
with a planted block in `scripts/rls_test.sql`; a Viewer reads nothing
new and a family session changes no row. Laws: `advisorLaws.test.ts`,
`moreLaws.test.ts`, and the render laws in `pageRender.test.ts`, each
planted. `src/testing/pages.ts` gains `add-admin`, `more-lite` and
`advisors`, and the athlete entries expect the Advisor section with
Change or Assign. Later phases must extend `moreLaws`' expected rows
when they add Assignments, View As and Activity. Still owed:
docs/BUSINESS_RULES.md lines on who assigns and from where, and the
`Sheet` under Controls in docs/STYLING_CATALOG.md.

## 2026-09-27: the activity log, append only, Admins only, sentences from templates

**Decision.** Stage 5 Phase 6, Dave approved the whole plan on
2026-09-27, so its recommendations are the decisions. Migration 0044
adds `activity_log`: who did what to whom, org scoped, newest first.

Append only. There is an insert policy and a select policy and nothing
else: no update or delete policy for anyone. A trigger
(`private.activity_is_honest()`) stamps `created_at` from the server's
clock and, for anyone but the service role, `actor_id` from the session,
so a row cannot be redated or signed as somebody else, and it refuses
every update except the foreign key's own `on delete set null` (an
athlete or a login removed for good stays in the history, unnamed). The
service role has no delete path in code and a law greps for one.

Admins read it, and nobody else. The select policy is keyed to
`_staff_org_ids()`, not `_member_org_ids()`, so the intent survives if
that helper is ever widened. A Viewer and an Athlete login read zero
rows. No family or member page or loader names the table (the family
screen shows none of it). Actor names come from `users` through
`users_in_my_orgs`, which is readable to Admins.

Summaries are built from a template per action and are never passed in.
`logActivity` (`src/lib/data/activity.ts`) takes an action and a small
`subject` of names, statuses, kinds and dates, and returns
`ActivitySummary`, a branded string the insert requires, so a bare
`summary: someString` fails `npm run typecheck`. The template table, not
the caller, decides the sentence, which is why a check-in note, a
message or a document reading cannot reach the log: there is no
parameter for it to travel in. `activityLaws.test.ts` scans every call,
runs the action harness with the fixture bodies and asserts none is
recorded, and reads every migration function that inserts for a
`summary := p_` assignment.

The family's message is the one write an Admin-only insert policy cannot
admit, so it goes through `public.log_family_message(p_athlete uuid)`,
security definer, `search_path = ''`, callable by a signed-in person only
(revoked from anon). It checks the caller is linked to that athlete,
reads the org itself and writes the literal "Sent a message". The body is
not in its signature.

Logged at the action layer, one row after the successful write and
before `revalidatePath`, never inside a shared data helper (a helper
would log twice). A broken log write warns and never fails the business
write. What logs: athlete created, edited, status changed (two rows when
the edit moves the status), removed; advisor set or cleared (one row per
athlete, including on create and in bulk); target added, status changed,
removed, and Add to Targets from a match; document uploaded, applied,
discarded; check-in logged (kind and date only); message sent, staff and
family; member invited, role changed, removed; the close-outs and
Reopen. A guardian link logs as `member_invited` and an unlink as
`member_removed`, on the athlete.

Two things found while verifying, fixed. A person removing or demoting
themselves is no longer an Admin when the log insert runs, so the policy
would refuse it silently; both log through the admin client with the
caller as actor. And the guardian names come from `full_name` only,
never the email address (`loggedName`).

Screens. The profile gets an Activity section after Notes: the last five
with See All when there are more. `/roster/[id]/activity` is the
athlete's full log. `/org/[slug]/activity` is the whole org, with a
search over the summary and the person's name (`?q=`, shown past five
entries), 50 rows and then Show More (`?show=`). An Activity row sits
under Organization on More. Every entry is a Row when it has somewhere to
go and a static Card when it does not (a removed athlete, target or
member, a discarded document). Relative time for a week, then the date.

**Reason.** Dave's Stage 5 spec: know who changed what. The two layers
against text (a type and laws) because either alone fails: the type
stops a string, the law stops a note handed to a template as if it were
a name. A security-definer function for the family's message over
widening the insert policy: the policy would then admit any text under
any summary from a family session.

**Alternatives considered.** Owner only for the org screen: after
migration 0041 that is every Admin and there is no narrower level. Cascade
on `athlete_id`: Remove Athlete is a soft delete and history should
outlive a hard one, so it is `set null`. Filter chips by action and
athlete in place of search: search over the sentence and the name does
the same job with one control. Logging document deletes, notes, titles,
metrics, contacts and visits: not now, the enum stays open. Retention:
forever; the code law, not a grant, covers the service role.

**Consequences.** Migration 0044 is in `scripts/run_rls_test.sh` with a
block in `scripts/rls_test.sql` (a Viewer and an Athlete read zero rows
and insert none; an Admin's update and delete affect zero rows; a second
org's Admin reads nothing; the family function works for a linked
athlete only; anon refused, tested with `set role anon`). Laws:
`activityLaws.test.ts`, the activity block of `actionRun.test.ts`,
`moreLaws.test.ts`, and the last block of `pageRender.test.ts`, each
planted. `src/testing/pages.ts` gains `activity`, `activity-search`,
`activity-search-empty`, `athlete-activity` and `athlete-activity-empty`;
the fixture holds six rows on the fixture athlete, one about the org and
one for Elite, and none on the transfer athlete so the empty state
renders. Still owed: Phase 4 and 5 RPCs (assignments, View As) must
write their own log rows in their migrations; "Invited" reads slightly
off for linking a guardian who already has a login, and is one template
line to change; docs/BUSINESS_RULES.md lines on who reads the log and
what a summary may carry; `autofillLaws` (c) to name `athlete_checkins`
as well as `activity_log`.

## 2026-09-27: assignments, one family write more, and the file a family hands in

**Decision.** Stage 5 Phase 4, Dave approved the whole plan on
2026-09-27, so its recommendations are the decisions. An Admin gives an
athlete a piece of work with a due date; the Athlete login for that
athlete answers it; an Admin reviews it. Migration 0045 adds the `filed`
value to `doc_status`, alone in its file (the 0022 lesson: a new enum
value cannot be used in the transaction that adds it). Migration 0046
adds `assignments`, its three enums, the policies, the triggers, one
function and one storage policy.

The status set is `assigned`, `submitted`, `needs_revision`, `complete`,
`cancelled`. There is no in-progress status. **Overdue is never stored**:
it is a due date in the past on a row still assigned or needing
revision, computed by `computeOverdue` in `src/lib/data/assignments.ts`
each time a row is drawn, and Due Soon (seven days) the same way. A
column that said so would go stale at midnight and could be set wrong.
"Today" is the calendar day in `America/New_York`, because no per-org
timezone exists yet.

Access. Admins (owner, and a leftover staff row, which reads as Admin)
read, create and update their org's rows. The Athlete login reads only
its linked athlete's rows. A Viewer reads nothing from the table, and
the read policy is keyed to `_staff_org_ids()` rather than
`_member_org_ids()` so that stays true if the member helper is ever
widened. There is no delete policy for anyone: Cancel is a status and the
history stays.

The Athlete login writes to the table through one function only,
`public.submit_assignment`, security definer, `search_path = ''`, signed-in
callers only (revoked from anon). It checks the caller is linked to the
row's athlete and the athlete is not removed, that the row is assigned or
sent back, and, for a file, that the path is `<org>/family/<request>/<file>`,
that the caller owns the object, that it is not already filed, and the
bucket's size and type limits. It files a `documents` row (`status
'filed'`, `source_role 'parent'`), links it, sets the row to submitted,
and writes its activity line through `private.log_assignment_submitted`,
which takes only the id and writes one literal per kind ("Submitted the
upload assignment"). The note, the title and the athlete's name are not
in that line. The action `submitAssignment` reads the uploaded bytes with
the service role, in that one place, to run the shared acceptance check
and the hash; it returns nothing it read. A family still has no bucket
read.

The file. One new storage policy lets an Athlete login add an object
under `<org>/family/...` in the `documents` bucket, and nowhere else. The
`[2] = 'family'` segment is load-bearing: without it a family could drop
a file into a staff request folder that `processDocument` would later
read back. The `documents` table gets no family insert policy; the
function files the row. A filed document is never read by a model, never
appears under Needs Review and never has an Apply button. The documents
list shows it under Family Upload, and its own screen says what it is.
No Doc AI call happens on submission, and no email goes out.

Screens. The profile gets an Assignments section right after Advisor
(the three most urgent open rows, See All, New Assignment).
`/roster/[id]/assignments` is the whole list, grouped Open, Submitted
and Done; `/new` creates one; `/[assignmentId]` shows it, the file as a
row to the document, and the review: Complete, Needs Revision with a
required comment, and a confirmed Cancel. `/org/[slug]/assignments` is
the org-wide list: Submitted for Review, Overdue, Due Soon and Open, with
a search over the title and the athlete once there are more than five.
Today gains Submitted for Review and Overdue after Needs Follow-Up, each
only when it has a row. My Athletes says "N open assignments · N overdue
· N to review" per athlete. More gains an Assignments row under Program.
The Athlete login's athlete page gets Your Assignments above Your
Advisor: one link button per open row (Submit, or Resubmit on a row sent
back; the answer screen's button says Fix and Resubmit), a link row with no button for one already sent
(it opens the screen that says it is with an Admin), one line of text for
the complete ones, cancelled rows hidden. `/family/[id]/assignments/[id]` is
the answer screen: instructions, the reviewer's comment only on a row
sent back, a file field for an upload assignment, a note, one button.

**Reason.** Dave's Stage 5 spec: give an athlete work and see it come
back. The one function over a family insert policy for the same reason
as the message log line: a policy would admit any values in any column
from a family session, where the function admits a status change and the
fields it names. Computing Overdue over storing it because a stored flag
is wrong the moment the date passes.

**Compatible with the earlier decision against tasks on Today** (the
2026-09 entry "Today dashboard rebuilt around org/recruiting management,
not tasks/events"). That decision rejected add-a-task and add-an-event
widgets, life-management shapes with no owner and no athlete.
Assignments are athlete-scoped work between an Admin and a family,
created on the athlete's page, not on Today. Today shows only two
read-only sections of them, each present only when it has a row; there
is no add control on Today.

**Alternatives considered.** An in-progress status: rejected, nothing
would set it and it would make Overdue ambiguous. A stored `overdue`
boolean or a nightly job: rejected, see above. A family insert policy on
`assignments` or `documents`: rejected, see above. Widening `STORAGE_PATH`
(`documents.ts`) so `processDocument` could take a family file: rejected,
it would let a family reach the Doc AI path; the assignment action has its
own four-segment `FAMILY_STORAGE_PATH`. Labelling the profile button
"Assign" as the plan had it: it is "New Assignment", because the Advisor
sheet's trigger is the bare word Assign and two advisor laws tell the two
apart by it. Copying the athlete's name into the family's log line: the
existing 0044 law forbids a text-taking function writing a computed
summary, so the line is a literal per kind and names nobody.

**Consequences.** "A family writes exactly one thing" becomes two: a
message, and an assignment submission through the function (BUSINESS_RULES
and ARCHITECTURE say so; the older entries above stay as history). The
RLS suite asserts an Admin, a leftover staff row, the Athlete login (its
own athlete, another athlete, another org), a Viewer, a second org and
anon, and every one was planted and seen to fail. Laws: `assignmentLaws.test.ts`
(48 cases) and the last block of `pageRender.test.ts`; `src/testing/pages.ts`
gains eleven entries and the fixture seven assignment rows, a filed
document and a family storage object. Still owed: the storage `owner`
column is only tested against the local stub, so before this goes to a
real project confirm it is filled for client uploads; a Viewer's View As
(Phase 5) may need the function to refuse while viewing, which is a
later migration; a refused upload stays in the bucket because the action
cannot prove whose file it is; `todayIso()` needs a per-org timezone the
first time an org outside the Eastern zone joins.

## 2026-09-29: assignments hardening found in review

**Decision.** Three changes came out of the adversarial review of Phase
4. The Athlete login's storage insert policy admits only
`<org>/family/<request>/<file>`, exactly three segments, matching the
function's and the app's path pattern; a flat or deeper name is refused.
`submit_assignment` refuses an upload-kind row with no file and no earlier
one. An Athlete login cannot read a cancelled assignment through the API
(the read policy excludes it), not only on screen. Separately, the
Admin upload's duplicate check ignores a family's filed copy, since a
filed row has no Discard button and would strand the Admin.

**Consequences.** A filed document is still not removable by an Admin;
if that is wanted, `deleteDocument` must also clear the 4-segment family
bytes. The family folder is shared by every athlete login in an org; the
owner check on submit is what protects it. `submit_assignment` trusts the
caller's size, type and hash; a later hardening can cross-check the
stored object.

## 2026-09-30: View As (Phase 5) built and held until the end

**Decision.** View As is built, adversarially reviewed and pushed on
branch `claude/stage5-phase5-viewas` (migration 0074), and is not merged.
Dave, 2026-09-30: "We will do that at the very end we don't need it right
now." Production stays on migrations through 0046.

**Reason.** It is the one Stage 5 change that rewrites access rules (nine
helper functions, five read policies, 89 write policies including
`storage.objects`), and nothing else depends on it. Holding it removes the
riskiest step from this release.

**Checked before holding.** 0074 was dry-run against the real production
schema inside a statement that always rolls back: row counts for Admin,
Athlete and Viewer across 20 tables were identical before and after; an
Admin viewing as an Athlete saw the same rows the Athlete sees (0
mismatches); an insert while viewing was refused and an update changed 0
rows; nothing was left in production afterward.

**Consequences.** When it is picked up: merge the branch, apply 0074, then
check a file upload (the storage write rules change). No rollback
migration is written yet; it would restore the old helper bodies and drop
the extra "not viewing" condition. Open items from its reviews: activity
lines carry role literals, not names; an expired session shows no "ended"
notice; a removed-then-restored target resumes viewing within 30 minutes;
root not-found and error pages lack the banner.

## 2026-10-03: production QA fixes

**Decision.** Six findings from the 2026-10-01 production QA. (1, 2) Dave
Fisher twice in Advisors and both advisor pickers was a second account
(`dave@bffsa.org`, never signed in) holding its own Admin membership in
Bridge; the membership was removed in the database after checking nothing
was attached (no athletes, seat, Title or guardian link), and the account
and its 12 activity rows were kept. (3) Invite Athlete showed twice when
nobody was linked: the empty state and the button below it. (4) The page
reserved 56px for a 57px tab bar and nothing told the browser to scroll
targets clear of it; `.pb-bar` is 57px and `html` has `scroll-padding-bottom`.
(5) Every default date came from the UTC clock, so from about 8pm Eastern a
check-in defaulted to tomorrow; 28 places now ask `src/lib/datetime/today.ts`
for the org's day, and `src/laws/dateLaws.test.ts` refuses the UTC form.
(6) Campaigns screens existed but were unreachable on an org with no gifts
or campaigns: there is now a Campaigns list (`/fundraising/campaigns`), the
overview always shows the Campaigns section with an "Add the First One"
action, and the empty Fundraising screen links to Campaigns and Pledges.
`/org/:slug/campaigns` redirects to it.

**Consequences.** The time zone is still one constant (`America/New_York`).
`dave@bffsa.org` remains an Admin of the Elite Squad org. Held by
`src/laws/qaFixes.test.ts`.

## 2026-10-03: browser tests (Playwright) and the action tests

**Decision.** `npm run e2e` drives the real app in a browser through four
flows: magic-link sign-in, a document from upload to Apply (and Undo),
matching (metrics, preset, Recalculate All, Add Target) and fundraising
(campaigns, donors, pledges: create, edit, remove, and the validation a
person hits). It runs against the app built with FIXTURE_MODE and
FIXTURE_PERSIST (`scripts/e2e/serve.sh`): the Supabase client, the service
role and the model caller are all swapped for in-memory stand-ins in
`next.config.ts`, and a record a test writes is still there on the next
screen. The 16 server actions that nothing executed are held by
`src/laws/fundraisingActions.test.ts` and `src/laws/otherActions.test.ts`.

**Reason.** The unit laws prove the glue; nothing had proved a person can
get through a screen. The fixture build means the suite needs no database,
no email and no AI account, and cannot spend money: the model seam has no
SDK in it, and uploads to Storage are intercepted by the tests.

**What it is not.** It does not test Supabase: row-level security is
`src/laws` and `scripts/rls_test.sql`, and a real session cookie is
Supabase's. It cannot be pointed at a deployed app (the stand-ins and the
`fixture_user` cookie exist only in a fixture build). The Doc AI reading
quality is decided by file name and size (e2e/support/files.ts checks the
rule and says so if it changes).

**Found on the way.** A board's minimum seats cannot be set to 0 although
the validation message says "zero or more" (held as an expected failure in
`otherActions.test.ts`); a failed `deleteDocumentAndLeave` does nothing and
says nothing; the fake client did not give `docai_usage` rows a
`created_at`, so a logged call was invisible to the monthly total in tests.

## 2026-10-03: board seats of zero, and a refused document delete says why

**Decision.** Two defects found while writing the action tests are fixed.
(1) The board form read its seat counts as `Number(x) || default`, which
treats a typed 0 as blank (and text as blank), so a minimum of zero could
never be saved although the database allows it and the message said "zero
or more". Blank now takes the tier's default and anything typed is a number:
0 is accepted for the minimum, text is refused, and a maximum must be at
least 1. (2) `deleteDocumentAndLeave` did nothing, and said nothing, when
the delete was refused (a document not yet discarded, a row that would not
delete). It now goes back to the document with the reason in a warning at
the top, or to the Documents list when the document is no longer there.
Both pages read the reason from `?error=`, the way the rest of the app
reports a refusal.

**Consequences.** Held by `src/laws/otherActions.test.ts` and
`src/laws/qaFixes.test.ts`; the expected-failure that recorded the seat bug
is now an ordinary test. The reason is passed as text and rendered as text,
as every other `?error=` is.

## 2026-10-03: QA round 3 (one fit score, clearer messages)

**Decision.** (1) The target page scored the pair live from the athlete
row alone (no logged metrics, grades, preset, positional need or applied
aid), so it showed 68 where every list, built from the stored fit, showed
78. A target screen now reads the stored fit and, only when none exists,
computes with the same inputs a recompute uses (`loadFitForPair` in
`src/lib/data/fits.ts`); `loadTarget` and the target page both use it.
(2) The Athletic warning "No measurables on file" is said only when
nothing is logged; numbers that do not apply to the position (FB velo on a
shortstop) now say so and name what the position is scored on. (3) The
Advisor picker (add-athlete dropdown and the Assign/Change sheet) shows
each Admin's email, so two people with one name can be told apart. (4)
GPA is rounded to two places on the way in and on the way into the Edit
form, so a float tail (3.900000095367432) cannot be stored or shown; the
column was already numeric(3,2) and no float column exists. (5) A target
touched today reads "updated today", not "no update in 0 days".

**Investigated, no code change.** Doc AI budget: both orgs hold the
default 2000 cents; nothing in the code, no cron and no route writes the
budget or spends in the background. Spend rows come only from document
uploads (8 uploads by the elite-squad QA run on 2026-10-03, about 23
cents). The budget form has no audit trail, so who set $25 first cannot
be known. Preferences: no such screen or reference exists in the repo.

**Consequences.** Held by `src/laws/qaFixes.test.ts`, each case proven by
planting the old behavior and watching it fail.

## 2026-10-04: tab bar lifted, and screens stop narrating the obvious

**Decision.** (1) The fixed tab bar now pads its bottom by the home
indicator plus 12px (`.pb-tabbar`; installed to the home screen, the
24px floor plus 12px), and every screen reserves 69px plus the inset
instead of 57px, so the last row still scrolls clear of the bar. Dave:
the tabs were "jammed against the bottom edge". (2) Copy audit, every
screen: a line stays only if the person needs it to finish the action.
Removed: example hints on obvious fields (Name, Position, Grad Year),
hints that restate the label or describe how the app works inside,
screen ledes that restate the title ("Every school on file"), menu-row
subtitles that restate the row, paragraphs under an empty state that
repeat its title, and instruction notes about the screen. Kept: formats
people get wrong (Term "25-26 S1", SAT range, comma lists, units),
consequences that cannot be undone or move many records (Merge Into,
Saving rescores every match, Zero turns document reading off), what a
disabled path needs ("Not listed? Invite them under Members first"), and
the plain statuses.

**Consequences.** Held by `src/laws/qaFixes.test.ts`. A new hint or lede
should clear the same bar: could the person finish without it.

## 2026-10-05: launch gates, engineering items

**Decision.** Worked the engineering launch gates and recorded the result in
`docs/LAUNCH_GATES.md`: test data removed from production (three soft-deleted
test athletes with their rows, two test donors; the five Oct 1 test entries
on a real athlete's activity page left because Dave declined that delete),
the Oct 2 uploads confirmed not to have touched any real athlete, backups
and PITR left as an open item (not readable from the available tools),
Supabase email found to be on the built-in mailer with the rate limit
already refusing real sign-in requests. In code: a refused email send now
says to wait a few minutes instead of "email rate limit exceeded"; the fake
Supabase client gained password sign-in, sign-out and an email failure
switch so the account lifecycle is held by `src/laws/lifecycleLaws.test.ts`;
`scripts/access/probe.mjs` is the production access probe, dry run by
default, run only with Dave's approval.

**Consequences.** Nothing was done to Supabase Auth settings (template,
redirect list, SMTP) or to backups; those need Dave in the dashboard.

## 2026-10-08: Doc AI rebuild, Piece 1: the vault and its five states

**Decision.** Every upload is kept for good and moves through five states:
Uploaded, Processing, Needs Review, Ready, Archived. Migration 0048 adds a
`lifecycle` column next to the old `status`, which stays the reader's own
state so review, apply and undo do not move. Seven formats are accepted
(PDF, Word, Excel, CSV, JPG, PNG, TXT), checked by extension and by bytes on
the browser and again on the server. The original is stored untouched; a
tagged photo also gets a shrunk reader copy so the old path reads as before.
Nobody can delete a document or its file from the app (policies dropped,
grant revoked); the one removal is an upload that never got a row, through
the service role, inside this org's folder, never a file a row names. Three
database triggers hold it: an insert needs the file to exist, the original
record never changes, and the lifecycle moves only along seven allowed
pairs. Ready is only ever a person's tap. A file that does not look like its
type, a reader error and a timeout all end in Needs Review with the reason
(`Did not look like Transcript`); nothing is a rejection. The same bytes
twice are stored and say so, not read again. No type chosen means stored and
straight to Needs Review. Discard also archives. Old rows map: processing,
pending, applied, failed and filed to Needs Review, discarded to Archived;
nothing becomes Ready.

**Reason.** Dave's brief for the rebuild: originals permanent, no orphans in
either direction, no destructive rejection, five visible statuses.

**Alternatives.** Replacing `status` (breaks the old flow); letting the
reader mark Ready (a person decides); refusing duplicates (throws a file
away); a delete for admins (not wanted).

**Consequences.** GIF and WebP are no longer accepted. The bucket's limit is
unchanged at 10 MB; its allowed types went from 5 to 9. A browser tab closed
between the upload and the check can leave an unregistered file;
`scripts/list_unregistered_uploads.mjs` lists them and deletes nothing.
Production migration only after a backup or point in time recovery for
emllcefqxyxyhqolrllo is confirmed. View As (0074) is not merged; its
rebase conflicts are fixed when it is.

## 2026-10-10: go-live data moves, admin photos, board meetings

**Decision.** On Dave's word (2026-10-10) three data changes ran on
production from the guarded scripts in `scripts/launch/`: the 16 prepared
files went back to Needs Review and their 16 Oct 9 copies to Archived (one
activity row each, no actor, because nobody tapped it in the app); Ricky
Perez and Frailyn Capellan were added as Active Bridge athletes; the
`documents` bucket limit went from 50 MB back to 10 MB. Two features were
built for the people who will run the org from the app. Migration 0049
gives each membership one photo: a private `member-photos` bucket, JPEG
only, 1 MB, shrunk in the browser to a 512 px square, uploaded by an Admin
straight to the bucket under the org's own folder, checked on the server
(path shape, folder, JPEG bytes, size) before the row points at it, and
served only through `/org/<slug>/members/<id>/photo` to people in that
org. Migration 0050 adds board meetings (title, date, optional board,
where, notes) and links them to documents already in Documents. Both
tables are Admin only, cross-org links are refused by triggers, and
removing a meeting never touches its documents.

**Reason.** Dave: headshots and the Development Board go "IN the app.
They'll be admins and I'll control their access"; meeting materials:
"Build the feature"; file size: "your call". 10 MB is what the app and
migration 0029 already enforce, so the bucket now agrees with them.

**Alternatives.** Photos as a server action body (refused by the laws: no
file bytes through an action); a public photo bucket (photos are of
people, kept private); copying files into meetings (two copies of one
file; a link keeps one original).

**Consequences.** Viewers do not see meetings; opening them to Viewers is a
policy change and Dave's call. 0049 and 0050 are applied to production only
at merge and only after a backup or point in time recovery is confirmed.
Both have down scripts in `scripts/down/`.

## 2026-10-10: every authority change asks, logs and can be undone

**Decision.** Dave's standing rule from 2026-10-06, enforced: every
authority decision is a setting an Admin can see, change and undo in the
app. An audit of the code found no automatic assignment and no hardcoded
person, but found one-tap changes and silent side effects. Now: the
Advisor sheet (athlete page, member page) and a new Steward sheet (donor
page) open a confirm step before writing; Admin and Viewer are confirms
that say which athletes lose their advisor; Assign Ticked Athletes and
Link Sign-In confirm; removing someone says who loses their advisor. An
advisor or steward change offers Undo back to whoever it was. Every
change is logged, side effects included: one advisor_cleared row per
athlete when an Admin is demoted or removed, and new actions (migration
0051) for Titles, seat links, stewards and the org's settings and Doc AI
budget. A donor's steward, a column since 0012 that nothing showed, is
now shown and set on the donor page. Settings shows whether this org may
edit the shared school directory.

**Reason.** Dave, 2026-10-10: "No silent assignments, no hardcoded names,
no one-click changes without confirmation."

**Alternatives.** Making the shared-directory flag editable per org (a
change reaches every org in the app, so it stays read only and set for
the whole app); making role-to-permission mapping editable (the three
access levels are fixed by Dave's 2026-09-27 decision).

**Consequences.** Saving a Title, the modules or the budget is a Save on a
form, not a one-tap change, and is logged rather than confirmed. Mark
Ready and Apply on a document are content decisions, logged and undoable
(Archive, Undo and Discard), and unchanged. Laws:
`src/laws/authorityLaws.test.ts`, each planted and seen to fail.

## 2026-10-10: a hand-made view that skipped row security is closed

**Decision.** `public.needs_review_shelf`, created on production outside
the migrations, ran with its owner's rights and was readable by the
signed-out role: 17 Needs Review file names and review reasons across
orgs. Migration 0052 makes it run with the caller's rights and revokes
access from the signed-out and signed-in roles. Not dropped: it is not
ours to remove, and nothing in the app reads it.

**Reason.** Supabase security advisor, level ERROR, confirmed by reading
it as the signed-out role.

**Consequences.** A new law (`migrationLaws.test.ts`) refuses any view in
a migration without `security_invoker = true`. A view made by hand on
production is outside what the laws can see; the security advisor is
the check for that, and should be run after any manual change.

## 2026-10-10: backend audit fixes F-01 to F-05

**Decision.**
- F-01 (critical): a reading made by the stand-in can never be applied.
  Migration 0053 adds a database trigger that refuses `applied` on a
  document whose `read_by` is `stub`, on insert or update, from any
  client. `src/laws/stubApplyLaws.test.ts` fails the build if any code
  path writes `applied` without calling `applyGate` in the same function.
- F-02: previews never touch production. `vercel.json` builds only
  `main`, and `src/proxy.ts` refuses every request on a preview build
  unless `PREVIEW_DATABASE_OK=1` is set for a preview with its own
  database. Vercel's Preview environment still holds copies of
  `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY` and `DATABASE_URL`;
  removing them is a dashboard change for Dave.
- F-03: `migrations/APPLIED.md` records every migration's production
  status with the history entry that proves it; `appliedLaws.test.ts`
  fails the build when a migration has no row.
- F-04: checked on production 2026-10-10 and not true any more: the
  Anthropic key has been set since 2026-09-21, there are 0 stub readings,
  and the 5 real readings on file were held for review by the model
  itself. Nothing to recover, nothing to spend.
- F-05: every real model call passes a per-org rate limit first (20 per
  10 minutes, 60 per hour), counted from the call ledger, in the one
  function that builds the paid caller. The monthly cap stays as well.

**Reason.** Backend audit 2026-10-06, Dave's pass-off 2026-10-10.

**Consequences.** Pull requests no longer get a Vercel preview build, so
`npm run qa:check` and the live driver are the pre-merge checks.

## 2026-10-10: document types the reader never reads, and the chosen type sticks

**Decision.** Migration 0054 adds `documents.filed_as` (Board Document,
Athlete Profile, Other): picked on upload or later on the document
screen (File As), stored and labelled, never read. The six reader types
stay the reader's. Every screen now shows the type a person picked when
the reader could not read the file or settled on nothing: before, a Word
file tagged Transcript read as No Type.

**Reason.** Alfred, 2026-10-10: 13 of the 16 prepared files had no fitting
type, and Transcript did not visibly stick after upload.

**Alternatives.** New reader categories for bylaws and profiles (they have
no reading schema and nothing on an athlete to fill).

**Consequences.** Filing never changes a document with a reader type, and
never touches the stored file.

## 2026-10-10: Alfred's production audit, every item answered

**Decision.** Migration 0055 adds two document moves: Ready back to
Needs Review (Move Back to Needs Review, the undo for Mark Ready) and
Needs Review to Processing (Read Again, on demand, same budget and rate
limit as an upload). The Advisors count names its rule (only athletes
still being recruited) and opens exactly those athletes on the roster.
Sign-in has Forgot Your Password (the emailed link) and More has Set
Password. Doc AI Spending shows the rate limit. Members shows what each
access level sees, in place of View As.

**Reason.** Dave, 2026-10-10: fix every item in the audit.

**Alternatives.** View As (0074): still cut by Dave, so the access guide
documents it instead. A separate meeting photo field: meetings already
attach any document, JPG and PNG included.

**Consequences.** The lifecycle law and the RLS suite now hold nine
moves. Applied migrations are checked in migrations/APPLIED.md and
Supabase, documented in the runbook.

## 2026-10-11: the live check of the audit fixes, four more

**Decision.** Read Again shows on every document in Needs Review or
Ready; when it cannot run it stays visible, switched off, with the one
thing to do (pick a reading type, upload a PDF or image, undo the
apply). A Ready document reads again by moving back to Needs Review
first. The Advisor Hub (/advisor-hub, linked from Advisors) lists who is
due for a check-in, the no-advisor count and the latest check-ins.
Check-ins carry one photo (migration 0056, a private bucket, staff only,
the 0049 pattern) on the new form, the edit form and a new check-in
page. Organization Settings shows Database Updates: the repo ledger
checked against the database's own history (migration 0057, an Admin
only function returning versions and names).

**Reason.** Live verification of PR #9 found Read Again hidden on most
documents, no Advisor Hub page, no photo on a meeting, and no way to see
applied migrations in the app.

**Alternatives.** Photos as attached documents (rejected in the check:
it wanted the photo on the check-in). Reading APPLIED.md at run time
(the file is not in the serverless bundle); a generated copy with a law
instead.

**Consequences.** A new migration means updating APPLIED.md and running
scripts/gen_applied_ledger.mjs.

## 2026-10-11: a document can be about an athlete

**Decision.** Migration 0058 adds documents.linked_athlete_id: an
optional athlete picked on the upload form or on the document screen
(Athlete, with No Athlete for org-wide files like bylaws). The athlete
page lists their documents: the linked ones and the ones a reading was
applied to. A link or unlink is logged (document_linked).

**Reason.** Dave, 2026-10-11: a document could only be typed, so athlete
pages showed no documents.

**Alternatives.** Reusing athlete_id. Rejected: athlete_id is where a
reading was applied, and Undo clears it, which would erase a person's
link; a pending reading with athlete_id set would also read as matched.

**Consequences.** Two foreign keys now run from documents to athletes,
so every athletes embed on documents names documents_athlete_id_fkey (a
law enforces it); that change shipped first (PR #11) so production never
saw an ambiguous query. A link widens no access: the documents policies
are unchanged, and the athlete page is Admin only. Picking an athlete on
upload never pins or steers the reader.

## 2026-10-11: athlete pages show the record; no document is out of reach

**Decision.** The athlete page opens with Athlete Info: every populated
field on the record (status, advisor, sport, position, level, class,
school, height and weight from the newest metrics, GPA, test scores,
transfer facts, enrollment and draft facts, goal, budget), empty ones
left out (src/lib/athleteInfo.ts). Advisor follows it. The Documents
screen has four views (All, Needs Review, Ready, Archived) as count
tiles, search across whichever is open, and loads every document.

**Reason.** Dave, 2026-10-11. The Documents list loaded only the newest
60 rows, so on production (about 150) every older document, archived
or not, was missing from the list and from search.

**Consequences.** The athlete record has no email, phone, height or
weight columns; contact details stay under Contacts, and height and
weight come from logged metrics. The old ?archived=1 address opens the
Archived view. The athlete page already listed every state of an
athlete's documents; what was missing on production was the link
(most documents are linked to no athlete).

## 2026-10-11: Doc AI holds a reading to the page

**Decision.** Athlete Profile is a reading type (migration 0059; rows
filed as it before read as it). A recommendation with no readable
signer is a reading, not a failure, and any reading whose one field the
schema refuses keeps the rest as a partial reading held for review.
The reading prompt no longer carries the roster's names; names and
schools must be copied from the page, and the model quotes the line
each came from. A value it cannot quote costs 0.25 confidence and holds
the reading for review. Read Again compares the new reading with the
one it replaces on student, school, college, recommender, role and
class year, and says what changed at the top of the document.

**Reason.** Oct 11 live test: six profiles unreadable, one letter
failing on every attempt, and re-reads naming schools printed nowhere
on the file.

**Alternatives.** Sampling settings (the model rejects them); checking
values against the file's own text (no PDF text extraction in the app
yet, and a scan has none); a second verifying model call (doubles the
cost of every reading).

**Consequences.** The quote is the model's own, so this catches a value
it cannot point to, not a determined fabrication; a human still
approves every reading before it lands.

## 2026-10-11: every document runs through Doc AI

**Decision.** Board Document and Other are reading types (migration
0060) with their own schemas; a document nobody typed is read as Other,
and the reading suggests the type it should be filed as. Both are
reference readings: never applied to an athlete, always waiting in
Needs Review, and Mark Ready is the person's approval. Word (.docx),
Excel (.xlsx), CSV and text are turned into text on the server
(src/lib/vault/textExtract.ts, no new dependency: a small zip reader
over Node's zlib) and sent to the model as a text document. Old .doc
and .xls are stored but not read, and the upload form says so before
upload. Rows filed as Board Document or Other before this read as those
types on Read Again. Existing documents were not re-read in bulk: each
reading is a charge against the monthly budget, so that is a person's
call, one Read Again at a time.

**Reason.** Dave, 2026-10-11: every document in the app runs through
Doc AI.

**Alternatives.** mammoth and SheetJS for DOCX and XLSX (two
dependencies for what a few dozen lines do); converting old .doc and
.xls (needs LibreOffice on the server).

**Consequences.** The review flow and the Doc AI Spending accounting are
unchanged: one charged call per reading. Long files are cut at 150,000
characters and the reading says so.

## 2026-10-11: documents get a real Delete

**Decision.** One server action, deleteDocument, removes a document for
good: the row and its readings, its stored files, its athlete link and
its place on any meeting. Admins only, behind a confirm that names the
file and says it cannot be undone, with the button labelled Delete.
It runs through the service role after the Admin check; the table and
the bucket still carry no delete policy, so nothing signed in can
delete directly. Archive is unchanged. Logged as document_deleted
(migration 0061).

**Reason.** Dave, 2026-10-11. This reverses the 2026-10 rule that
originals are permanent (migration 0048), on his word.

**Guards.** A reading still applied to an athlete is refused until it is
undone, so no Undo is ever lost. A stored file another document still
points at (a duplicate upload) is kept. Spending history, course rows
and assignments keep their own data and lose only the pointer.

## 2026-10-13: board seats link to donors by exact name, and give/get steps back a year

**Decision.** The board page offers every unlinked seat whose name is
exactly one donor's name (case, accents and punctuation set aside) as
one confirmed step, Link Them, logged per seat (migration 0062). Two
donors of that name, or none, is left for a person to pick on the seat.
Boards, each board, Every Seat, each seat and the Fundraising overview
gain Show <year before>, and the year carries between give/get screens.

**Reason.** Every Bridge seat was unlinked, so the Board view read $0
given and 0% of give/get (Dave via Alfred). Once linked it still read $0
for 2026, because every Bridge gift on file is 2024 or 2025 and the
screens only ever showed the current year.

**Consequences.** Five of six seats linked on production. Dave Fisher's
seat has no donor record and stays unlinked until one exists.

## 2026-10-13: an Athlete login reads columns, not whole rows

**Decision.** Migration 0065 takes the family clause off the read
policies of documents, recruiting_targets and target_visits. An Athlete
login reads them through four security-definer functions (migration
0063)
(family_targets, family_target_visits, family_documents,
family_document_twin) that return only what the Athlete screens show,
loaded through src/lib/data/familyReads.ts. Migration 0064 makes the
Viewer's member_giving return nothing when the org runs no Fundraising.

**Reason.** Role audit, 2026-10-13. Row-level security picks rows, never
columns. With the anon key an Athlete login could read a document's
reading (whose candidates name other athletes, all minors), a target's
notes and coach, and a visit's notes, none of which its screens show.

**Alternatives.** Views over the tables (refused by the views law, which
holds every view to the caller's rights); moving the staff columns into
side tables (touches every staff screen and action).

**Consequences.** familyReadLaws walks every family-reachable screen and
loader for a direct read of the three tables. Staff reads are unchanged.

## 2026-10-13: document approvers are a setting, with nobody named

**Decision.** Doc AI piece 7 is built as a mechanism with no names in
it. Migration 0067 adds doc_approvers (one Admin per org per area:
academic for transcripts and recommendations, eligibility for test
scores, financial for aid letters and offers) and documents.approved_by
and approved_at. An Admin names, changes or clears each area under
Organization Settings, Document Approvers, through a confirm naming the
person and the area; each change is logged and offers Undo. With an
area's approver named, only they mark its documents Ready: everyone
else sees "Waiting on <Name> to Approve", the server action refuses
them, and a database trigger refuses the move as a backstop. With
nobody named, any Admin marks Ready with one tap, as before. A demoted
or removed approver's areas clear, one log row each. The type-to-area
map lives in src/lib/documents/approvers.ts and in 0067's
private.doc_approval_area; a law holds the two equal.

**Reason.** The roadmap names three approver roles and Dave has not
named anyone. Building the switch now means naming someone later is a
settings change, not a build, and the authority rule (2026-10-06) says
who holds such a role is a setting an Admin sees, changes and undoes.

**Alternatives.** A per-document approval list (more than the roadmap
asks; nobody has asked for sign-off by more than one person per area);
an approval step separate from Ready (a sixth lifecycle state, which
every list and the vault trigger would have to learn).

**Consequences.** 0067 is pending: it must be on the database before
this code deploys, because Mark Ready, Move Back to Needs Review and
Unarchive write approved_by. NCAA documents have no type of their own
yet, so only Test Scores fall under eligibility. Piece 8's "personal
uploads" is still unspecified.

## 2026-10-13: an Athlete login sends documents on its own; the family folder is per athlete

**Decision.** Doc AI Piece 5. An Athlete login sends a PDF, JPG or PNG
for its own athlete outside any assignment, from Send a Document. The one
write is family_send_document (migration 0066), security definer, modelled
on submit_assignment: the file is filed (status filed, Needs Review,
shown as an Athlete Upload), never applied and never read on its own. An
Admin's Read Again reads it, and any filed assignment file, charged like
any reading. The family folder's insert policy now admits a file only
under `<org>/family/<athlete>_<request>/`, the athlete one the login is
linked to; the assignment upload builds its folder the same way.

**Reason.** Dave's Piece 5 (family uploads). Before 0066 a family login
could write anywhere under its org's family folder; the folder now names
the athlete it is for, so the database can hold it to that link.

**Alternatives.** Reading the file on arrival (no Doc AI spend from an
Athlete login, so no); a form on the athlete page itself (the page keeps
no form, a law says so); leaving the folder open (the function checks the
link anyway, but the bucket would still take files nobody can file).

**Consequences.** Deploy the app before applying 0066, or an older page's
assignment upload is refused by the bucket. A document Read Again leaves
the family's list unless the reading is applied to that athlete, since the
family list follows athlete_id (unchanged from assignment files).

## 2026-10-13: how 0066 to 0069 went onto production

0067 and 0069 went on before the deploy (the code writes their columns).
0066 went on after it, without its storage policy statement: 0068's
policy replaces that statement anyway, and the policy drop could not be
applied through the database tool (it waits for an approval that did not
come through). 0068 is pending for the same reason. Until it is on, the
family upload folder keeps 0048's rule (any folder under the org's
family folder, PDF/JPG/PNG, family logins only), under which both the
assignment upload and Send a Document work.

## 2026-10-13: one master account per org decides who has access

**Decision.** Dave: "Keep advisors as Admins, and make me the master
account to control everyone's access levels." Migration 0070 adds
orgs.master_user_id. While it is set, only that Admin invites, resends an
invite, changes a role or removes someone; any other Admin is refused
before any write with "Only <Name>, the master account, changes who has
access." and the members screens hide those controls behind a note
naming who sets access. Leaving on your own is still allowed. Titles,
names and photos stay with every Admin. Null keeps the old rule (any
Admin). The master hands it to another Admin from Organization Settings
(confirm naming the person, logged as master_transferred); while nobody
holds it, an Admin may take it for themselves only, same confirm and log.
The database holds the master to an Admin of that org and refuses
demoting or removing them until they transfer it. In the same migration,
family_documents stops returning recommendation letters, and the Athlete
login's send screen stops offering the type.

**Reason.** Advisors need Admin to do their work, so access control
could not stay "any Admin". One named person is the smallest rule that
gives Dave control without a new role.

**Alternatives considered.** A new role above Admin: rejected, it would
reopen the fixed role names (2026-09-27). Making advisors Viewers:
rejected by Dave.

**Consequences.** Production's master is set by hand after 0070 is
applied (no ids in migrations). 0066's family_send_document still accepts
'recommendation' from a hand-built request; the screen never offers it,
and the family would not see it on their list.

## 2026-10-13: Dave's two logins merged into dave@bffsa.org

The Gmail login held all of Dave's work (712 log rows, 142 uploads). It
took the address dave@bffsa.org and the bffsa login's password; the old
bffsa login was renamed "Dave Fisher (Old Login)", locked and moved to a
dead address. History was not rewritten. Old values are kept in
private.account_merge_20261013 for reversal.

## 2026-10-14: Bulk actions use one kit pattern and never bypass a single-record rule

Decision: multi-select with a bar (BulkSelect) on Assignments, Documents,
Athletes and Targets. A bulk action calls the same rules as the single
action and skips, with a count, any record the single action would refuse
(approver gate, placed athletes, Committed or Offer targets, submitted
assignments). Statuses that need facts (Committed, Enrolled, Graduated,
Drafted, Offer) are not offered in bulk.
Reason: Dave runs dozens of athletes; one at a time is too slow, but a
shortcut must not loosen a rule.
Consequences: migration 0071 adds an Admin delete policy on assignments
and lets an open assignment without a file move athletes; 0072 adds the
`document_typed` log action. Delete of assignments and targets has no undo.

## 2026-10-15: Doc AI Piece 2 merged; View As stays a separate decision

Decision: Piece 2 (branch `claude/docai-piece2`, 2026-10-08) is merged onto
main with its migration renumbered 0049 to 0073 (0049 on main is member
photos). Main's behaviour was kept wherever the two overlapped (bulk
actions, titles, the athlete picker's confirm step, the athlete link).
Reason: Dave asked for everything on main.
Consequences: a confirmation sets the athlete link (migration 0058) when
it would not move a link a person chose; the suggestion columns are
additive; the migration must be applied before the code that reads them.

## 2026-10-15: Needs Review includes unconfirmed Who, backfill is filename-only

Decision: a Ready document with an unconfirmed Who suggestion appears in the
Needs Review view without changing its lifecycle. Existing documents were
backfilled from file names and the live roster, not file contents.
Reason: Needs Review read 0 because only new uploads enter it; flipping
stored lifecycle state of reviewed documents would be a silent data change.
Alternatives: move them to needs_review (rejected: destructive, no undo).
Consequences: the backfill is a data update with no migration; run the bulk
Suggest action to refine from file text. There is no bulk Confirm yet.

## 2026-10-15: View As merged and applied

Decision: View As (built 2026-09-30, held) is merged onto main as
migration 0074 and applied to production. Dave lifted the hold.
Reason: Dave asked for everything on main; the hold was his, and he
removed it.
Checked first: the full RLS suite on a real Postgres (View As proofs plus
a down, snapshot comparison and re-apply); on the production schema, inside
statements that always roll back, the write-policy gate (101 policies) went
on and came off with 0 policies different, the nine helpers and five read
policies were restored with 0 differences, and the four definer writers
(create_org, log_family_message, submit_assignment, family_send_document)
returned to their exact production text.
Changes since the branch: the migration was renumbered 0047 to 0074; its
section 8 now carries current bodies (member_giving keeps the Fundraising
module check from 0064; family_send_document is guarded); every action
added since the branch was cut begins with `await requireNotViewing()`.
Consequences: a new write policy, definer writer or server action that
skips the gate fails a law. Reversal is `scripts/down/0074_view_as_down.sql`.

## 2026-10-15: bulk Suggest has an Undo

Decision: a bulk Suggest remembers each document's suggestion from before
the run (`documents.suggestion_before`, migration 0075) and the notice
carries an Undo (`undo=<run>.<ids>` in the address, like the advisor change).
Undo restores exactly that run's documents; a document a person confirmed
since, or that a later refresh changed, is left as it is.
Reason: Alfred's live test found a bulk change with no way back, while a
single Confirm has one.
Consequences: a bulk Suggest links and confirms nothing, so Undo unlinks
nothing. A single Suggest Again clears the remembered state.

## 2026-10-16: add an advisor without an invite

Decision: Adding an Admin has two ways, chosen on the form. "Add Without
Inviting" (the default) creates the account with `auth.admin.createUser`
(email unconfirmed, no password) and the org membership, and sends nothing.
"Send an Invite Email" is the old invite, unchanged.
Reason: Dave (2026-10-16) wants to assign athletes to someone before that
person ever hears from the app. An advisor is an Admin member whose id sits
on `athletes.advisor_id`, so the account has to exist first.
Claim: when the person signs in with the email Dave typed, Supabase finds
this same auth user, so every assignment and all history are theirs and no
second advisor exists.
Consequences: a Viewer or Athlete is always invited. The law against minting
credentials now allows `createUser` in `members.ts` only, with
`email_confirm: false` and no password. The Members and Advisors lists call
people who have not signed in "Waiting to Sign In". Phone numbers are not
stored (no column); name, email and title are.

## 2026-10-17: an advisor can be added with no email

Decision: on "Add Without Inviting" the email is optional; a name is then
required. The account needs one address, so a placeholder
(`advisor-<id>@no-email.invalid`, `src/lib/org/noEmail.ts`) stands in and is
never shown ("No email on file"). "Send an Invite Email" and Viewer and
Athlete invites still require an email.
Consequences: such a person is assignable at once. They cannot sign in until
a real address is on their account; there is no screen to set it yet, so
that piece is built (2026-10-17): see below.

## 2026-10-17: add an email to an advisor who has none

Decision: a person who has never signed in gets an Email section on their
Members page (Master Account only). Saving puts the address on their
existing account (`auth.admin.updateUserById`, `email_confirm: false`, no
email sent). When they sign in with it Supabase finds that same account, so
their athletes and history are theirs and no second advisor exists.
Refused: an address that belongs to another account (accounts are not
merged here), one that is not valid, and a person who has already signed in.
Consequences: the law against minting credentials allows `updateUserById`
in `members.ts` only, for an email on an unconfirmed account.


## 2026-11-28: B1, matching can be trusted

Decision: overall follows the active preset with the formula shown; bands Safety 75, Target 55, Reach 40, under 40 not a match; national matching with a per-athlete region; one standard 4.0 scale for every school.
Reason: Dave's B0 picks of 2026-11-22, carried by Alfred's B1 order and Dave's Nov 28 finish order. The Nov 21 audit found the overall read as academic alone with placeholder 50s, and matching looked Northeast-only.
Found while building: the region limit was data, not code. 516 schools hold their state only in `location`, so the region and state filters never saw them; the engine already scored every school. Fixed by reading the state from location, not by rewriting school rows (B2 owns school records).
Consequences: the "Fit" tag is now "Target"; vetoed and under-40 schools are counted, not listed; stored rows keep their score and get their band on read, so no recompute is needed for the bands. The order's example "about 63" is exactly 62 (61.7).

## 2026-11-28: B2, one school database, one count

Decision: merged the three duplicate pairs into the record that carried the school's data, under Dave's names (B0 pick 6): SUNY Brockport into State University of New York at Brockport, Post into Post University, St Johns University into St. John's; renamed University of Northern Alabama to University of North Alabama and Manhattan to Manhattan University. Cleaned ten second spellings of conferences to one each. Removed the Major filter while no school lists majors (it shows again on its own when majors are on file).
Before: 638 school records, no total shown anywhere; three duplicate groups of two; 97 conference spellings. After: 635 schools, 87 conferences. Each duplicate held one Committed target and nothing else (no notes, coaches, contacts or transfers); the three targets moved to the kept record, so targets stayed 15. Coaches: 1,461 on file across 491 schools, which confirms the September figure.
Also on file and left alone: Rhode Island and Rhode Island College, North Central College and North Central University (two real schools each).
Consequences: the Schools page states the school total and the coach total; a single athlete's count reads "N Schools Scored for This Athlete"; school detail stats show only when the record has a value; a save or import cannot bring back a second conference spelling (`src/lib/schools/conference.ts`).

## 2026-11-28: B3, documents behave

Decision: one status per document, read from its lifecycle (`documentState`, `src/lib/vault/lifecycle.ts`); a Ready document waiting on someone to confirm who it is about stays under Ready with its question, never also under Needs Review. A file already stored (same bytes in the org, or same name and size for the same athlete) is refused before a second copy is kept, naming the document on file. An athlete picked in the Documents upload picker is confirmed, like an upload from the athlete's page, so there is no extra Confirm step. Dave's approver ruling: the Master Account and the athlete's advisor mark Ready, an area approver may approve their area too, the Master Account approves anything and takes back any approval, and only the Master Account or whoever approved takes an approval back (app: `readyRefusal`; database: migration 0080). A document shows who it is waiting on, never "Nobody Yet"; documents with no title show their file name made readable.
Before (production, 2026-11-28): 139 documents by lifecycle: Needs Review 1, Ready 60, Archived 78. The Documents page listed 15 of the 60 Ready under Needs Review as well (14 proposed, 1 ambiguous identity). After: the same 139 records, unchanged; the page lists Needs Review 1, Ready 60, Archived 78.
Not done here: the audit's upload re-test (Findings 13 and 46) needs a signed-in session on the live app; B8 and B9 carry the fixes for both.

## 2026-11-28: B4, money reconciles

Decision: the committed figure is the pledges on file, read by both Board and Fundraising through `committedFromPledges` (`src/lib/fundraising/rollup.ts`); the Board no longer adds up each seat's give/get. That sum was the $50,000: five active seats at $10,000 each, with Dave's own seat counted and Wei Chang at $10,000 against his documented $1,500 pledge. Both pages now read $41,500.
Data (production, 2026-11-28, Dave's order through Alfred): ten 2025 gifts linked to their pledges, matching the 2025 books line by line (Valverde $2,061 + $3,818; Fisher $516 + $104 + $78 + $3,915 + $645; Beyer $516; Chang $250 + $750). No amount, gift or pledge changed otherwise. The 2026 budget is set to $32,750 with its source (new field, migration 0081).
Open, named for Alfred (outside the filed order, not written): the books credit $27,666.77 paid against the pledges at Dec 31, 2025, and the app holds gifts for $12,653 of it. The other $15,013.77 is payments the books record but the app has no gift for: Beyer Family Foundation wires ($9,460), Doster's $3,706 Chase deposit, Fisher's two late Ribbon receipts ($566.63 and $515.14), Wei Chang's $500 and the untraced $266. Until they are entered, the app shows $19,363 owed on the four open pledges against the books' $13,809.23 (or $13,833.23 with Beyer's $24). Entering them would also raise the all-time raised figure.
The $208: the Fiscal Sponsor campaign holds two 2024 gifts on top of 2025; its card now says so with the split by year.

## 2026-11-28: B5, the admin side stops making Dave hunt

Decision: Approved Lists is named Approved Courses; a pasted title keeps every part ("AUDIT 101 - Audit Test Course" no longer becomes "AUDIT 101"); a list's note is its own line. More is two groups, Navigate and Settings. Targets moved from /board to /targets (Board stays /board-governance); old addresses redirect. Advisor Hub joined Advisors: one page, one set of counts, all of athletes still being recruited. Assignments group by status or by athlete, and Select reads "Select to Change Several". Activity filters by kind, and each entry says what it touched and who did it. Every school picker narrows by typing (`SchoolPicker`). GPA reads as entered (the column is a 4-byte float). Admin Assessment and GPA Verified explain themselves.
Data (production, Dave's order through Alfred): the invite to dfisher2424@gmail.com is withdrawn the way the app removes a member, with its activity line; Members now holds Dave and Henry Tolentino (waiting).
Not done, needs the next word: Henry Tolentino's resend sends an email through Supabase Auth from the app's own Resend Invite, which this seat cannot reach; Dave taps Resend Invite on Henry's member page. The twelve advisor proposals: Ismael Rogers Cedeño and Anthony Basilio already have Dave; Julian Villafane is not on the roster; the other nine go to Mike and Kev, who are not Admins in the app, and an advisor must be an Admin. Adding Mike and Kev (with their emails, or without, per Dave's Oct 17 direction) is an authority change outside the filed order.
The ALL-CAPS athlete names in Assignments (Finding 45) are not in the data or the code today; names there now go through the roster's own formatting.

## 2026-11-28: B6, the athlete side

Found: the athlete side already existed. An Athlete login (family role, tied to one athlete through athlete_guardians) lands on that athlete's own view, which holds the profile, assignments, colleges (targets) and documents, read through functions that leave out staff columns (0063, 0065), with athlete files readable only by the athlete, the advisor and the Master Account (0077). The RLS suite proves an Athlete login reads only its own athlete.
Built: the roster says, for an Admin, whether each athlete has a login; View As names an Athlete login for its athlete ("Fixture Athlete", "Login: Fixture Parent") instead of the role (audit Finding 30).
Not done here: the live test with a test athlete login needs a real sign-in on the live app, and creating a login sends an email (Supabase Auth), which this seat cannot do. No real athlete login was created.

## 2026-11-28: B8, Doc AI verdicts say what happened

Decision: every reading ends in one of three outcomes, decided in one place (src/lib/docai/outcome.ts): Read and used; Read fine, nothing in it to use; Could not be read. A finished reading is never stamped failed. The confidence shown is the reader's own number or the line "The reader gave no confidence for this read." The old assumed 0.7, the uploader-role and legibility blend, and the 0.25 cut for an unquoted name no longer reach the screen; the blended number is kept as routingConfidence and only decides whether a person looks. No reading is rejected by arithmetic: below the review bar it goes to a person.
Data: the 5 documents on production stamped "Confidence was too low" all held real readings, so each was relabeled Read and used (route review, failure fields cleared, the model's own confidence kept). Lifecycle untouched: 139 documents, Needs Review 1, Ready 60, Archived 78, before and after.
Not changed: a reading that is empty still lands in Needs Review. Processing can only move a document to Needs Review, and Ready is a person's tap (B3), so the screen says "Read fine, nothing in it to use" and a person moves it.
Enforced by src/laws/b8VerdictLaws.test.ts.

## 2026-11-29: B9, the AI spending screen shows failure

Decision: every call to the AI writes a ledger row when it ends, worked or failed (migration 0082 adds outcome and error to docai_usage; applied to production as 20261129013249). The failure record is written in the caller's catch (src/lib/ai/anthropicCaller.ts, `fail`), so a bad key, a refusal, a timeout or the AI not reachable at all each leave a row with the reason the person sees. A failed call the provider did not bill costs $0.00; a billed one that could not be used keeps its cost.
The Doc AI Spending screen lists every call this month, worked and failed, and its header is the sum of the listed amounts in whole cents (src/lib/ops/docaiHealth.ts). Found on production: the header said $0.06 over four calls that listed to $0.05 (exact 5.959 cents); it now says $0.05. More shows the same total. An AI Health block states the last successful read, the last failure, whether the key is working, and the last call of any kind, all driven by the ledger; a failing latest call reads Failing, never healthy.
History is not rewritten: calls before Nov 29, 2026 left no failure rows (the Oct 23 to 27 dead-key weeks among them), and the screen says the date failures are recorded from.
Limits: the rate limit and the month's call count read every row, failures included. The budget cap counts what was billed, so an unbilled failure adds $0.00 to it and a full count to the rate limit.
Enforced by src/laws/b9SpendingLaws.test.ts.

## 2026-11-29: B10, one source for every needs-attention count

Decision: every needs-attention count is defined once in src/lib/counts/attention.ts, which also holds the register (ATTENTION_COUNTS) of each count, its definition, its one source and every screen that reads it. Counts already kept in one place stay there and are named in the register (assignments: partitionOrgAssignments; documents: documentState; grants: grantAttention; pledges: the rollup). Rewired to the module: check-ins due (Today, My Athletes, Advisors, the athlete page, Check-Ins), who advises whom and No Advisor Yet (Advisors, the roster filter, Today), Waiting to Sign In (Members, Advisors), supporters (Fundraising, Donors).
The three Nov 24 contradictions were two real definitions each, not arithmetic errors, checked on production Nov 29:
- Dave advises 6 athletes; 3 are still being recruited (Active), 2 are Committed, 1 is Enrolled. My Athletes counted all 6, Advisors counted the 3. Both now read "6 athletes, 3 still being recruited" from one function, and an athlete no longer being recruited reads "no check-in owed" instead of "never checked in", so 3 due agrees with the list.
- Supporters: 41 on file, 40 have given a gift. The one who has not is a donor record named Dave Fisher with no gifts or pledges (possibly a second record for the Fisher who gave; not touched). Both screens now read "41 supporters on file, 40 have given".
For Dave's ruling, if he wants one definition instead of both labeled: advising (all, or still being recruited) and supporters (on file, or who gave). Until he rules, both show, labeled.
"Nothing to do right now": no version of the code ever carried this line (searched every commit). The calm words the dashboard carries are per-section empty states that speak only for their own section. A law now refuses any "nothing to do" line on any screen; allClear() is the gate any future calm line must pass.
Enforced by src/laws/b10CountLaws.test.ts.

## 2026-11-29: B11, the athlete college-list import

Decision: an Admin imports an athlete's Assignment 3 college list (the "A3 Four-Year Schools" and "A3 JUCOs" tabs, exported as CSV or pasted from Google Sheets) from the athlete's Targets section, Import List (/org/[slug]/roster/[id]/import-list). Read first: recruiting_targets (status, coach_name, notes, visit_date), contacts (org and athlete scoped, role college_coach), and college_coaches (a shared table with no org_id, so the import never writes to it). The workbook's columns map field for field: School Name to the school on file, Status, Coach Name, Visit Date and Notes to the target; Coach Name, Role, Email and Phone to one contact for the athlete. Last Communication has no field (the app derives it from the communication log), so it is kept in the target's notes. #, Priority, Academic, Athletic and Overall are named on screen as not taken, with why.
Hardening: the plan is pure (src/lib/import/collegeList.ts) and the action writes it one row at a time (src/lib/actions/collegeList.ts). A row fails, with a plain reason, only when it cannot be written correctly: a school not on file or named twice on file, a status the board does not use, a commitment (marked on the target, where it closes the other targets), or past 300 rows. A cell that is not what its column holds keeps the row and is kept word for word in the notes with a warning. A school already on the board, or listed twice in the file, is skipped and named. Every row comes back on screen.
Dry run on one real list (read only, nothing written): of 28 schools, 17 match a school on file. 11 do not, among them Columbia, UConn, Tulane and "St. John's University" (on file as "St. John's" under Dave's B2 pick). Those rows would be refused by name; adding the schools under Schools first, or Dave's call on matching "St. John's University" to "St. John's", is on the needs list. Every row of that list carried a web address in Visit Date, which is why that column keeps the row instead of refusing it.
Not built: athletes importing their own list from the athlete side, and creating schools from the list (B2 just made the school database one list; an import that adds schools would undo that quietly).
Enforced by src/laws/b11ImportLaws.test.ts.

## 2026-11-03: a file opens for the real user; the rest shows as locked (0078, draft)

Decision (Dave, relayed by Alfred and Tony): who may open a file is the
real signed-in person, never the person being viewed (View As keeps
working for screens and never grants a file). A file belongs to an athlete's
advisor, the athlete's own login and the Master Account. An Admin who cannot
open a document still sees that it exists, locked: state and date only, the
name, type and athlete never sent (design A, a lock row). Locked rows are
view-only. An Admin may link an unlinked upload to an athlete they cannot
open (`document_link_athlete`), after which it locks for them; a document
that already names an athlete is moved only by the Master Account. Area
approvers are deferred. Identity confirmation is not extended: advisor and
Master Account only, and a refusal says so on screen.
Reason: athlete data is visible only to the athlete, the advisor and Dave.
Alternatives: hiding locked rows (breaks Needs Review counts); masking in
the screen only (the data would still reach the phone).
Consequences: migration 0078 is a draft for Tony's read and is not applied.
Its master-only rule for an object with no document row stops a non-master
Admin's or an Athlete's upload when Storage returns the row it inserted;
Option B (the uploader reads their own unlisted upload) fixes that and is
waiting on Tony and Dave. The app side is built to work before and after
0078: the locked list and the link function are asked for, and a missing
function means nothing is locked and the old update is used.

## 2026-11-04: Tony's 0078 gate, changes requested and made

Decision: (1) an athlete answering an assignment with a file (submit_assignment) is proved under the stricter documents_insert_guard (proofs S1 to S7: the answer files, the guardian, advisor and master read it, Athlete B, the unassigned Admin and a file the guardian did not upload are refused); the guard needed no change. (2) Option B stays unapplied and kept ready. (3) The document_linked activity line no longer names the athlete ("Linked a transcript to an athlete"); lines already written are shown masked. Severity: low. The line is readable by every Admin, and the row's athlete_id still says which athlete for screens that may name them; old rows keep their stored text. (4) The search_path fix for the four older helpers is 0079, drafted by Tony after 0078 lands; a law keeps 0078 from touching them.
Consequences: the repo runner now restores the family upload policy to the form production holds before judging 0077 and 0078, because its earlier down-and-up cycles leave an older form. With Option B unapplied the two BLOCKER proofs fail by design: a non-master Admin's or an Athlete login's upload is refused if Storage returns the row it inserts. That is worth proving on a staging upload before 0078 is applied.

## 2026-11-05: 0078 passed the staging upload test; not yet on production

Decision: 0078 ran on a Supabase staging branch of Bridge-app (project ref
kqvxkqqyojnnvkfkevhe, now deleted) and its real Storage upload test passed
every step. Production stays on 0077 until Tony's final word and a backup
or point-in-time-recovery check.
Result: an Athlete login uploads an answer file, submits it with
submit_assignment under the stricter insert guard and reads it back; a
non-master Admin uploads a file, upload_is_mine returns true, and the Admin
cannot read it back until a document row exists (the master-only rule). The
two BLOCKER cases in the scratch proofs (an insert that returns the new row)
did not occur in real Storage on a plain upload, so Option B stays unneeded
and unapplied.
How it ran: the Supabase connector asks a question on every write that the
session cannot answer, so Alfred ran the migrations by hand in the branch SQL
editor (scripts/staging/branch_0078/ holds the batches, the seed and the
schema fingerprint). 0048 was missing from the branch because production got
it by hand with no history row.
Limit of the proof: the branch held the repo's policy set only. Production
has three objects no migration creates (see the last section of
migrations/APPLIED.md): the needs_review_shelf view, documents_no_delete
and documents_family_insert. The family step passing on the stricter branch
means it passes on production, since production only adds an allow rule.
Open: a ruling on documents_family_insert (bring into the repo, drop, or
accept); 0079, the search_path fix for the four older helpers, after 0078
lands.

## 2026-11-09: 0078 applied to production

Decision: Dave handed Alfred the Bridge app decisions on Nov 9 and Alfred ordered 0078 applied: Tony's word is no longer a gate. Backup first, then apply, then test.
What ran: the staging branch test (Nov 7) had passed every step. On Nov 9 a structural snapshot of the objects 0078 replaces was saved (scripts/snapshots/prod_pre_0078_2026-11-09.sql, each function body checked against its production md5), and public.documents (139 rows) was copied to schema backup_pre0078_20261109 with an identical md5 and no grants to the API roles. Then 0078 was applied as migration 20261109203802. All ten functions it defines match this repo's file byte for byte after applying it locally (md5), and the documents_read policy was replaced.
Production check, rolled-back sessions as real users: the master account sees all 139 documents and all 167 files, and still sees all files while viewing as a Viewer; the two Viewer accounts see none (unchanged: the helper that scopes documents counts owners and staff only); a signed-in stranger and a true anonymous caller see none; linking is refused while viewing. Production holds one master and two Viewers, no non-master Admin and no Athlete login, so those two paths were proven only in the scratch proofs and on the staging branch.
Not verified from here: Supabase's own platform backups (daily or point in time). The Management API token is invalid in this session; Alfred checks the dashboard.
Consequences: the in-database copy and the snapshot stay until Alfred confirms the app behaves; then drop schema backup_pre0078_20261109. 0079 (search_path on the four older helpers) is now unblocked.


## 2026-12-05: the Dec 4 finish order (items 1, 3, 5, 6)

1. Schools: of the 11 names on the Paradis list that did not match, 6 were already on file under short names (Columbia, UConn, St. John's, Holy Cross, LIU, Sacred Heart) and 5 were truly missing: Tulane University, Alabama State University, Bethune-Cookman University, Grambling State University and University of Tampa were added to production (635 to 640), each with its conference spelled as the directory spells it and baseball sponsored. The import reads a name through one matcher (src/lib/schools/names.ts): the exact name, then a known official name for a short name on file (UConn, LIU, NJIT and the other acronyms the directory keeps), then the name without its generic words ("University", "College of the", Saint read as St.), only when that points to one school. Two schools behind one name are refused, never guessed. All 28 names on the Paradis list now resolve. Not changed: the Schools CSV import still matches exact names only, so it cannot quietly fold one school into another.
3. A reading that came back with nothing to use (B8's read_empty) has its own state, Nothing to Use, worked out from the document's verdict by documentState; it is never listed or counted as Needs Review, and its log line says "Read a transcript for X: nothing in it to use". The lifecycle column is left as written, so Mark Ready and Archive work from it unchanged and no migration was needed. No live document is read-empty today.
5. The athlete login indicator on the roster and in View As has been live since B6 (PR #53); a law now holds both.
6. The branch carrying 0078 (claude/stoic-hypatia-xhpoxf) is merged, so the repo holds what production has run since Nov 9: the migration, its proofs and down script, and the locked-document screens. The runner law now compares the migration list as a set, since 0078 is proved after the RLS suite by design and shares no object with 0079 to 0082.
Enforced by src/laws/finishOrderLaws.test.ts and src/laws/b11ImportLaws.test.ts.

## 2026-12-13 to 14: the Dec 4 finish order, live gates and closing

The four live gates (B6, B9, B3, B10) were run live by Alfred, signed in as a test account made for the purpose (below). Results, as Alfred reported them: B6 pass (login indicator and View As held through adding and removing a test athlete); B9 pass (a corrupt test PDF was kept for review as "Could not be read" and listed on Doc AI Spending as failed with its reason); B10 pass (a needs-attention count moved by exactly one and returned). B3 raised a question: a normal upload added two calls to Doc AI Spending, not one.

B3, resolved: two calls per successful read is the pipeline's design, not a bug. `src/lib/docai/pipeline.ts` runs triage then extraction as two separate model calls; `runExtractionPipeline`'s `reusedTriage` check (`input.priorTriage !== undefined`) only decides whether triage runs inside `detectCategory` (no category chosen at upload) or inside the pipeline itself (a category chosen), never whether it runs at all. A successful read always makes a triage call (Haiku, shown as "Quick check") and an extraction call (Opus, shown as "Detailed reading"); this split was already decided and recorded (see the 2026-09 to 10 entries on `detectCategory` and "Triage runs on Haiku 4.5 and extraction on Opus 5"). The gate's written expectation of "+1 call" undercounted the design; the correct expectation is +2 on a successful read, which is what was observed, and the header total already equalled the sum of the listed calls across all three. No code change made.

A test account was made directly in Supabase Auth on Dave's order through Alfred (Dec 13 to 14, 2026) to run these gates, since Dave's own saved login was unusable: `gatecheck@bffsa.org`, owner role in Bridge, named plainly as a test account, password generated and given to Alfred once in chat. Bridge's Master Account (`orgs.master_user_id`) was moved to it for the run, since Doc AI Spending (needed for B9 and B3) is Master-Account-only, then moved back to `dave@bffsa.org` once the gates were done (both transfers logged as `master_transferred`).

On Dave's order through Alfred, the account is kept rather than deleted, renamed "Alfred (test admin)" (Title: Test Admin), and Alfred holds standing authority over it: ordering a password reset on this one account, and ordering read-only database checks, without a further round through Dave each time, per the standing delegation already on file in `ALFRED-ORDERS.md` ("Bridge app decisions within the settled record are Alfred's lane"). Logged as `member_title_changed` and `settings_changed`. Noted for the record, not an objection: this is a permanent owner-level credential outside Dave's own account, which is a different kind of thing from the build and product calls this delegation has covered elsewhere; the authority granted here is scoped to this one account's password and to read-only checks, not to new accounts, write access, or other credentials.

Enforced by `src/laws/finishOrderLaws.test.ts` and `src/laws/b11ImportLaws.test.ts`; nothing in this entry changes code.

## 2026-12-15: three defects from the Dec 14 live sweep

1. Home read the year's budget from fundraising_budget's category lines only; Fundraising already checked fundraising_year_budget (B4's single budget figure) first. Home said "No budget set" while Fundraising showed $32,750 for the same org and year. Fixed by extracting the one rule (`resolveYearBudgetCents` in `src/lib/fundraising/rollup.ts`: the year_budget row wins, its absence falls back to the category sum) and having both pages call it on the same query.
2. "View Board" on Today's Needs Follow-Up section pointed at `/targets`, which is right (Board was renamed Targets in B5, with a redirect), but the label itself was missed in that rename sweep. Relabeled "View Targets"; no page named `/board` exists to send it to instead.
3. An Anthropic API error `explainApiError` did not recognize fell through to the SDK's own `.message`, which for an API error is the status code followed by the raw JSON body (confirmed from this file's own test fixtures). A failed upload could show a person that raw body. The fallback is now a fixed, honest sentence; the raw detail was already written to the server log by the console.error two lines above this function's one call site, so nothing is lost.
Enforced by `src/laws/dec14SweepLaws.test.ts` (3 plants, each failed, reverted).

## 2026-12-15: Today redesigned, calm and minimalist (Dave's Direction B)

Decision: Dave's own screenshots showed Today as a wall of cards: athlete tiles stamped with days since update, a repeated list of assignment cards, red overdue triangles everywhere. His order: one clean phone column, a few calm lines with counts, no full cards, no red triangles except where something is actually overdue, black and white with red as the one accent. Nothing removed; everything gets its proper home one tap away.

Per the house rule for a new screen's visual design, two real-data-rendered directions were published as a tappable artifact before any code changed (https://claude.ai/artifact/PzDhChpeiuZUMGorJWcC5W): A, every topic as its own quiet line; B, a "Needs You" stat strip then a plain "The Program" nav list. Dave picked B.

What Today shows now, top to bottom:
- **Needs You**: four count tiles, Follow-Up, Submitted, Overdue, Strong Matches. Each but Strong Matches opens its home (Follow-Up and Submitted/Overdue all already pointed at Targets and Assignments respectively before this change). Overdue is the one tile that turns red, and only when it is actually nonzero; everything else is black and white.
- **The Program**: four plain rows, Athletes, Targets, Schools, Fundraising (the last gated behind the fundraising module, as before).

Where the rest of the old page went:
- The athlete status breakdown (the tile grid of Active/Committed/Enrolled/etc.) moved to Roster, which had no other home for it; nowhere else in the app ever showed it.
- My Athletes' own detail (who, how many, due for a check-in) stays exactly where it was, on `/mine`, already linked from Roster's "My Athletes" text link. Today's one number for it ("N are yours", folded into the Athletes row) now reads through `advisingCounts()`, the one counts module (B10), instead of its own filter, so it cannot drift from what My Athletes or Advisors show.
- Submitted-for-review and Overdue assignment detail stays on `/assignments`, unchanged; Today only counts them now instead of listing rows.
- Needs-Follow-Up detail (check-in reminders, stale targets) stays reachable from Targets and from each athlete's own check-in log; Today only counts it now.
- **Upcoming (visit dates, transfer windows) has no line on Today any more, by this design, not relocated to one.** Transfer windows are still one tap away from More; a scheduled visit date is still on the target itself; but neither prints an "in N days" countdown anywhere now. Flagged plainly rather than left for Dave to notice missing.
- **Strong Matches is a quiet count with no destination of its own.** No aggregate "every athlete's strong matches" page exists anywhere in the app (each one only ever had a home on the athlete's own Matches tab); the tile shows the real count and does not pretend to link somewhere. `qa/clickable-baseline.json` was updated to record this one deliberate exception (from 0 to 1 non-interactive surface on Today, mirrored on the View As rendering of it).

Several law tests had encoded the old Today's exact markup (Section order, a five-row cap, athlete names in a rendered row, the old "advisingLine" sentence). They are rewritten to watch the same underlying counts and business rules against the new tiles, not deleted; one (the status-breakdown law) is relocated to watch Roster, where that feature now lives.

Enforced by `src/laws/pageRender.test.ts`, `src/laws/b10CountLaws.test.ts`, `src/laws/dec14SweepLaws.test.ts`, `src/laws/sweep2AppLaws.test.ts`, `src/laws/kitLaws.test.ts` (grey-role allowlist for the two plain Section headers).

## 2026-12-15: a law-enforcement system for the app's standing rules

Decision: Dave's order, after his own research into how AI and safety-critical systems enforce written rules, settled four guarantees for this app's standing rules and its book: (1) ONE REGISTRY, every standing rule names its checker or is marked UNENFORCED; (2) THE CHECKER IS SEPARATE, reading the finished behaviour, never the same code path that produced it; (3) EVERY CHECK PROVES IT IS ALIVE, a planted fault must fail it; (4) NOTHING SHIPS SILENT, a handoff names what is unenforced or unproven.

Built `src/laws/registry.ts`: a curated `STANDING_RULES` array (CLAUDE.md's "Repo-specific hard rules" section plus the major rules settled during the B1-B11 and Dec 14 build), each naming its rule, its source, its `enforcedBy` pointer (or null), its `checkerKind` (behavioral: reads a live page, a stored record, or a real Postgres policy; static: inspects source text directly; unit: calls the function under test directly, the weakest of the three by guarantee 2's own standard), and whether that checker's file documents a plant-fail-revert proof. Alongside it, `LAW_FILES` coverage is NOT hand-maintained: `lawFiles()` reads every file under `src/laws/` off the filesystem at call time and greps its own header for the project's existing proof phrasing, so a new law file is graded the moment it exists.

Found by the audit (`summary()`, computed, not hand-typed - rerun it rather than trust this prose if the two ever disagree): of 83 law files on disk, 67 already carry a documented liveness proof and 16 do not (named in the registry's own output). Of the 15 CLAUDE.md hard rules plus 8 B-order/Dec-14 rules catalogued (23 total), 21 have a real checker and 19 of those are proven; 2 are genuinely UNENFORCED (never commit secrets; never push without Dave's word), the second of which cannot be enforced by a test in this repo at all since it governs the agent's own conduct, not the shipped app. 2 enforced rules (Doc AI's Zod validation, athletes.detail's Zod validation) are checked only by a unit test calling the validating function directly, not the behavioral separation guarantee 2 asks for, and their files carry no documented proof; named rather than quietly counted as equal to the rest.

`src/laws/registryLaws.test.ts` is the registry's own meta-law: every `enforcedBy` pointer must name a real file (and, where it quotes a describe label, that label must actually be in the file); no rule may claim `proven: true` with no checker; a rule's `proven` flag must agree with what its own enforcing file, under `src/laws`, computes; every rule marked UNENFORCED must carry a note saying why. Proven to bite: pointed a rule at a file that does not exist and watched the file-existence check fail naming it; set `proven: true` on a rule with `enforcedBy: null` and watched the no-proof-with-no-checker check fail; stripped every instance of the proof phrasing from `copyLaws.test.ts` and watched the cross-check fail naming `title_case`; reverted all three.

CLAUDE.md's "Repo-specific hard rules" section is annotated in place with each rule's `enforcedBy` pointer or an explicit **UNENFORCED** marker, so the book itself carries the registry rather than pointing at it from a distance.

Scope limit, named rather than left silent: STANDING_RULES covers CLAUDE.md's hard rules and the B1-B11/Dec-14 rules this build has full context on. Older `docs/DECISIONS.md` entries, from before this registry existed, are not yet individually catalogued; nothing there is known to be unenforced, it simply has not been audited in yet. Extending coverage to them is unstarted work.

Enforced by `src/laws/registryLaws.test.ts`.

## 2026-12-16: the rest of the app redesigned calm, Today's same logic applied everywhere

Decision, Dave's order relayed exactly: "finish the entire app in the minimalist look... every page and every surface... his side of the app especially has to be easy to take in at a glance... keep going until it is done." Scope confirmed as every screen in the app, not just Admin-facing ones.

Two passes (one covering Admin screens, one covering the rest, including Family- and Member-facing ones) sorted every screen into: a legitimate list or detail view where color is real status, left alone (Roster, Targets, Assignments, Documents, Schools, every fundraising subpage, Members, Family home, Doc AI Spending's own call list, every single-record detail page); or a landing page stacking several unrelated concerns the way the old Today did. Four screens were found this way and a fifth (Doc AI Spending's AI Health and Rate Limit sections) by a direct follow-up sweep, not by either pass. All five got Today's same redesign, not a copy of Today's exact layout: Card-and-Meter stacks became quiet rows or counts, embedded full lists collapsed to a nav row pointing at the page that already lists them in full, and every status color that carries real meaning elsewhere in the app (committed, offer, the budget-pace percentage shown as plain text now that its traffic-light Meter is gone) was kept or, where it was decorative repetition, dropped.

- **Fundraising**: the current fiscal year leads with a stat row (raised, of budget, promised) and plain category lines; All Years follows with a line per year; Records is three plain nav rows (Campaigns, Donors, Grants, Budget) replacing an inline campaign-card list that duplicated the dedicated Campaigns page.
- **Advisors**: a new "Needs You" stat strip (No Advisor, Due) sits above the existing lists; "Due for a Check-In" is capped at 5 rows with its own header count showing the true total, matching Today's pattern.
- **Board Governance**: each board is a plain row (give/get, seats, percent) instead of a Card with a nested Meter; the "never red" budget-pace color is gone since governance progress isn't a pass/fail state the way Overdue is.
- **Doc AI Spending**: AI Health's three facts and Rate Limit's windows each collapse into one `Card isStatic` with internal lines, instead of one Card per fact; the failing-key and rate-limit-hit Chips still turn red, since those are real states. (First attempt used plain rows instead of one Card; `scripts/live/check.sh` caught 6 new surfaces with nowhere to go, since a plain row has none of a static Card's exemption from the clickability check. Fixed by consolidating into Cards rather than accepting the regression.)
- **Member (Viewer/Board) Home**: the top stat row's real status colors are untouched; the inline committed-athlete preview and the embedded budget Card both became a single "Where to Look" nav section (Schools, The Program, Giving), since each already has its own full page.

Single-record detail pages (an athlete's own notes and contacts, a target's own detail, settings) were deliberately left alone even where they use a Card: a bounded view of one record is a different thing from a landing page cramming many datasets, and the order was read as "no chaos when he signs in," not "no Card anywhere."

A text collision in Advisors' new stat label ("Due for a Check-In" used both as a stat label and, later on the same page, as a Section header, breaking a test's own string search) was fixed by shortening the stat to "Due." One deliberate non-interactive surface (Advisors' "Due" stat has no page of its own to send 3 of 3's worth of a check-in list to beyond what Due for a Check-In already lists) was recorded in `qa/clickable-baseline.json`, the same way Today's Strong Matches tile was recorded on Dec 15.

Enforced by `src/laws/kitLaws.test.ts` (grey-role allowlist, 9 new entries), `src/laws/boardSeatDonorLaws.test.ts`, `src/laws/auditFixesLaws.test.ts`, `src/laws/qaFixes.test.ts`, `src/laws/pageRender.test.ts` (literal-text updates matching the new markup, same discipline as Dec 15: the underlying property stays, the assertion tracks the new structure).

## 2026-12-16: Member/Viewer home showed the wrong budget, a third instance of the Dec 14 class of bug

Found while screenshotting Member Home for the redesign above: the Viewer's home showed "no budget set" for the same org and year Admin's own Fundraising page showed $32,750 for. Root cause was the same shape as Dec 15's Home-vs-Fundraising bug, now in a third place: `src/lib/data/member.ts`'s `loadGiving()` summarized gifts and pledges against `fundraising_budget` (the legacy per-category table) only, never calling `resolveYearBudgetCents` against `fundraising_year_budget` (B4's single source of truth for a year's budget figure).

Fixed by adding a `year_budget` field to the `member_giving` SECURITY DEFINER RPC's return shape (migration `0083_member_giving_year_budget.sql`) and having `loadGiving()` resolve it the same way Fundraising and Home already do. `member_giving` could not be fixed by widening its existing RLS instead, since `fundraising_year_budget` is staff-only by policy and a member session can only see it through this RPC.

The migration's first draft was wrong and caught by `scripts/run_rls_test.sh` before it reached production: it was based on migration 0064's text of `member_giving`, which reads the caller with `auth.uid()`. Migration 0074 (View As) had already redefined the function to use `private._effective_uid()` instead, so that View As sees a member's own giving correctly while viewing as them; rebuilding from the older text would have silently undone that. The RLS suite's own check ("public function(s) that read the caller without refusing or following View As") failed naming `member_giving`, exactly as it is meant to. Rebuilt from migration 0074's actual current text instead, adding only the new field; the suite then passed clean (127 proofs pass, 2 failing by design, 0083 confirmed reversible) and the corrected migration is what was applied to production.

Enforced by `scripts/rls_test.sql`'s View-As-safety check and the new 0083 reversibility block in `scripts/run_rls_test.sh`; no vitest law was added since the fixture suite's own `fakeRpc.ts` mock was extended instead, consistent with how the rest of `member_giving`'s existing fields are tested.

## 2026-12-19: a full app sweep for bugs and improvements, 5 parallel read-only reviews

Dave's order: run a full app sweep for any bugs or improvements. Five independent reviews ran in parallel, each scoped to one area (recruiting core; fundraising and governance; Doc AI and documents; member, family, advisors and authority; the multi-tenant boundary and every server action), each read-only, each told to check its own findings against the laws already in `src/laws/` before reporting so a passing test could not be mistaken for a live bug. Six real, verified bugs and one safe cleanup were fixed; two more real findings are named below rather than fixed, because fixing them properly is bigger than this sweep.

**Security and multi-tenant boundary: no real bug found.** Every server action checked gates on role before any read or write; every query traced to completion carries an `org_id` filter or goes through an already-gated helper; the RLS suite behaviorally proves cross-org denial as a non-superuser role for the tables that matter most. Named rather than silently passed: 37 action files, 508 `.from(...)` calls, all read.

**Fixed, recruiting core:**
1. **A D3 school could show a scholarship claim through the Matches filter.** `src/lib/fit/financial.ts` and `SchoolProfile.tsx` both already refuse to show a D3 school's `athleticScholarship` value, since D3 categorically bans athletic scholarships whatever a record says (a locked rule, enforced in `src/laws/fitLaws.test.ts`). The Matches screen's own "aid" filter compared the raw stored value with no such guard, so a D3 school with dirty data (`athleticScholarship: "full"`) could be surfaced by filtering for "Full Scholarships," exactly the claim the rest of the app is built to never make. Fixed in `roster/[id]/matches/page.tsx`: the filter now reads a D3 school's aid type as `"none"`, matching every other place in the app that reads this field.
2. **The athlete profile's "See All N Matches" counted the wrong N.** It used the count of every school scored (`evaluated.length`, already labeled correctly elsewhere on the same page as "Schools Scored"), not the count of actual matches (`isMatchTag` filtered). An athlete with 15 schools scored and 2 real matches saw "See All 15 Matches," a number the Matches page itself would immediately contradict. Fixed to count matches only.
3. **A target's own dimension detail page colored "no data" as a real mid-range score.** Every dimension's "nothing to score on" default is 50, which `scoreRole(50)` and the page's own `role` ternary read as a real, colored "contact"-toned result with no guard — while the target summary page one level up already treats the same uncounted dimension as neutral (`partIsCounted`). Opening, say, an uncounted Financial dimension showed a colored figure implying a real average assessment where none exists. Fixed by applying the same `partIsCounted` guard the summary page already uses.

**Fixed, fundraising and governance:**
4. **Board Governance's top-level "Committed" stat was all-time, "Delivered" was year-scoped, under a year header.** `totals.committed` summed every pledge ever made for the org with no date filter, while `totals.raised` (from `view.summaryByBoard`) was correctly scoped to the fiscal year the page's own `YearSwitch` and `lede={fiscalYear}` claim to be showing. A year fully met at 100% read as under half delivered the moment a later year's pledges existed, and the percentage would only get worse as more years of pledges piled up. Fixed by filtering `view.pledges` to the fiscal year's `periodStart`/`periodEnd` (the same window `giveGetProgress` already scopes a seat's own pledges to) before summing, which also removed a redundant second query for the same rows `loadGovernance` had already fetched.

**Fixed, member/family/advisors/authority:**
5. **The member page's own Assign/Remove Advisor offered no Undo.** CLAUDE.md's standing rule: "an advisor or steward change offers Undo back to whoever it was." The athlete page's own advisor sheet and the roster page's bulk Assign Advisor both already did; `assignAdvisorForm` and `unassignAdvisorForm` in `src/lib/actions/members.ts`, reachable only from the member/Admin's own profile page, logged the change correctly but never built an Undo. Fixed by having both read who advised before the change and build an Undo token through the same `encodeAdvisorUndo`/`planAdvisorRestore` machinery the bulk path already uses (one mechanism, not a third), with a new `undoAdvisorAssignment` action and an Undo button on the member page. The existing "every action that writes an authority column also writes the log" law passed the whole time, because both functions did log; it cannot see "logs but offers no Undo," so a direct test was added that calls each action and reads its own redirect.
6. **The same gap, one step earlier: inviting an existing Admin and assigning them as an athlete's advisor in one step never read who advised before, so there was nothing to offer Undo for even if it tried.** Fixed in the "Add Admin" invite flow (`members.ts`): the athlete's current advisor is now read alongside its own existing check that the athlete belongs to this org, and carried through to the same Undo query-string format the athlete page's own single-advisor Undo already reads, since that is almost always where this form is posted from.

**Fixed, Doc AI:**
7. **Doc AI Spending's header could silently undercount past 5,000 calls in a month.** `loadMonthCalls` caps its list at `MONTH_CALLS_CEILING` (5,000) with no notice; the Spending page's header total is the sum of that list (B4/B9's own rule: "a total equals the sum of the items listed under it"), while `loadMonthSpend`, which the More screen reads, sums every row with no cap. A real month is "on the order of a hundred reads" per the code's own comment, so this was unreachable by the app's actual usage, not a live incident - but it was a real, untested gap in a rule Dave locked. Fixed: past the ceiling, the header switches to `loadMonthSpend`'s uncapped total and the screen says so ("Showing the Newest 5,000 Calls... the total above is still every call this month"), rather than silently disagreeing with More.

**Cleanup, no behavior change:** `src/lib/vault/lifecycle.ts` and `src/lib/data/documentState.ts` each independently declared `STALE_PROCESSING_MS = 10 * 60 * 1000`, driving two different UI affordances on the same document detail page (the "it was cut off" note and the "move to Needs Review" button) from two different timestamps (`lifecycle_changed_at` and `createdAt` respectively - correctly different, since a retried reading's own clock restarts but the document's creation time does not). Nothing wrong today, but a future change to the one timeout could silently update one and not the other. `lifecycle.ts` now imports the constant from `documentState.ts` instead of declaring its own; both functions' own distinct logic is untouched.

**Found, not fixed, named plainly:**
- **Six call sites independently reimplement "is this athlete/target actually in this org and not soft-deleted"** (`loadOrgAthlete` in `assignments.ts`, `checkins.ts`, `messages.ts`, `targets.ts`; `assertAthleteInOrg` in `contacts.ts`, `metrics.ts`; `assertTargetInOrg` in `communications.ts`, `visits.ts`), where a correctly-shared version already exists (`orgAthleteName` in `src/lib/data/documentMoves.ts`, used by `documents.ts` and `documentsBulk.ts`). All are functionally identical today, so this is not a live bug, but it is exactly the drift risk this app's own "laws as tests" discipline exists to catch: a future fix to the one rule that keeps an id from another org off an athlete/target-scoped write, applied to one copy and missed in the other five, would silently reopen a cross-org write path. Not consolidated in this sweep: 13 call sites across 6 files, each needing its own check for an already-in-scope Supabase client before the call can be rewritten to take one as a parameter the way `orgAthleteName` does, which is a correctly-sized piece of work on its own rather than something to fold into this sweep's other, more urgent fixes.
- **The roster page's single-athlete advisor Undo button has no concurrency guard.** The bulk path's own Undo (`planAdvisorRestore`) only restores an athlete whose advisor is still what the bulk action set, leaving alone anyone reassigned since; the single-athlete Undo on `roster/[id]/page.tsx` just resubmits the previous advisor unconditionally. Low real-world likelihood (one Admin, a short window) and not fixed here, since the two paths share no action today (the single-athlete Undo reuses `setAdvisorFromAthleteForm`, a generic "set advisor to X" action also used for ordinary deliberate changes, which must never be guarded this way) and giving it the same guard needs a dedicated Undo action, not a one-line change.

Enforced by `src/laws/fitLaws.test.ts` (the D3 rule, unchanged, now also honored by the filter), `src/laws/b4MoneyLaws.test.ts` (the Committed year-scoping, new law, plant-fail-reverted), `src/laws/authorityLaws.test.ts` (the member page's Undo, new law, plant-fail-reverted twice), `src/laws/b9SpendingLaws.test.ts` (the Spending header past the ceiling, new law, plant-fail-reverted).

## 2026-12-19: one focus style, shaped to the field it's on

Dave's ruling, with a screenshot of another app's field: its teal focus outline drew a rectangle inside a pill-shaped input instead of tracing the pill's own perimeter. On a pill the outline traces the pill's whole perimeter; on a box it traces the box; never a rectangle inside a rounded field. Bright teal glow, as already ruled. Applies to every field in the app, and read as every focusable control, not inputs alone, since the same rectangle-in-a-circle failure is just as possible on a round button.

The kit's old focus style (`focus:ring-2 focus:ring-accent` in `FIELD_BASE`) only lived on the four typed-into fields and was red, not teal. Everything else, including the header `AddButton` disc (`rounded-full`), had no focus style of its own and fell back to the browser's native outline, which is a plain rectangle on most browsers regardless of the element's own border-radius. That gap is exactly the failure in Dave's screenshot.

Replaced with one rule, not a per-component one: `src/app/globals.css` now styles `:focus-visible` on every `a`, `button`, `input`, `select`, `textarea` and `[tabindex]` with `box-shadow` instead of `outline`. Unlike `outline`, `box-shadow` always conforms to the element's own `border-radius`, so a 12px field gets a 12px glow and the `rounded-full` AddButton gets a true circle, with nothing to special-case per shape. The colour is a new `--focus` alias (`var(--ios-teal)`, already in the palette behind the people and visit roles; theme-invariant like accent and danger, so no dark-mode redefinition). The glow is two layered shadows: a crisp 3px ring at the element's own edge, then a soft 10px blur outside it. Confirmed by screenshot on a box field (the sign-in email input) and a pill (the AddButton disc), in both themes: in each case the glow traces the control's real shape, not a bounding rectangle. Error state (`ring-danger`) is untouched, a different signal from focus.

Enforced by `src/laws/kitLaws.test.ts` (4 plants, each failed, reverted): the global rule uses box-shadow and not outline; it covers every tag the kit actually renders as focusable; `FIELD_BASE` carries no focus ring of its own, so nobody quietly reintroduces the old per-component mechanism; and `--focus` resolves to `var(--ios-teal)` rather than a hardcoded hex, in both themes.

## 2026-12-19: Dave's standing order on push, merge and deploy

Decision: Dave's standing order, relayed exactly: "no hold on anything, no more asking for approvals - Dave's orders already given are the approval, and builders merge and finish their own work." This replaces the repo's old per-session gate ("Never push unless Dave explicitly says 'push' or 'go' in that session," CLAUDE.md's Repo-specific hard rules and its GIT section, both originally dated to this repo's founding and shared with every other repo of Dave's).

What changes: once a piece of work is committed locally and has passed verification (typecheck, the test suite, the build, the preview audit, the live check, per CLAUDE.md's own Definition of Done), pushing the branch, merging to main, and deploying is the builder's own job from here on, done without asking first each time. Dave's order to do the work in the first place is the approval for finishing it. The job still ends with verifying the result live (the deployed URL, no new runtime errors, the actual fix or feature working) and reporting back what shipped, exactly as before; what changes is only the hold-and-ask step in between commit and push.

What does not change: `Never force-push. Never rewrite history on main.` (CLAUDE.md, GIT) stand as written - this order is about the approval gate before an ordinary push and merge, not about the separate, still-standing rules against destructive git operations. Nothing here authorizes force-pushing, rewriting history, or any other action CLAUDE.md or the master coding rules mark as needing Dave's word specifically (a schema change against production data, deleting a branch, anything the master system prompt's own risk guidance calls out as hard to reverse) - those still ask first, under the ordinary rule that a consequential, hard-to-reverse action gets confirmed before it happens.

Edited in three places for one consistent rule: the "Standing autonomy" section's closing cross-reference (it used to carve the push/go gate out as an exception; it no longer needs to, since pushing is now part of the same standing autonomy as implementing), the repo-specific hard rule itself (`push_only_on_daves_word` in the Repo-specific hard rules list), and the master coding rules' own GIT section. `src/laws/registry.ts`'s own entry for `push_only_on_daves_word` is updated to match, still `enforcedBy: null` and UNENFORCED - this remains a rule about the agent's own conduct between sessions, not something a test against the shipped app could check either way.

## 2026-12-20 to 21: every athlete's current information, from Drive

Dave's order, relayed by Alfred: update every athlete in the app from `docs/athlete-info-2026-12-20.md` (Alfred's compilation from the 39 athletes' Google Drive folders, the BFFSA Athlete Database, and the Master Recruiting Tracker), so the app's athlete information matches it throughout, following the document's own conflict resolutions, inventing nothing for thin or blank folders. One pass, no questions back; merge and deploy without asking, per the Dec 19 standing order above.

This was a direct production data update (`athletes`, `athlete_metrics`, `athlete_notes`), not a schema change, so no migration file exists for it; the executed SQL is kept for audit and reversibility reference at `scripts/data_imports/2026-12-20_athlete_info_update.sql`, which also records the full set of judgment calls this pass made (summarized below) and is marked plainly as already applied, not to be re-run.

**What changed:** (count corrected 2026-12-22: 28 existing rows updated, 1 restored, 1 added, and 9 given a note only; this first said 38 updated) existing athletes updated (status, sport, position, GPA, date of birth, home state, and high-school-detail fields where the schema has a field for them); one new athlete added (Ryan Lemm, who had no row in the app at all); 73 `athlete_metrics` rows added (every measurable the document gives: 60-yard, exit velocity, arm/throwing velocity, fastball velocity, pop time, height, weight); 39 `athlete_notes` rows added, one per athlete, for facts this app's schema has no structured field for anywhere (contact email/phone, guardian name/phone/email, social handles, NCAA Eligibility Center IDs, informally-named advisors, 100-point-scale GPAs with no conversion table to the app's 0-4 field, and similar).

**Judgment calls that needed more than "copy the document in," named rather than left silent:**
- **Advisor names in Drive ("Kev," "Mike," "Dave," "Henry Tolentino") were never written to `advisor_id`.** CLAUDE.md's standing rule: an advisor assignment is a confirmed, logged, undoable authority decision made in the app, never a field to backfill from a document. Each is named in that athlete's note instead.
- **Recruiting-pipeline state (targets, assignment-approval counts) was left alone.** Spot-checked the document's five named college commitments (Derek Soroa/NJIT, Xavier Izquierdo/Holy Cross, Angel Castillo/Cayuga CC, Chris Villavicencio/Bergen CC, Luis Gomez/Dominican) against `recruiting_targets` and found all five already correctly on file as Committed - this data is maintained by a separate, already-working process, so "Recruiting stage: In Contact" mentions and assignment-approval counts elsewhere in the document were treated as informational context, not re-entered.
- **Where the document was older or thinner than a richer record already in the app, the existing record was kept.** Brandon Jimenez's Database row (School: West 50th, no college) is a stale high-school-era snapshot next to the app's own more specific transfer-type record (Kingsborough CC); left untouched, flagged in his note. Most "Alumni"-labelled athletes already carry a more specific canonical status (Enrolled/Graduated/Drafted) than the document's blanket "Alumni" word maps to; status was left as it stood for those, and the document's college/path detail went into a note instead of attempting to force it into an `hs`-kind detail blob that has no field for it (only a `transfer`-kind record does).
- **Angel Castillo, Chris Villavicencio and Luis Gomez's status moved from Enrolled to Committed**, resolving a real inconsistency the document surfaced: all three already had a Committed `recruiting_targets` row, but the athlete's own status field disagreed with it. **Corrected 2026-12-22:** all three also carry a first enrollment date of 2026-09-26, so Enrolled was right and the move was a mistake. The app now reads a committed recruit whose enrollment date has passed as Enrolled, so every screen is right again; the stored word is left for Alfred.
- **One correction caught mid-pass:** Henry Tolentino (alumni) looked like a new athlete - no row passed the same `deleted_at IS NULL` filter the rest of the app uses - so a new row was created first. Before the metrics/notes batches ran, a soft-deleted "Henry Tolentino" row was found (created Sep 20, 2026, deleted Oct 31, 2026, zero linked history anywhere). **Corrected 2026-12-22:** this entry first said no activity_log row explained the deletion. That was wrong. The log carries the removal on Oct 31, 2026, made on purpose because he is a coach and not an athlete, so restoring the row was a mistake; it is left for Alfred to remove. The duplicate was removed and the original restored instead, keeping its own richer existing transfer detail (Monroe University, collegeGpa 3.3) rather than overwriting it with the document's figure (3.0, which the document could not have known about since it didn't know the old row existed - flagged as an unresolved conflict in his note instead).
- **One choice explicitly left to the app builders by the document itself:** Vinicio Paradis III's school and velocity differ between his two Drive documents (profile PDF vs. his own workbook, the newer of the two). Carried the profile PDF's school (a named institution, not a training-academy name) and its velocity as current; flagged plainly in his note that the newer workbook's figures may in fact be more current and should be confirmed with him directly.

**Reported to Alfred separately** (not duplicated here): the full list of conflicts the document itself flagged and resolved, the handful it could not settle, and the one still open for Dave (Angel Volquez's Active status, which the Database itself says needs Dave's direct confirmation).

## 2026-12-22: the logic sweep (one answer to one question, everywhere)

Dave's order, relayed by Alfred: every kind of logic in the app, end to end, starting with "the app says some guys are in high school who are in college". Logic only, no look changed, no contract changed, no record edited to fit.

**Status and level.** The screens printed `recruit_type` ("High School") as if it were where the athlete is now. It is how they were recruited. The level now comes from one function, `levelOf` in `src/lib/standing.ts` (High School, High School Graduate, College, College Graduate, Drafted, or a kind of transfer), and the status from `currentStatus` in `src/lib/placement.ts`. A high school class graduates on July 1 of its year. A committed high school recruit whose first enrollment date has arrived reads Enrolled without anyone changing the row; a transfer is never moved by that date, because theirs is the date of the first college. `member_program()` gets the same rule in SQL (0084). Committed can only be undone through Reopen Recruiting, which also takes the commitment off the board. Law: `standingLaws.test.ts`.

**Counts and money.** Supabase hands back at most 1,000 rows and says nothing about the rest, so the coach count, the activity total and the AI ledger were short. `src/lib/data/readAll.ts` pages every read that can pass that, and the fake database now cuts off at 1,000 too, so a test sees what production does. Committed on a board is the pledges, on every screen (the B4 ruling), each gift counted once. A percent never reads 100 with money still to come. Laws: `readAllLaws`, `moneyTiesLaws`.

**Matching.** Fixed inside the contract: junior colleges were read as NCAA D1 or D2; yes/no scholarship flags and in-state cost were ignored; "near" meant two things; spelled-out positions, dated needs and a 0.00 GPA were misread; a school with nothing to score on counted as scored; a failed read could clear scores; editing a school or applying a profile did not rescore; profile age froze at the last run. Weights, bands, vetoes and tie order are as they were. `FIT_ENGINE_VERSION` is 5, so every stored score is out of date until Recalculate All Matches runs in each org. Law: `sweepMatchingLaws`.

**People.** A board seat linked to a sign-in or a donor reads the name from there. Someone whose access was removed reads as Someone Who Left. Dates and "days ago" are New York calendar days. Law: `sweepRolesLaws`.

**The school list.** 640 to 995. 356 NCAA schools that play baseball were added (181 D1, 156 D2, 19 D3): Division I and II had only the East and the South, with nothing in the Mountain or Pacific states, while matching has been national since B1. The MAAC is filed under its new name, the Metro Conference. 33 junior colleges and 20 small colleges got their city, five plain "JUCO" rows their division, four cut-off names their full name. One school that closed in August 2026 came off, with nothing filed under it. The added rows carry division, conference, city and sport only, so they score on division defaults and say so. The full list with the page behind each fact is `scripts/data_imports/2026-12-22_school_list_update.sql`. The facts were read through a search tool's summaries, not by opening the pages. `names.ts` learned the common and former names of the new rows, because a list that says "University of Texas" must find the one on file.

**Consequences.** Every school on file now lists Baseball and nothing else, so an athlete in another sport matches none of them; the three rows with no sport on file had been matching every sport. Before the new rows, a list naming the University of Washington was read as Washington College, and Cornell University as Cornell College. More schools means more matches on GPA alone; whether a GPA-only score should count as a match is a contract question for Dave and was not touched. Conference moves already announced for July 1, 2027 need a pass next summer.

## 2026-12-23: a school counts as a match on GPA alone

**Decision.** Dave, relayed by Alfred: "YES. A school counts as a match on GPA alone." He changed the locked matching contract himself, on that one point; the amendment is in docs/MATCHING_CONTRACT.md.

**Consequences.** No engine change and no rescore: the app already read it this way, and 5,301 of Bridge's stored matches were GPA-only that evening. What is new is the rule and a law that fails if any screen or the engine stops counting them.

**Still unanswered, and not to be settled by a builder:** whether a two-way player is scored only as a pitcher, whether an outfielder is held to the infield arm number, and whether a transfer's current school is left out of their matches. The app keeps doing what it does today on all three.

## 2026-12-23, later: two-way players, outfield arms, transfers

**Decision.** The three contract questions left open above are settled: a two-way player is scored as a pitcher and in the field and keeps the better one; an outfielder is held to the outfield arm number; the school a transfer is leaving stays out of their matches. Decided for Dave by Alfred, after Dave closed his question queue that night and put calls like these on Alfred and the team. The rules are in docs/MATCHING_CONTRACT.md, amendment of this date.

**Judgment calls inside them.** The first position listed says whether an arm is an outfielder's, so an "OF/1B" is one. A side with no measured number cannot win on staff grades alone. A transfer whose Current School name could be two schools keeps both.

**Consequences.** Engine version 6, so every stored score is rewritten at the next recalculation. A two-way player with one good number now matches as widely as any other athlete with one good number: a 60 time alone can read Safety at every level, marked partial.
