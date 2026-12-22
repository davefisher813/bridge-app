-- Real RLS enforcement test, not just a schema/relationship smoke test.
-- Run as a Postgres superuser (it seeds data, creates a non-superuser
-- role, then SET ROLEs into that role to prove policies actually deny
-- cross-org access). See scripts/README.md for how to run this.
--
-- This replaces the gap flagged in docs/CURRENT_STATE.md: the original
-- migration smoke test (migrations/0001_core_schema.sql + the old
-- /tmp/smoke_test.sql from the same session) ran entirely as superuser,
-- which bypasses RLS unconditionally, so it never actually exercised a
-- policy. This script does.

\set ON_ERROR_STOP on

-- ── Non-superuser role. NOBYPASSRLS is the default for a new role, but
-- said explicitly since the entire point of this script depends on it. ──
drop role if exists app_user;
create role app_user login nobypassrls;
grant usage on schema public to app_user;
grant select, insert, update, delete on all tables in schema public to app_user;
grant usage on schema storage to app_user;
grant select, insert, update, delete on storage.objects to app_user;
grant select on storage.buckets to app_user;
-- Migration 0033 hands the member summary functions to `authenticated`
-- rather than to everyone, which is the role a signed-in caller carries
-- in a real Supabase project. app_user stands in for that caller here,
-- so it joins the role rather than being granted each function by name.
grant authenticated to app_user;

-- ── The first org of a fresh install (migration 0040) ──────────────
-- Before anything is seeded, so orgs is truly empty: the first
-- create_org on an install with no org turns on edits_shared_directory
-- for that org, and every later one (the same owner's second org
-- included) leaves it off. Cleaned up again before the seed below.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'first@fresh.example');
insert into users (id, email, full_name) values ('00000000-0000-0000-0000-0000000000f1', 'first@fresh.example', 'First Installer')
on conflict (id) do update set full_name = excluded.full_name;
do $$
declare n int;
begin
  select count(*) into n from orgs;
  if n <> 0 then raise exception 'FAIL: the fresh-install probe found % orgs already', n; end if;
end $$;
set role app_user;
select set_test_user('00000000-0000-0000-0000-0000000000f1');
select create_org('First Install Org', 'first-install-org');
select create_org('Second Install Org', 'second-install-org');
select set_test_user(null);
reset role;
do $$
declare first_flag boolean; second_flag boolean;
begin
  select edits_shared_directory into first_flag from orgs where slug = 'first-install-org';
  select edits_shared_directory into second_flag from orgs where slug = 'second-install-org';
  if first_flag is distinct from true then raise exception 'FAIL: the first org of a fresh install does not edit the shared directory (%)', first_flag; end if;
  if second_flag is distinct from false then raise exception 'FAIL: a second org edits the shared directory (%)', second_flag; end if;
  raise notice 'PASS: only the first org of a fresh install edits the shared directory';
end $$;
delete from orgs where slug in ('first-install-org', 'second-install-org');
delete from users where id = '00000000-0000-0000-0000-0000000000f1';
delete from auth.users where id = '00000000-0000-0000-0000-0000000000f1';

-- ── Seed: two orgs, two users, one membership each, athletes in both,
-- one shared school, one global benchmark set, one org1-owned set. ──
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'user1@bridge.example'),
  ('00000000-0000-0000-0000-000000000002', 'user2@elitesquad.example'),
  ('00000000-0000-0000-0000-000000000003', 'user3@bridge.example');
insert into users (id, email, full_name) values
  ('00000000-0000-0000-0000-000000000001', 'user1@bridge.example', 'User One'),
  ('00000000-0000-0000-0000-000000000002', 'user2@elitesquad.example', 'User Two'),
  ('00000000-0000-0000-0000-000000000003', 'user3@bridge.example', 'User Three')
on conflict (id) do update set full_name = excluded.full_name;
insert into orgs (id, name, slug) values
  ('00000000-0000-0000-0000-000000000010', 'Bridge', 'bridge'),
  ('00000000-0000-0000-0000-000000000020', 'Elite Squad', 'elite-squad');
-- Bridge runs Fundraising, as on production; member_giving (0064)
-- answers only for an org that does.
update orgs set modules = modules || '{"donor_fundraising": true}'::jsonb where id = '00000000-0000-0000-0000-000000000010';
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000010', 'owner'),
  ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000020', 'owner'),
  -- A Bridge MEMBER, not staff. Until 2026-09-16 every assertion in this
  -- file ran as an owner, which is exactly why the missing role check in
  -- the policies went unnoticed: the suite could not have caught it.
  ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000010', 'member'),
  -- The same person is STAFF in the other org. This is what proves the
  -- role check is scoped per org rather than global: every Bridge write
  -- below must still fail for them, while their Elite Squad writes
  -- succeed. A helper that forgot its org filter would pass every other
  -- assertion in this file.
  ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000020', 'staff');
insert into athletes (id, org_id, recruit_type, name, sport) values
  ('00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000010', 'hs', 'Bridge Athlete A', 'baseball'),
  ('00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-000000000010', 'hs', 'Bridge Athlete B', 'baseball'),
  ('00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000020', 'hs', 'Elite Squad Athlete', 'baseball');
insert into schools (id, name, division) values ('00000000-0000-0000-0000-000000000130', 'Shared Reference School', 'D1');
insert into recruiting_targets (id, org_id, athlete_id, school_id, status) values
  ('00000000-0000-0000-0000-000000000210', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000130', 'In Contact'),
  ('00000000-0000-0000-0000-000000000220', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000130', 'In Contact');
insert into target_communications (org_id, target_id, kind, notes) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000210', 'call', 'Bridge call log'),
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000220', 'call', 'Elite Squad call log');
insert into contacts (org_id, athlete_id, name, role) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Bridge HS Coach', 'hs_coach'),
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Elite Squad HS Coach', 'hs_coach');
insert into target_visits (org_id, target_id, visit_type) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000210', 'unofficial'),
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000220', 'unofficial');
insert into documents (org_id, file_name, file_size, media_type, source_role, status) values
  ('00000000-0000-0000-0000-000000000010', 'bridge-transcript.pdf', 1000, 'application/pdf', 'coordinator', 'pending'),
  ('00000000-0000-0000-0000-000000000020', 'elite-transcript.pdf', 1000, 'application/pdf', 'coordinator', 'pending');
insert into athlete_courses (org_id, athlete_id, title, subject, credit, grade, school_name) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'English 11', 'english', 1.00, 'B', 'Bridge HS'),
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'English 11', 'english', 1.00, 'A', 'Elite HS');
insert into high_school_grading_scales (school_name, bands) values
  ('Bridge HS', '[{"letter":"B","min":83,"max":86}]'::jsonb);
-- Both orgs enter their own scale for the SAME school name. That is the
-- case the org-scoped table exists to make safe: the unique constraint
-- is on (org_id, school_name_key), not on the name alone, so neither
-- org's entry can collide with or overwrite the other's.
insert into org_grading_scales (org_id, school_name, bands, source_note) values
  ('00000000-0000-0000-0000-000000000010', 'Contested HS', '[{"letter":"A","min":90,"max":100}]'::jsonb, 'Bridge typed this'),
  ('00000000-0000-0000-0000-000000000020', 'Contested HS', '[{"letter":"A","min":95,"max":100}]'::jsonb, 'Elite Squad typed this');

-- Approved-course lists, one per org for the same contested school, so
-- the same isolation the grading scales are checked for is checked here.
-- A wrong approved list does not merely change a number: it drops a
-- real core course out of the average entirely.
insert into org_approved_course_lists (id, org_id, school_name, is_complete, source_note) values
  ('00000000-0000-0000-0000-000000000910', '00000000-0000-0000-0000-000000000010', 'Contested HS', false, 'bridge typed this'),
  ('00000000-0000-0000-0000-000000000920', '00000000-0000-0000-0000-000000000020', 'Contested HS', false, 'elite typed this');

insert into org_approved_courses (list_id, org_id, title, subject) values
  ('00000000-0000-0000-0000-000000000910', '00000000-0000-0000-0000-000000000010', 'Bridge Algebra II', 'math'),
  ('00000000-0000-0000-0000-000000000920', '00000000-0000-0000-0000-000000000020', 'Elite Algebra II', 'math');

insert into ncaa_approved_course_lists (id, school_name, is_complete, source_note) values
  ('00000000-0000-0000-0000-000000000930', 'Shared HS', true, 'transcribed from the portal');
insert into ncaa_approved_courses (list_id, title, subject) values
  ('00000000-0000-0000-0000-000000000930', 'Shared English 11', 'english');
-- Fundraising. Donor names and giving histories are the most sensitive
-- rows in this database, so both orgs get one and the assertions below
-- prove neither can see the other's.
insert into donors (id, org_id, name, donor_type, email) values
  ('00000000-0000-0000-0000-000000000310', '00000000-0000-0000-0000-000000000010', 'Bridge Donor', 'individual', 'donor@bridge.example'),
  ('00000000-0000-0000-0000-000000000320', '00000000-0000-0000-0000-000000000020', 'Elite Donor', 'corporate', 'donor@elite.example');
insert into campaigns (id, org_id, name, kind, goal_amount) values
  ('00000000-0000-0000-0000-000000000330', '00000000-0000-0000-0000-000000000010', 'Bridge Invitational', 'event', 25000.00),
  ('00000000-0000-0000-0000-000000000340', '00000000-0000-0000-0000-000000000020', 'Elite Appeal', 'appeal', 5000.00);
insert into gifts (org_id, donor_id, campaign_id, amount, received_on, category, method) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000310', '00000000-0000-0000-0000-000000000330', 200.00, '2026-08-13', 'special_event', 'stripe'),
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000320', '00000000-0000-0000-0000-000000000340', 500.00, '2026-08-13', 'corporate', 'check');
insert into pledges (org_id, donor_id, amount, promised_on, due_on) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000310', 5000.00, '2026-01-15', '2026-12-31'),
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000320', 1000.00, '2026-01-15', '2026-12-31');
insert into grants (org_id, funder_name, status, amount_requested) values
  ('00000000-0000-0000-0000-000000000010', 'Some Foundation', 'researching', 25000.00),
  ('00000000-0000-0000-0000-000000000020', 'Other Foundation', 'applied', 10000.00);
insert into fundraising_budget (org_id, fiscal_year, category, amount) values
  ('00000000-0000-0000-0000-000000000010', 2026, 'individual', 50000.00),
  ('00000000-0000-0000-0000-000000000020', 2026, 'individual', 10000.00);
insert into benchmark_sets (org_id, sport, tiers, positions) values
  (null, 'baseball', '[]'::jsonb, '[]'::jsonb),
  ('00000000-0000-0000-0000-000000000010', 'baseball', '[]'::jsonb, '[]'::jsonb),
  ('00000000-0000-0000-0000-000000000020', 'baseball', '[]'::jsonb, '[]'::jsonb);

-- Board governance. Only Bridge has the module, but the tables are
-- org-scoped like everything else and the isolation is asserted the same
-- way.
insert into boards (id, org_id, name, kind, give_get_amount, min_seats, max_seats) values
  ('00000000-0000-0000-0000-000000000410', '00000000-0000-0000-0000-000000000010', 'Executive Board', 'executive', 10000.00, 1, 15),
  ('00000000-0000-0000-0000-000000000420', '00000000-0000-0000-0000-000000000020', 'Elite Board', 'general', 1000.00, 1, 10);
-- The Bridge seat is user3's: the member login, so member_giving()
-- (migration 0031) has a seat to find.
insert into board_members (id, org_id, board_id, name, donor_id, user_id, status, commitment_amount) values
  ('00000000-0000-0000-0000-000000000430', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000410', 'Example Board Member', '00000000-0000-0000-0000-000000000310', '00000000-0000-0000-0000-000000000003', 'active', 10000.00),
  ('00000000-0000-0000-0000-000000000440', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000420', 'Elite Board Member', '00000000-0000-0000-0000-000000000320', null, 'active', 1000.00);

-- Matching and metrics (migration 0021). Each org gets a metric log
-- entry on its own athlete, a private note on the SAME shared school,
-- and a stored match against it, so the isolation on all three is
-- asserted the same way as everything else. The shared school is the
-- interesting case for the note: the unique constraint is on
-- (org_id, school_id), so both orgs annotate one school without
-- colliding, and neither may read the other's coach contact.
insert into athlete_metrics (id, org_id, athlete_id, metric, value, measured_on, source, source_detail, entered_by) values
  ('00000000-0000-0000-0000-000000000510', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'fbVelo', 86.00, '2026-08-15', 'premier', 'Bridge Showcase', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000520', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'fbVelo', 84.00, '2026-08-15', 'coach', 'practice', '00000000-0000-0000-0000-000000000002');
insert into org_school_notes (id, org_id, school_id, coach_name, coach_email, positions_of_need, notes) values
  ('00000000-0000-0000-0000-000000000530', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000130', 'Bridge Coach Contact', 'coach@bridge.example', '[{"position":"MIF","gradYear":2027}]'::jsonb, 'Bridge typed this'),
  ('00000000-0000-0000-0000-000000000540', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000130', 'Elite Coach Contact', 'coach@elite.example', '[]'::jsonb, 'Elite Squad typed this');
insert into athlete_school_fits (id, org_id, athlete_id, school_id, score, tag, inputs_hash) values
  ('00000000-0000-0000-0000-000000000550', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000130', 93, 'Safety', 'seed'),
  ('00000000-0000-0000-0000-000000000560', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000130', 81, 'Safety', 'seed');

-- ── Assertions, run as app_user impersonating user1 (Bridge only). ──
set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000001');

do $$
declare n int;
begin
  select count(*) into n from athletes; -- USING filters to org_id in (user1's orgs)
  if n <> 2 then raise exception 'FAIL: user1 saw % athletes, expected 2 (Bridge only)', n; end if;
  raise notice 'PASS: user1 sees exactly Bridge''s 2 athletes, not Elite Squad''s';
end $$;

do $$
declare n int;
begin
  select count(*) into n from athletes where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 0 then raise exception 'FAIL: user1 could see % Elite Squad athlete row(s) by filtering directly on org_id', n; end if;
  raise notice 'PASS: filtering directly on the foreign org_id still returns nothing';
end $$;

do $$
begin
  begin
    insert into athletes (org_id, recruit_type, name, sport)
      values ('00000000-0000-0000-0000-000000000020', 'hs', 'Sneaky Insert', 'baseball');
    raise exception 'FAIL: user1 was able to insert an athlete into Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-org insert correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

do $$
declare affected int;
begin
  update athletes set status = 'Committed' where org_id = '00000000-0000-0000-0000-000000000020';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL: user1''s UPDATE touched % row(s) in Elite Squad''s org', affected; end if;
  raise notice 'PASS: UPDATE against a foreign org_id silently affects 0 rows';
end $$;

do $$
declare n int;
begin
  -- Two, not one: user1 and user3 are both Bridge members, and
  -- org_members_self deliberately lets a member see their own org's
  -- roster. The number that matters is that Elite Squad's row is not
  -- among them.
  select count(*) into n from org_members;
  if n <> 2 then raise exception 'FAIL: user1 saw % org_members rows, expected 2 (Bridge''s roster)', n; end if;
  select count(*) into n from org_members where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 0 then raise exception 'FAIL: user1 saw % of Elite Squad''s membership rows', n; end if;
  raise notice 'PASS: user1 sees Bridge''s membership rows and none of Elite Squad''s';
end $$;

do $$
declare n int;
begin
  select count(*) into n from target_communications;
  if n <> 1 then raise exception 'FAIL: user1 saw % target_communications rows, expected 1 (Bridge''s only)', n; end if;
  raise notice 'PASS: user1 sees only Bridge''s communication log entry, not Elite Squad''s';
end $$;

do $$
begin
  begin
    insert into target_communications (org_id, target_id, kind, notes)
      values ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000220', 'call', 'Sneaky log entry');
    raise exception 'FAIL: user1 was able to insert a communication into Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-org communication-log insert correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

do $$
declare n int;
begin
  select count(*) into n from contacts;
  if n <> 1 then raise exception 'FAIL: user1 saw % contacts rows, expected 1 (Bridge''s only)', n; end if;
  raise notice 'PASS: user1 sees only Bridge''s contact, not Elite Squad''s';
end $$;

do $$
begin
  begin
    insert into contacts (org_id, athlete_id, name, role)
      values ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Sneaky Contact', 'other');
    raise exception 'FAIL: user1 was able to insert a contact into Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-org contact insert correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

do $$
declare n int;
begin
  select count(*) into n from target_visits;
  if n <> 1 then raise exception 'FAIL: user1 saw % target_visits rows, expected 1 (Bridge''s only)', n; end if;
  raise notice 'PASS: user1 sees only Bridge''s visit, not Elite Squad''s';
end $$;

do $$
begin
  begin
    insert into target_visits (org_id, target_id, visit_type)
      values ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000220', 'other');
    raise exception 'FAIL: user1 was able to insert a visit into Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-org visit insert correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

do $$
declare n int;
begin
  select count(*) into n from documents;
  if n <> 1 then raise exception 'FAIL: user1 saw % documents rows, expected 1 (Bridge''s only)', n; end if;
  raise notice 'PASS: user1 sees only Bridge''s document, not Elite Squad''s';
end $$;

do $$
begin
  begin
    insert into documents (org_id, file_name, file_size, media_type, source_role)
      values ('00000000-0000-0000-0000-000000000020', 'sneaky.pdf', 10, 'application/pdf', 'admin');
    raise exception 'FAIL: user1 was able to insert a document into Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-org document insert correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

do $$
declare n int;
begin
  select count(*) into n from athlete_courses;
  if n <> 1 then raise exception 'FAIL: user1 saw % athlete_courses rows, expected 1 (Bridge''s only)', n; end if;
  raise notice 'PASS: user1 sees only Bridge''s course rows, not Elite Squad''s';
end $$;

do $$
begin
  begin
    insert into athlete_courses (org_id, athlete_id, title, subject, credit, grade)
      values ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Sneaky', 'math', 1.00, 'A');
    raise exception 'FAIL: user1 was able to insert a course into Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-org course insert correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

-- Grading scales are shared reference data: readable by any signed-in
-- member, writable only by the service role.
do $$
declare n int;
begin
  select count(*) into n from high_school_grading_scales;
  if n <> 1 then raise exception 'FAIL: user1 saw % grading scales, expected 1 (shared reference data)', n; end if;
  raise notice 'PASS: user1 can read the shared grading scale';
end $$;

do $$
begin
  begin
    insert into high_school_grading_scales (school_name, bands) values ('Made Up HS', '[]'::jsonb);
    raise exception 'FAIL: user1 was able to write a grading scale, which would change every org''s eligibility verdicts';
  exception when insufficient_privilege then
    raise notice 'PASS: grading-scale write correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

-- An org's OWN grading scale is the opposite case: writable by its
-- members, invisible to every other org. This is what makes the entry
-- screen safe to build when the shared table stays locked.
do $$
declare n int;
declare bandmin numeric;
begin
  select count(*) into n from org_grading_scales;
  if n <> 1 then raise exception 'FAIL: user1 saw % org grading scales, expected 1 (Bridge''s only)', n; end if;
  select (bands->0->>'min')::numeric into bandmin from org_grading_scales;
  if bandmin <> 90 then raise exception 'FAIL: user1 saw Elite Squad''s bands for Contested HS, not Bridge''s'; end if;
  raise notice 'PASS: user1 sees only Bridge''s own scale for a school both orgs entered';
end $$;

do $$
begin
  insert into org_grading_scales (org_id, school_name, bands, source_note)
    values ('00000000-0000-0000-0000-000000000010', 'Bridge HS', '[{"letter":"A","min":90,"max":100}]'::jsonb, 'typed by a coordinator');
  raise notice 'PASS: user1 can enter a grading scale for their own org';
end $$;

do $$
begin
  begin
    insert into org_grading_scales (org_id, school_name, bands)
      values ('00000000-0000-0000-0000-000000000020', 'Sneaky HS', '[]'::jsonb);
    raise exception 'FAIL: user1 was able to write a grading scale into Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-org grading-scale insert correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

do $$
declare n int;
begin
  update org_grading_scales set source_note = 'tampered' where org_id = '00000000-0000-0000-0000-000000000020';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: user1 updated % of Elite Squad''s grading-scale rows', n; end if;
  raise notice 'PASS: user1 cannot update Elite Squad''s grading scale';
end $$;

-- The approved-course list decides whether a course counts at all, so
-- one org's copy reaching another is a worse failure than a wrong
-- conversion table: it removes credits rather than re-weighting them.
do $$
declare n int;
declare t text;
begin
  select count(*) into n from org_approved_course_lists;
  if n <> 1 then raise exception 'FAIL: user1 saw % org approved lists, expected 1 (Bridge''s only)', n; end if;
  select title into t from org_approved_courses;
  if t <> 'Bridge Algebra II' then raise exception 'FAIL: user1 saw Elite Squad''s approved course "%s", not Bridge''s', t; end if;
  raise notice 'PASS: user1 sees only Bridge''s own approved list for a school both orgs entered';
end $$;

do $$
begin
  begin
    insert into org_approved_course_lists (org_id, school_name)
      values ('00000000-0000-0000-0000-000000000020', 'Sneaky HS');
    raise exception 'FAIL: user1 was able to write an approved list into Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-org approved-list insert correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

do $$
declare n int;
begin
  update org_approved_courses set title = 'tampered' where org_id = '00000000-0000-0000-0000-000000000020';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: user1 updated % of Elite Squad''s approved courses', n; end if;
  raise notice 'PASS: user1 cannot update Elite Squad''s approved courses';
end $$;

-- The shared, verified list is readable by everyone and writable by
-- nobody through the API: a wrong row on it rewrites every eligibility
-- verdict at that school in every org at once.
do $$
declare n int;
begin
  select count(*) into n from ncaa_approved_course_lists;
  if n <> 1 then raise exception 'FAIL: user1 saw % shared approved lists, expected 1', n; end if;
  raise notice 'PASS: user1 can read the shared NCAA approved list';
end $$;

do $$
begin
  begin
    insert into ncaa_approved_course_lists (school_name) values ('Forged HS');
    raise exception 'FAIL: user1 wrote to the shared NCAA approved-list table';
  exception when insufficient_privilege then
    raise notice 'PASS: shared approved-list insert correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

do $$
declare n int;
begin
  update ncaa_approved_courses set title = 'tampered';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: user1 updated % rows of the shared approved course table', n; end if;
  raise notice 'PASS: user1 cannot update the shared approved course table';
end $$;

do $$
declare n int;
begin
  select count(*) into n from benchmark_sets;
  if n <> 2 then raise exception 'FAIL: user1 saw % benchmark_sets, expected 2 (Bridge''s + the global default)', n; end if;
  raise notice 'PASS: user1 sees Bridge''s benchmark set plus the shared/global one, not Elite Squad''s';
end $$;

do $$
declare n int;
begin
  select count(*) into n from users;
  -- Own row plus the Bridge member's (migration 0018: colleagues see
  -- each other). Elite Squad's owner stays invisible; asserted below.
  if n <> 2 then raise exception 'FAIL: user1 saw % users rows, expected 2 (self and the Bridge member)', n; end if;
  raise notice 'PASS: profile rows are limited to the caller and their colleagues';
end $$;

do $$
declare n int;
begin
  select count(*) into n from schools;
  if n <> 1 then raise exception 'FAIL: user1 saw % schools, expected 1 (shared reference data)', n; end if;
  raise notice 'PASS: shared reference data (schools) is visible regardless of org';
end $$;

do $$
begin
  -- schools has no INSERT policy at all - deliberately (migration 0001's
  -- comment, docs/DECISIONS.md). src/lib/actions/schools.ts's createSchool
  -- is the one door in, and it goes through the service-role client after
  -- its own requireOwner() check, never through a normal RLS-scoped
  -- insert like this one - this proves that door stays the only one.
  begin
    insert into schools (name, division) values ('Sneaky School', 'D1');
    raise exception 'FAIL: an ordinary authenticated user was able to insert a school';
  exception when insufficient_privilege then
    raise notice 'PASS: schools insert correctly rejected by RLS for an ordinary user (%.)', sqlerrm;
  end;
end $$;

do $$
declare n int;
begin
  -- Regression test: orgs had RLS enabled with zero policies until this
  -- was caught building the org-resolution page, which silently denied
  -- every row to every non-owner role, including a member reading their
  -- own org.
  select count(*) into n from orgs;
  if n <> 1 then raise exception 'FAIL: user1 saw % orgs, expected 1 (their own Bridge row, not Elite Squad''s)', n; end if;
  raise notice 'PASS: user1 can read their own org row, not the other org''s';
end $$;

-- ── Fundraising. Donor records are the rows whose leaking would matter
-- most, so they get the same cross-org treatment as everything else. ──
do $$
declare n int;
begin
  select count(*) into n from donors;
  if n <> 1 then raise exception 'FAIL: user1 saw % donors, expected 1 (Bridge''s only)', n; end if;
  select count(*) into n from gifts;
  if n <> 1 then raise exception 'FAIL: user1 saw % gifts, expected 1', n; end if;
  select count(*) into n from pledges;
  if n <> 1 then raise exception 'FAIL: user1 saw % pledges, expected 1', n; end if;
  select count(*) into n from grants;
  if n <> 1 then raise exception 'FAIL: user1 saw % grants, expected 1', n; end if;
  raise notice 'PASS: user1 sees only Bridge''s donors, gifts, pledges and grants';
end $$;

do $$
begin
  begin
    insert into gifts (org_id, amount, received_on, category, method)
      values ('00000000-0000-0000-0000-000000000020', 1.00, '2026-09-16', 'individual', 'cash');
    raise exception 'FAIL: user1 booked a gift into Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-org gift insert correctly rejected by RLS';
  end;
end $$;

do $$
declare n int;
begin
  update donors set email = 'stolen@example.com' where org_id = '00000000-0000-0000-0000-000000000020';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: user1 rewrote % of Elite Squad''s donor records', n; end if;
  raise notice 'PASS: user1 cannot touch Elite Squad''s donor records';
end $$;

-- A gift must be money. A zero row is not a correction, it is a mistake,
-- and it inflates the gift count and the donor count for nothing.
do $$
begin
  begin
    insert into gifts (org_id, amount, received_on, category, method)
      values ('00000000-0000-0000-0000-000000000010', 0, '2026-09-16', 'individual', 'cash');
    raise exception 'FAIL: a gift of zero was accepted';
  exception when check_violation then
    raise notice 'PASS: a gift of zero is refused by the database';
  end;
end $$;

-- A pledge of zero or less is not a promise.
do $$
begin
  begin
    insert into pledges (org_id, donor_id, amount, promised_on)
      values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000310', -5.00, '2026-09-16');
    raise exception 'FAIL: a negative pledge was accepted';
  exception when check_violation then
    raise notice 'PASS: a negative pledge is refused by the database';
  end;
end $$;

-- Stripe delivers the same webhook more than once. Without the unique
-- index a replay books the donation twice and the year's total is wrong
-- in the direction nobody questions.
do $$
begin
  insert into gifts (org_id, amount, received_on, category, method, external_ref)
    values ('00000000-0000-0000-0000-000000000010', 200.00, '2026-08-13', 'special_event', 'stripe', 'pi_test_123');
  begin
    insert into gifts (org_id, amount, received_on, category, method, external_ref)
      values ('00000000-0000-0000-0000-000000000010', 200.00, '2026-08-13', 'special_event', 'stripe', 'pi_test_123');
    raise exception 'FAIL: the same Stripe payment was booked twice';
  exception when unique_violation then
    raise notice 'PASS: replaying a Stripe payment cannot double-book a gift';
  end;
end $$;

-- The same reference in a DIFFERENT org is a different payment and must
-- still be allowed, or one org's ids would block another's.
do $$
begin
  insert into gifts (org_id, amount, received_on, category, method, external_ref)
    values ('00000000-0000-0000-0000-000000000010', 50.00, '2026-08-13', 'individual', 'stripe', null);
  insert into gifts (org_id, amount, received_on, category, method, external_ref)
    values ('00000000-0000-0000-0000-000000000010', 50.00, '2026-08-13', 'individual', 'stripe', null);
  raise notice 'PASS: two gifts with no external reference do not collide';
end $$;

-- ── Board governance, same isolation as everything else. ──
do $$
declare n int;
begin
  select count(*) into n from boards;
  if n <> 1 then raise exception 'FAIL: user1 saw % boards, expected 1 (Bridge''s)', n; end if;
  select count(*) into n from board_members;
  if n <> 1 then raise exception 'FAIL: user1 saw % board members, expected 1', n; end if;
  raise notice 'PASS: user1 sees only Bridge''s boards and board members';
end $$;

do $$
declare n int;
begin
  update board_members set name = 'Tampered' where org_id = '00000000-0000-0000-0000-000000000020';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: user1 rewrote % of Elite Squad''s board records', n; end if;
  raise notice 'PASS: user1 cannot touch the other org''s board';
end $$;

-- A sport board's seat range has to make sense. max below min would let
-- a board be simultaneously full and below its floor.
do $$
begin
  begin
    insert into boards (org_id, name, kind, min_seats, max_seats)
      values ('00000000-0000-0000-0000-000000000010', 'Impossible Board', 'sport', 5, 3);
    raise exception 'FAIL: a board with max_seats below min_seats was accepted';
  exception when check_violation then
    raise notice 'PASS: a board cannot have fewer maximum seats than minimum';
  end;
end $$;

-- A term that ends before it starts is a typo that would make every
-- date calculation downstream wrong.
do $$
begin
  begin
    insert into board_members (org_id, board_id, name, term_start, term_end)
      values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000410', 'Backwards Term', '2026-12-31', '2026-01-01');
    raise exception 'FAIL: a term ending before it starts was accepted';
  exception when check_violation then
    raise notice 'PASS: a board term cannot end before it starts';
  end;
end $$;

-- The get half: a gift can be credited to the board member who brought
-- it in, and that credit is org-scoped like the gift itself.
do $$
declare n int;
begin
  update gifts set solicited_by = '00000000-0000-0000-0000-000000000430'
    where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n < 1 then raise exception 'FAIL: could not credit a gift to a board member'; end if;
  raise notice 'PASS: a gift can be credited to the member who brought it in';
end $$;

-- ── Matching and metrics (migration 0021). A metric log entry, a
-- private note on the shared school and a stored match: user1 sees
-- Bridge's row in each and cannot write or rewrite an Elite Squad one. ──
do $$
declare n int;
begin
  select count(*) into n from athlete_metrics;
  if n <> 1 then raise exception 'FAIL: user1 saw % athlete_metrics rows, expected 1 (Bridge''s only)', n; end if;
  select count(*) into n from athlete_metrics where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 0 then raise exception 'FAIL: user1 could see % Elite Squad metric row(s) by filtering directly on org_id', n; end if;
  raise notice 'PASS: user1 sees only Bridge''s metric log, not Elite Squad''s';
end $$;

do $$
begin
  begin
    insert into athlete_metrics (org_id, athlete_id, metric, value, measured_on)
      values ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'fbVelo', 90.00, '2026-09-01');
    raise exception 'FAIL: user1 was able to log a metric into Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-org metric insert correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

do $$
declare n int;
declare who text;
begin
  select count(*) into n from org_school_notes;
  if n <> 1 then raise exception 'FAIL: user1 saw % org_school_notes rows, expected 1 (Bridge''s only)', n; end if;
  select coach_name into who from org_school_notes;
  if who <> 'Bridge Coach Contact' then raise exception 'FAIL: user1 saw Elite Squad''s coach contact "%" on a school both orgs annotated', who; end if;
  raise notice 'PASS: user1 sees only Bridge''s own note on a school both orgs annotated';
end $$;

do $$
begin
  begin
    insert into org_school_notes (org_id, school_id, coach_name)
      values ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000130', 'Sneaky Coach');
    raise exception 'FAIL: user1 was able to write a school note into Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-org school-note insert correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

do $$
declare n int;
declare s int;
begin
  select count(*) into n from athlete_school_fits;
  if n <> 1 then raise exception 'FAIL: user1 saw % athlete_school_fits rows, expected 1 (Bridge''s only)', n; end if;
  select score into s from athlete_school_fits;
  if s <> 93 then raise exception 'FAIL: user1 saw Elite Squad''s stored match (score %), not Bridge''s', s; end if;
  raise notice 'PASS: user1 sees only Bridge''s stored match against the shared school';
end $$;

do $$
begin
  begin
    insert into athlete_school_fits (org_id, athlete_id, school_id, score, tag, inputs_hash)
      values ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000130', 99, 'Safety', 'sneaky');
    raise exception 'FAIL: user1 was able to store a match in Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-org stored-match insert correctly rejected by RLS (%.)', sqlerrm;
  end;
end $$;

do $$
declare n int;
begin
  update athlete_metrics set value = 99 where org_id = '00000000-0000-0000-0000-000000000020';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: user1 rewrote % of Elite Squad''s metric entries', n; end if;
  update org_school_notes set notes = 'tampered' where org_id = '00000000-0000-0000-0000-000000000020';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: user1 rewrote % of Elite Squad''s school notes', n; end if;
  update athlete_school_fits set score = 0 where org_id = '00000000-0000-0000-0000-000000000020';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: user1 rewrote % of Elite Squad''s stored matches', n; end if;
  raise notice 'PASS: user1 cannot rewrite Elite Squad''s metrics, school notes or stored matches';
end $$;

-- And the owner must still be able to write their own org's rows, or
-- the metrics screen saves nothing and reports no error.
do $$
declare n int;
begin
  insert into athlete_metrics (org_id, athlete_id, metric, value, measured_on, source, source_detail)
    values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', 'sixty', 6.90, '2026-09-14', 'coach', 'practice');
  delete from athlete_metrics where athlete_id = '00000000-0000-0000-0000-000000000111';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: an owner deleted % metric rows, expected 1', n; end if;
  update org_school_notes set notes = 'owner edited this' where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: an owner updated % school notes, expected 1', n; end if;
  update athlete_school_fits set computed_at = now() where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: an owner updated % stored matches, expected 1', n; end if;
  raise notice 'PASS: an owner can log a metric, edit a school note and restore a stored match in their own org';
end $$;

-- ── The member pass. user3 belongs to Bridge with role `member` (Bridge
-- calls it Board). Until migration 0031 a member read every org table
-- exactly like an owner and could only be stopped from writing. Since
-- 0031 a member reads no org rows at all: what they get is the three
-- summary functions, and this pass proves both halves. Writes still
-- all fail. ──
select set_test_user('00000000-0000-0000-0000-000000000003');

do $$
declare n int;
begin
  -- user3 belongs to both orgs, as a member of Bridge and staff of Elite
  -- Squad, so the totals are checked per org rather than overall.
  select count(*) into n from athletes where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a member saw % Bridge athlete rows, expected 0 (migration 0031: summaries only)', n; end if;
  select count(*) into n from athletes where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 1 then raise exception 'FAIL: as Elite staff, user3 saw % Elite athletes, expected 1', n; end if;
  raise notice 'PASS: a member reads no athlete rows in the org where they are a member, and still reads them where they are staff';
end $$;

do $$
declare n int;
begin
  select count(*) into n from recruiting_targets where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a member saw % Bridge targets', n; end if;
  select count(*) into n from target_communications where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a member saw % Bridge call notes', n; end if;
  select count(*) into n from documents where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a member saw % Bridge documents', n; end if;
  select count(*) into n from gifts where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a member saw % Bridge gift rows', n; end if;
  raise notice 'PASS: a member reads no targets, call notes, documents or gift rows';
end $$;

-- Donor records specifically: a member reads none and cannot change one.
do $$
declare n int;
begin
  select count(*) into n from donors where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a member saw % Bridge donors, expected 0', n; end if;
  update donors set email = 'member@example.com' where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a member rewrote % donor records', n; end if;
  raise notice 'PASS: a member reads no donors and cannot change one';
end $$;

-- What a member does get: the program as names and stages.
do $$
declare n int; st text;
begin
  select count(*) into n from member_program('00000000-0000-0000-0000-000000000010');
  if n <> 2 then raise exception 'FAIL: member_program returned % Bridge athletes, expected 2', n; end if;
  select stage into st from member_program('00000000-0000-0000-0000-000000000010') where athlete_id = '00000000-0000-0000-0000-000000000110';
  if st <> 'Targeting' then raise exception 'FAIL: the seeded athlete with an In Contact target reads as %, expected Targeting', st; end if;
  select count(*) into n from member_program_schools('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110');
  if n <> 1 then raise exception 'FAIL: member_program_schools returned % schools, expected 1', n; end if;
  raise notice 'PASS: a member reads the program as names and stages through member_program';
end $$;

-- And giving: the rows with names stripped except on their own gifts.
do $$
declare j jsonb; n int; dn text;
begin
  j := member_giving('00000000-0000-0000-0000-000000000010');
  if j is null then raise exception 'FAIL: member_giving returned null for the member''s own org'; end if;
  if (j->>'my_seat_id') <> '00000000-0000-0000-0000-000000000430' then raise exception 'FAIL: member_giving did not find the caller''s seat: %', j->>'my_seat_id'; end if;
  -- Earlier passes booked more gifts as the owner; what matters is that
  -- the seeded gift from the seat's own donor carries its donor's name
  -- and every gift not credited to the seat carries none.
  select count(*) into n from jsonb_array_elements(j->'gifts') g where g->>'donor_id' = '00000000-0000-0000-0000-000000000310' and g->>'donor_name' = 'Bridge Donor';
  if n < 1 then raise exception 'FAIL: a gift credited to the caller''s seat lost its donor name'; end if;
  select count(*) into n from jsonb_array_elements(j->'gifts') g
    where g->>'donor_name' is not null
      and not (g->>'solicited_by' = '00000000-0000-0000-0000-000000000430' or g->>'donor_id' = '00000000-0000-0000-0000-000000000310');
  if n <> 0 then raise exception 'FAIL: member_giving named the donor on % gifts not credited to the caller', n; end if;
  dn := null;
  -- Another seat's name is not.
  select count(*) into n from jsonb_array_elements(j->'seats') s where s->>'name' is not null and s->>'id' <> '00000000-0000-0000-0000-000000000430';
  if n <> 0 then raise exception 'FAIL: member_giving exposed % other seats'' names', n; end if;
  raise notice 'PASS: a member reads giving through member_giving, with names only on their own credited gifts';
end $$;

-- A member still sees who to ask: the org's owner and staff.
do $$
declare n int;
begin
  select count(*) into n from org_members where org_id = '00000000-0000-0000-0000-000000000010' and role in ('owner', 'staff');
  if n < 1 then raise exception 'FAIL: a member cannot see the owner or staff of their org (saw %)', n; end if;
  select count(*) into n from users where id = '00000000-0000-0000-0000-000000000001';
  if n <> 1 then raise exception 'FAIL: a member cannot read the owner''s profile row'; end if;
  raise notice 'PASS: a member sees the org''s owner and staff, so Who to Ask has names';
end $$;

do $$
begin
  begin
    insert into gifts (org_id, amount, received_on, category, method)
      values ('00000000-0000-0000-0000-000000000010', 100.00, '2026-09-16', 'individual', 'cash');
    raise exception 'FAIL: a member booked a gift in their own org';
  exception when insufficient_privilege then
    raise notice 'PASS: a member cannot book a gift';
  end;
end $$;

do $$
declare n int;
begin
  select count(*) into n from org_grading_scales where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a member saw % Bridge grading scales, expected 0 (migration 0031)', n; end if;
  raise notice 'PASS: a member reads no grading scales';
end $$;

-- Every org-scoped table, insert. A loop rather than eight copies: the
-- failure being guarded against is one table quietly not getting the
-- same treatment, and a loop cannot skip one by typo.
do $$
declare
  t text;
  stmt text;
  org uuid := '00000000-0000-0000-0000-000000000010';
  ath uuid := '00000000-0000-0000-0000-000000000110';
  tgt uuid := '00000000-0000-0000-0000-000000000210';
  inserts text[][] := array[
    array['athletes', 'insert into athletes (org_id, recruit_type, name, sport) values (%L, ''hs'', ''Member Insert'', ''baseball'')'],
    array['recruiting_targets', 'insert into recruiting_targets (org_id, athlete_id, school_id, status) values (%L, ''00000000-0000-0000-0000-000000000110'', ''00000000-0000-0000-0000-000000000130'', ''Target'')'],
    array['target_communications', 'insert into target_communications (org_id, target_id, kind, notes) values (%L, ''00000000-0000-0000-0000-000000000210'', ''call'', ''member wrote this'')'],
    array['contacts', 'insert into contacts (org_id, athlete_id, name, role) values (%L, ''00000000-0000-0000-0000-000000000110'', ''Member Contact'', ''hs_coach'')'],
    array['target_visits', 'insert into target_visits (org_id, target_id, visit_type) values (%L, ''00000000-0000-0000-0000-000000000210'', ''unofficial'')'],
    array['documents', 'insert into documents (org_id, file_name, file_size, media_type, source_role, status) values (%L, ''m.pdf'', 10, ''application/pdf'', ''coordinator'', ''pending'')'],
    array['athlete_courses', 'insert into athlete_courses (org_id, athlete_id, title, subject, credit, grade) values (%L, ''00000000-0000-0000-0000-000000000110'', ''Member Course'', ''math'', 1.00, ''A'')'],
    array['org_grading_scales', 'insert into org_grading_scales (org_id, school_name, bands) values (%L, ''Member HS'', ''[]''::jsonb)'],
    array['org_approved_course_lists', 'insert into org_approved_course_lists (org_id, school_name) values (%L, ''Member HS'')'],
    array['org_approved_courses', 'insert into org_approved_courses (list_id, org_id, title, subject) values (''00000000-0000-0000-0000-000000000910'', %L, ''Member Course'', ''math'')'],
    array['athlete_metrics', 'insert into athlete_metrics (org_id, athlete_id, metric, value, measured_on) values (%L, ''00000000-0000-0000-0000-000000000110'', ''fbVelo'', 90.00, ''2026-09-01'')'],
    array['org_school_notes', 'insert into org_school_notes (org_id, school_id, coach_name) values (%L, ''00000000-0000-0000-0000-000000000130'', ''Member Coach'')'],
    array['athlete_school_fits', 'insert into athlete_school_fits (org_id, athlete_id, school_id, score, tag, inputs_hash) values (%L, ''00000000-0000-0000-0000-000000000111'', ''00000000-0000-0000-0000-000000000130'', 50, ''Fit'', ''member'')'],
    array['athlete_checkins', 'insert into athlete_checkins (org_id, athlete_id, kind) values (%L, ''00000000-0000-0000-0000-000000000110'', ''call'')'],
    array['athlete_messages', 'insert into athlete_messages (org_id, athlete_id, author_id, body) values (%L, ''00000000-0000-0000-0000-000000000110'', ''00000000-0000-0000-0000-000000000003'', ''member wrote this'')'],
    array['athlete_message_reads', 'insert into athlete_message_reads (org_id, athlete_id, user_id) values (%L, ''00000000-0000-0000-0000-000000000110'', ''00000000-0000-0000-0000-000000000003'')'],
    array['activity_log', 'insert into activity_log (org_id, athlete_id, actor_id, action, subject_type, summary) values (%L, ''00000000-0000-0000-0000-000000000110'', ''00000000-0000-0000-0000-000000000003'', ''athlete_edited'', ''athlete'', ''Edited Bridge Athlete A'')'],
    array['assignments', 'insert into assignments (org_id, athlete_id, title, created_by) values (%L, ''00000000-0000-0000-0000-000000000110'', ''Member Assignment'', ''00000000-0000-0000-0000-000000000003'')']
  ];
begin
  for i in 1 .. array_length(inserts, 1) loop
    t := inserts[i][1];
    stmt := format(inserts[i][2], org);
    begin
      execute stmt;
      raise exception 'FAIL: a member was able to insert into % in their own org', t;
    exception when insufficient_privilege then
      raise notice 'PASS: member insert into % correctly rejected by RLS', t;
    end;
  end loop;
  -- Silences the unused-variable warnings for the fixed UUIDs above,
  -- which are referenced inside the literal statements rather than as
  -- format arguments.
  perform ath, tgt;
end $$;

-- Update and delete, on rows the member can genuinely see. These are the
-- dangerous ones: a member who can UPDATE can rewrite a GPA or a grade,
-- and a member who can DELETE can remove an athlete's whole record.
do $$
declare n int;
begin
  update athletes set name = 'Tampered' where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a member updated % athlete rows in their own org', n; end if;
  raise notice 'PASS: a member cannot update an athlete';
end $$;

do $$
declare n int;
begin
  update athlete_courses set grade = 'A' where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a member rewrote % course grades', n; end if;
  raise notice 'PASS: a member cannot rewrite a course grade';
end $$;

do $$
declare n int;
begin
  update org_grading_scales set bands = '[]'::jsonb where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a member rewrote % grading scales, changing every eligibility verdict in the org', n; end if;
  raise notice 'PASS: a member cannot rewrite a grading scale';
end $$;

do $$
declare n int;
begin
  delete from recruiting_targets where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a member deleted % recruiting targets', n; end if;
  raise notice 'PASS: a member cannot delete a recruiting target';
end $$;

do $$
declare n int;
begin
  delete from documents where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a member deleted % documents', n; end if;
  raise notice 'PASS: a member cannot delete a document';
end $$;

-- The metrics log and the stored matches: since migration 0031 a member
-- reads neither (a board member sees names and stages, not numbers) and
-- still cannot change a number or remove a match.
do $$
declare n int;
begin
  select count(*) into n from athlete_metrics where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a member saw % Bridge metric entries, expected 0 (migration 0031)', n; end if;
  select count(*) into n from athlete_school_fits where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a member saw % Bridge stored matches, expected 0 (migration 0031)', n; end if;
  update athlete_metrics set value = 99 where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a member rewrote % metric entries', n; end if;
  update org_school_notes set coach_email = 'member@example.com' where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a member rewrote % school notes', n; end if;
  delete from athlete_school_fits where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a member deleted % stored matches', n; end if;
  raise notice 'PASS: a member reads no metrics or matches and cannot rewrite a number, a note or a match';
end $$;

-- The shared benchmark set has a null org_id and belongs to nobody. The
-- old `for all using (org_id is null or ...)` policy made it writable by
-- any member of any org, which would have changed athletic scoring for
-- every organization on the platform.
do $$
declare n int;
begin
  update benchmark_sets set sport = 'tampered' where org_id is null;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a member rewrote the shared benchmark set, which every org reads';
  end if;
  raise notice 'PASS: nobody can write the shared benchmark set through RLS';
end $$;

-- And an owner must still be able to do all of this, or the fix has
-- simply broken the app instead of securing it.
select set_test_user('00000000-0000-0000-0000-000000000001');

do $$
declare n int;
begin
  insert into athletes (org_id, recruit_type, name, sport)
    values ('00000000-0000-0000-0000-000000000010', 'hs', 'Owner Insert', 'baseball');
  update athletes set name = 'Owner Renamed' where name = 'Owner Insert';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: an owner updated % rows, expected 1', n; end if;
  delete from athletes where name = 'Owner Renamed';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: an owner deleted % rows, expected 1', n; end if;
  raise notice 'PASS: an owner can still insert, update and delete in their own org';
end $$;

do $$
declare n int;
begin
  insert into org_grading_scales (org_id, school_name, bands, source_note)
    values ('00000000-0000-0000-0000-000000000010', 'Owner HS', '[]'::jsonb, 'owner typed this');
  update org_grading_scales set source_note = 'owner edited this' where school_name = 'Owner HS';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: an owner updated % grading scales, expected 1', n; end if;
  raise notice 'PASS: an owner can still enter and correct a grading scale';
end $$;

-- A staff member, not just an owner, has to be able to write. STAFF_ROLES
-- is owner plus staff everywhere in the app, and a policy that only
-- admitted owners would break every coordinator. user3 was seeded as
-- staff in Elite Squad at the top of this file, alongside their Bridge
-- membership.
select set_test_user('00000000-0000-0000-0000-000000000003');

do $$
declare n int;
begin
  insert into athletes (org_id, recruit_type, name, sport)
    values ('00000000-0000-0000-0000-000000000020', 'hs', 'Staff Insert', 'baseball');
  delete from athletes where name = 'Staff Insert';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: staff deleted % rows, expected 1', n; end if;
  raise notice 'PASS: a staff member can write in the org where they are staff';
end $$;

do $$
begin
  -- The same person is only a MEMBER of Bridge. Being staff somewhere
  -- else must not carry over, which a helper that forgot its org filter
  -- would get wrong while passing every test above.
  begin
    insert into athletes (org_id, recruit_type, name, sport)
      values ('00000000-0000-0000-0000-000000000010', 'hs', 'Crossover', 'baseball');
    raise exception 'FAIL: being staff in one org let this user write to an org where they are only a member';
  exception when insufficient_privilege then
    raise notice 'PASS: staff in one org is still only a member in the other';
  end;
end $$;

-- ── Anonymous: no auth.uid() at all. Every org-scoped table should be
-- empty, not merely filtered down. ──
select set_test_user(null);

do $$
declare n int;
begin
  select count(*) into n from athletes;
  if n <> 0 then raise exception 'FAIL: an anonymous session (no auth.uid()) saw % athlete rows, expected 0', n; end if;
  raise notice 'PASS: anonymous session sees zero athletes';
end $$;

do $$
declare n int;
begin
  select count(*) into n from org_members;
  if n <> 0 then raise exception 'FAIL: an anonymous session saw % org_members rows, expected 0', n; end if;
  raise notice 'PASS: anonymous session sees zero org_members rows';
end $$;

do $$
declare n int;
begin
  select count(*) into n from target_communications;
  if n <> 0 then raise exception 'FAIL: an anonymous session saw % target_communications rows, expected 0', n; end if;
  raise notice 'PASS: anonymous session sees zero communication-log rows';
end $$;

do $$
declare n int;
begin
  select count(*) into n from contacts;
  if n <> 0 then raise exception 'FAIL: an anonymous session saw % contacts rows, expected 0', n; end if;
  raise notice 'PASS: anonymous session sees zero contacts rows';
end $$;

do $$
declare n int;
begin
  select count(*) into n from target_visits;
  if n <> 0 then raise exception 'FAIL: an anonymous session saw % target_visits rows, expected 0', n; end if;
  raise notice 'PASS: anonymous session sees zero target_visits rows';
end $$;

do $$
declare n int;
begin
  select count(*) into n from documents;
  if n <> 0 then raise exception 'FAIL: an anonymous session saw % documents rows, expected 0', n; end if;
  raise notice 'PASS: anonymous session sees zero documents rows';
end $$;

do $$
declare n int;
begin
  select count(*) into n from athlete_courses;
  if n <> 0 then raise exception 'FAIL: an anonymous session saw % athlete_courses rows, expected 0', n; end if;
  raise notice 'PASS: anonymous session sees zero course rows';
end $$;

do $$
declare n int;
begin
  select count(*) into n from high_school_grading_scales;
  if n <> 0 then raise exception 'FAIL: an anonymous session saw % grading scales, expected 0', n; end if;
  raise notice 'PASS: anonymous session sees zero grading scales';
end $$;

do $$
declare n int;
begin
  select count(*) into n from org_grading_scales;
  if n <> 0 then raise exception 'FAIL: an anonymous session saw % org grading scales, expected 0', n; end if;
  raise notice 'PASS: anonymous session sees zero org grading scales';
end $$;

do $$
declare n int;
begin
  select count(*) into n from athlete_metrics;
  if n <> 0 then raise exception 'FAIL: an anonymous session saw % metric entries, expected 0', n; end if;
  select count(*) into n from org_school_notes;
  if n <> 0 then raise exception 'FAIL: an anonymous session saw % school notes, expected 0', n; end if;
  select count(*) into n from athlete_school_fits;
  if n <> 0 then raise exception 'FAIL: an anonymous session saw % stored matches, expected 0', n; end if;
  raise notice 'PASS: anonymous session sees zero metrics, school notes or stored matches';
end $$;

reset role;

\echo 'ALL RLS ASSERTIONS PASSED'

-- ── Coverage, asked of the database rather than of the SQL text ──────
-- Added 2026-09-17. A regex over the migrations cannot see a policy
-- created in a DO loop with format(), which is how the fundraising and
-- governance tables get theirs, so the check that every org-scoped table
-- is actually guarded belongs here where the answer is authoritative.
do $$
declare
  unguarded text[] := '{}';
  t record;
begin
  for t in
    select c.relname as name, c.relrowsecurity as rls
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and exists (
        select 1 from pg_attribute a
        where a.attrelid = c.oid and a.attname = 'org_id' and a.attnum > 0 and not a.attisdropped
      )
  loop
    if not t.rls then
      unguarded := unguarded || (t.name || ': carries org_id with row level security OFF');
    elsif not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.name) then
      unguarded := unguarded || (t.name || ': row level security on, but no policy, so nothing is readable');
    end if;
  end loop;

  if array_length(unguarded, 1) > 0 then
    raise exception 'FAIL: % org-scoped table(s) unguarded: %', array_length(unguarded, 1), array_to_string(unguarded, '; ');
  end if;
  raise notice 'PASS: every table carrying org_id has row level security and at least one policy';
end $$;

-- "At least one policy" is weaker than it sounds, in two directions, and
-- both have already happened once in this repo.
--
-- Too few: a table with only a SELECT policy is readable and can never
-- be written by anybody through the API. A feature built on one saves
-- nothing and reports no error, which is the exact shape of the
-- grading-scale bug that produced src/laws/dataLaws.test.ts.
--
-- Too many: a single `for all` policy satisfies "has a policy" and lets
-- any MEMBER write, which is what migration 0010 was written to undo.
-- Nothing has stopped one coming back since.
do $$
declare
  problems text[] := '{}';
  t record;
  cmds text[];
  -- Tables an org genuinely cannot write through the ordinary client,
  -- each with the reason, so that adding to this list is a decision
  -- rather than a way to silence the check.
  --
  -- org_members is the one that matters and it is deliberate. Membership
  -- is what grants access to everything else, and the row carries its own
  -- `role` column, so an INSERT policy keyed off _staff_org_ids() would
  -- let any staff member write themselves a second row as owner of their
  -- own org. There is no invitation flow yet; when there is, it belongs
  -- behind the service role or a SECURITY DEFINER function that cannot be
  -- handed a role, not behind an ordinary policy.
  --
  -- view_as_sessions (0074) is the other, for a different reason: it
  -- decides whose identity every policy evaluates, so a policy that let
  -- a client write a row would let an Admin name anyone. Its only writers
  -- are start_view_as and end_view_as, SECURITY DEFINER, which check the
  -- real caller; the RLS block for 0074 asserts nobody inserts, updates
  -- or deletes a row directly and that the grants are gone as well.
  write_exempt text[] := array['org_members', 'view_as_sessions'];
begin
  for t in
    select c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and exists (
        select 1 from pg_attribute a
        where a.attrelid = c.oid and a.attname = 'org_id' and a.attnum > 0 and not a.attisdropped
      )
    order by c.relname
  loop
    select array_agg(distinct p.cmd) into cmds
    from pg_policies p where p.schemaname = 'public' and p.tablename = t.name;

    -- ALL is never right on an org-scoped table: read is by membership
    -- and write is by staff, so one policy cannot express both.
    if 'ALL' = any(cmds) then
      problems := problems || (t.name || ': has a `for all` policy, which cannot separate read-by-member from write-by-staff');
    end if;

    if not ('SELECT' = any(cmds)) then
      problems := problems || (t.name || ': no SELECT policy, so the org cannot read its own rows');
    end if;

    if not ('INSERT' = any(cmds)) and not (t.name = any(write_exempt)) then
      problems := problems || (t.name || ': no INSERT policy, so staff cannot create a row and nothing will say so');
    end if;
  end loop;

  if array_length(problems, 1) > 0 then
    raise exception 'FAIL: % policy problem(s): %', array_length(problems, 1), array_to_string(problems, '; ');
  end if;
  raise notice 'PASS: every org-scoped table separates read-by-member from write-by-staff, with no `for all` policy';
end $$;

-- ── No membership helper is reachable over the REST API ───────────────
-- PostgREST publishes every function in an exposed schema as an RPC
-- endpoint, so a SECURITY DEFINER helper sitting in `public` answers HTTP
-- requests from anon. Supabase's own advisor found this the first time
-- these migrations ran against a real project; local Postgres cannot,
-- because there is no PostgREST in front of it. Migration 0015 moved both
-- helpers into `private`, which is not exposed. This asserts they stayed
-- there, and that no policy quietly kept pointing at the old ones.
do $$
declare
  leftover_functions text[];
  leftover_policies text[];
begin
  select coalesce(array_agg(p.proname), '{}')
    into leftover_functions
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like '%\_org\_ids';

  if array_length(leftover_functions, 1) > 0 then
    raise exception 'FAIL: membership helper(s) still in the exposed public schema: %',
      array_to_string(leftover_functions, ', ');
  end if;

  select coalesce(array_agg(c.relname || '.' || pol.polname), '{}')
    into leftover_policies
    from pg_policy pol
    join pg_class c on c.oid = pol.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and (coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') like '%public.%org_ids()%'
        or coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') like '%public.%org_ids()%');

  if array_length(leftover_policies, 1) > 0 then
    raise exception 'FAIL: policy(ies) still calling a public membership helper: %',
      array_to_string(leftover_policies, ', ');
  end if;

  raise notice 'PASS: both membership helpers live in the unexposed private schema and every policy calls them there';
end $$;

-- ── Migration 0017: profile rows follow auth.users ────────────────────
-- Before this trigger, public.users was a mirror nothing wrote to. The
-- seed above still inserts explicitly (as an upsert now) so the older
-- assertions keep their names; this block proves a row shows up on its
-- own for a brand-new account, name included.
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000004', 'user4@bridge.example', '{"full_name":"User Four"}'::jsonb);
do $$
declare r record;
begin
  select email, full_name into r from public.users where id = '00000000-0000-0000-0000-000000000004';
  if r is null then raise exception 'FAIL: no public.users row was created for a new auth.users row'; end if;
  if r.email <> 'user4@bridge.example' or r.full_name <> 'User Four' then
    raise exception 'FAIL: profile row created with email % and name %', r.email, r.full_name;
  end if;
  raise notice 'PASS: a new auth.users row gets its public.users profile, email and name included';
end $$;

-- ── Migration 0017: the documents bucket is org-scoped like a table ──
-- An object's first folder is the org id. Staff of that org may write
-- it, any member may read it, nobody outside the org sees it.
set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge owner

do $$
begin
  insert into storage.objects (bucket_id, name) values
    ('documents', '00000000-0000-0000-0000-000000000010/req1/transcript.pdf');
  raise notice 'PASS: Bridge staff can upload into Bridge''s folder of the documents bucket';
end $$;

do $$
begin
  begin
    insert into storage.objects (bucket_id, name) values
      ('documents', '00000000-0000-0000-0000-000000000020/req1/transcript.pdf');
    raise exception 'FAIL: Bridge staff uploaded into Elite Squad''s folder';
  exception when insufficient_privilege then
    raise notice 'PASS: upload into another org''s folder is rejected (%.)', sqlerrm;
  end;
end $$;

do $$
begin
  begin
    insert into storage.objects (bucket_id, name) values
      ('documents', 'loose-file-with-no-org-folder.pdf');
    raise exception 'FAIL: an upload outside any org folder was accepted';
  exception when insufficient_privilege then
    raise notice 'PASS: an upload with no org folder is rejected';
  end;
end $$;

select set_test_user('00000000-0000-0000-0000-000000000003'); -- Bridge MEMBER, Elite staff
do $$
declare n int;
begin
  select count(*) into n from storage.objects where bucket_id = 'documents';
  -- Since migration 0031 a member reads no documents: the bucket policy
  -- keys off the same helper as the documents table.
  if n <> 0 then raise exception 'FAIL: Bridge member saw % document object(s), expected 0 (migration 0031)', n; end if;
  raise notice 'PASS: a Bridge member reads none of Bridge''s uploaded documents';
  begin
    insert into storage.objects (bucket_id, name) values
      ('documents', '00000000-0000-0000-0000-000000000010/req2/scan.jpg');
    raise exception 'FAIL: a Bridge MEMBER uploaded into Bridge''s folder';
  exception when insufficient_privilege then
    raise notice 'PASS: a member cannot upload; only owner and staff can';
  end;
  begin
    delete from storage.objects where name like '00000000-0000-0000-0000-000000000010/%';
    if found then raise exception 'FAIL: a Bridge MEMBER deleted a Bridge document'; end if;
    raise notice 'PASS: a member''s delete of a Bridge document affects nothing';
  end;
end $$;

select set_test_user('00000000-0000-0000-0000-000000000002'); -- Elite owner
do $$
declare n int;
begin
  select count(*) into n from storage.objects where bucket_id = 'documents';
  if n <> 0 then raise exception 'FAIL: Elite Squad''s owner saw % of Bridge''s document object(s)', n; end if;
  raise notice 'PASS: another org''s owner sees none of Bridge''s documents';
end $$;

select set_test_user(null);
do $$
declare n int;
begin
  select count(*) into n from storage.objects;
  if n <> 0 then raise exception 'FAIL: anonymous session saw % document object(s)', n; end if;
  raise notice 'PASS: anonymous session sees zero document objects';
end $$;

reset role;

-- ── Migration 0018: sign-in is mirrored, and colleagues can see each other ──
reset role;
update auth.users set last_sign_in_at = now() where id = '00000000-0000-0000-0000-000000000004';
do $$
declare t timestamptz;
begin
  select last_sign_in_at into t from public.users where id = '00000000-0000-0000-0000-000000000004';
  if t is null then raise exception 'FAIL: a sign-in on auth.users did not reach public.users'; end if;
  raise notice 'PASS: last_sign_in_at follows auth.users onto the profile row';
end $$;

set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge owner
do $$
declare n int; other int;
begin
  select count(*) into n from users;
  -- Self, plus user3 who is a Bridge member. Not user2 (Elite only) and
  -- not user4 (no org at all).
  if n <> 2 then raise exception 'FAIL: Bridge owner sees % profile rows, expected 2 (self and the Bridge member)', n; end if;
  select count(*) into other from users where id = '00000000-0000-0000-0000-000000000002';
  if other <> 0 then raise exception 'FAIL: Bridge owner can read Elite Squad''s owner profile'; end if;
  raise notice 'PASS: a member reads the profiles of people in a shared org and nobody else''s';
end $$;

do $$
declare affected int;
begin
  update users set full_name = 'Renamed By Colleague' where id = '00000000-0000-0000-0000-000000000003';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL: a colleague could rewrite another member''s profile'; end if;
  raise notice 'PASS: reading a colleague''s profile does not mean writing it';
end $$;
reset role;

-- ── Migrations 0022 and 0023: the family role reads one athlete and
-- nothing else. user5 is a family member of Bridge, linked to Bridge
-- Athlete A (110) and not to Bridge Athlete B (111). Every count below
-- is against a seed that has rows for both athletes. ──
reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000005', 'user5@bridge.example');
insert into users (id, email, full_name) values
  ('00000000-0000-0000-0000-000000000005', 'user5@bridge.example', 'User Five')
on conflict (id) do update set full_name = excluded.full_name;
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000010', 'family');
insert into athlete_guardians (org_id, athlete_id, user_id, relationship) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000005', 'parent');
-- Athlete B gets a metric, a match and a target of its own so "sees only
-- A's rows" is a real assertion rather than an empty table.
insert into athlete_metrics (org_id, athlete_id, metric, value, measured_on) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', 'sixty', 7.1, '2026-09-01');
insert into athlete_school_fits (org_id, athlete_id, school_id, score, tag, inputs_hash) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-000000000130', 60, 'Fit', 'seed-b');
insert into recruiting_targets (id, org_id, athlete_id, school_id, status) values
  ('00000000-0000-0000-0000-000000000211', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-000000000130', 'In Contact');
insert into target_visits (org_id, target_id, visit_type) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000211', 'unofficial');
-- A document per athlete, so "their own files" is one row, not zero.
insert into documents (org_id, athlete_id, file_name, file_size, media_type, source_role, status) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'athlete-a-transcript.pdf', 1000, 'application/pdf', 'parent', 'applied'),
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', 'athlete-b-transcript.pdf', 1000, 'application/pdf', 'parent', 'applied');

-- The trigger: a guardian row cannot cross orgs or name a non-member.
do $$
begin
  begin
    insert into athlete_guardians (org_id, athlete_id, user_id) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000005');
    raise exception 'FAIL: a guardian row pointed Elite Squad''s org at a Bridge athlete';
  exception when check_violation then
    raise notice 'PASS: a guardian row must name the athlete''s own org';
  end;
  begin
    insert into athlete_guardians (org_id, athlete_id, user_id) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000002');
    raise exception 'FAIL: a guardian row named a person who is not a member of the org';
  exception when check_violation then
    raise notice 'PASS: a guardian must already be a member of the org';
  end;
end $$;

set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000005'); -- Bridge FAMILY, athlete A only
do $$
declare n int; nm text;
begin
  select count(*) into n from athletes;
  if n <> 1 then raise exception 'FAIL: family saw % athletes, expected 1 (their own)', n; end if;
  select name into nm from athletes;
  if nm <> 'Bridge Athlete A' then raise exception 'FAIL: family saw "%", not their own athlete', nm; end if;
  select count(*) into n from athletes where id = '00000000-0000-0000-0000-000000000111';
  if n <> 0 then raise exception 'FAIL: family could read another Bridge athlete by id'; end if;
  raise notice 'PASS: a family member sees exactly their own athlete';

  select count(*) into n from athlete_metrics;
  if n <> 1 then raise exception 'FAIL: family saw % metric rows, expected 1 (athlete A''s)', n; end if;
  select count(*) into n from athlete_metrics where athlete_id = '00000000-0000-0000-0000-000000000111';
  if n <> 0 then raise exception 'FAIL: family could read athlete B''s metrics by filtering on athlete_id'; end if;
  select count(*) into n from athlete_school_fits;
  if n <> 1 then raise exception 'FAIL: family saw % stored matches, expected 1 (athlete A''s)', n; end if;
  select count(*) into n from athlete_courses;
  if n <> 1 then raise exception 'FAIL: family saw % courses, expected 1 (athlete A''s)', n; end if;
  -- Through the 0063 functions: the rows, without the staff-only columns.
  select count(*) into n from family_targets('00000000-0000-0000-0000-000000000010', array['00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000111']::uuid[]);
  if n <> 1 then raise exception 'FAIL: family saw % targets, expected 1 (athlete A''s)', n; end if;
  select count(*) into n from family_target_visits('00000000-0000-0000-0000-000000000010', array['00000000-0000-0000-0000-000000000210', '00000000-0000-0000-0000-000000000211']::uuid[]);
  if n <> 1 then raise exception 'FAIL: family saw % visits, expected 1 (on athlete A''s target)', n; end if;
  raise notice 'PASS: a family member reads their athlete''s metrics, matches, courses, targets and visits and nobody else''s';

  select count(*) into n from target_communications;
  if n <> 0 then raise exception 'FAIL: family saw % staff communications, expected 0', n; end if;
  select count(*) into n from contacts;
  if n <> 0 then raise exception 'FAIL: family saw % contacts, expected 0', n; end if;
  select count(*) into n from family_documents('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110');
  if n <> 1 then raise exception 'FAIL: family saw % documents, expected 1 (their own athlete''s)', n; end if;
  select count(*) into n from family_documents('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111');
  if n <> 0 then raise exception 'FAIL: family could read another athlete''s document'; end if;
  select count(*) into n from org_school_notes;
  if n <> 0 then raise exception 'FAIL: family saw % private school notes, expected 0', n; end if;
  select count(*) into n from donors;
  if n <> 0 then raise exception 'FAIL: family saw % donors, expected 0', n; end if;
  select count(*) into n from boards;
  if n <> 0 then raise exception 'FAIL: family saw % boards, expected 0', n; end if;
  raise notice 'PASS: a family member sees their own athlete''s documents and no communications, contacts, school notes, fundraising or governance';

  select count(*) into n from orgs;
  if n <> 1 then raise exception 'FAIL: family saw % orgs, expected 1 (Bridge)', n; end if;
  -- Their own row and the owner's (user1). Not user3, a member.
  select count(*) into n from org_members;
  if n <> 2 then raise exception 'FAIL: family saw % membership rows, expected 2 (their own and the owner''s)', n; end if;
  select count(*) into n from org_members where user_id = '00000000-0000-0000-0000-000000000003';
  if n <> 0 then raise exception 'FAIL: family could see a non-staff member''s membership row'; end if;
  select count(*) into n from athlete_guardians;
  if n <> 1 then raise exception 'FAIL: family saw % guardian rows, expected 1 (their own)', n; end if;
  -- Self plus Bridge's owner (user1). Not user3, a Bridge member, and
  -- not user4, who is in no org.
  select count(*) into n from users;
  if n <> 2 then raise exception 'FAIL: family saw % profiles, expected 2 (self and the org''s owner)', n; end if;
  select count(*) into n from users where id = '00000000-0000-0000-0000-000000000003';
  if n <> 0 then raise exception 'FAIL: family could read a non-staff member''s profile'; end if;
  select count(*) into n from org_grading_scales;
  if n < 1 then raise exception 'FAIL: family cannot read the org''s grading scales, so the eligibility screen cannot explain itself'; end if;
  raise notice 'PASS: a family member sees their org, their own membership, and the staff to ask';
end $$;

do $$
declare affected int;
begin
  begin
    insert into athlete_metrics (org_id, athlete_id, metric, value, measured_on) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'sixty', 6.5, '2026-09-02');
    raise exception 'FAIL: a family member logged a metric';
  exception when insufficient_privilege then
    raise notice 'PASS: a family member cannot log a metric, even for their own athlete';
  end;
  update athletes set gpa = 4.0 where id = '00000000-0000-0000-0000-000000000110';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL: a family member rewrote their own athlete''s record'; end if;
  begin
    insert into athlete_guardians (org_id, athlete_id, user_id) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-000000000005');
    raise exception 'FAIL: a family member granted themselves another athlete';
  exception when insufficient_privilege then
    raise notice 'PASS: a family member cannot link themselves to another athlete';
  end;
  delete from recruiting_targets where id = '00000000-0000-0000-0000-000000000210';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL: a family member deleted a target'; end if;
  raise notice 'PASS: a family member writes nothing but a message and an assignment submission';
end $$;

select set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge owner
do $$
declare n int;
begin
  select count(*) into n from athlete_guardians;
  if n <> 1 then raise exception 'FAIL: Bridge''s owner saw % guardian rows, expected 1', n; end if;
  select count(*) into n from athletes;
  if n <> 2 then raise exception 'FAIL: Bridge''s owner saw % athletes after the family migration, expected 2', n; end if;
  raise notice 'PASS: staff still read the whole org, guardian rows included';
end $$;

select set_test_user('00000000-0000-0000-0000-000000000002'); -- Elite owner
do $$
declare n int;
begin
  select count(*) into n from athlete_guardians;
  if n <> 0 then raise exception 'FAIL: Elite Squad''s owner saw % of Bridge''s guardian rows', n; end if;
  select count(*) into n from users where id = '00000000-0000-0000-0000-000000000005';
  if n <> 0 then raise exception 'FAIL: Elite Squad''s owner can read a Bridge family member''s profile'; end if;
  raise notice 'PASS: another org sees nothing of a family''s membership';
end $$;
reset role;

-- ── Migration 0025: the Doc AI spend log. Staff write their org's rows,
-- members read them, nobody sees another org's, and a cap is a number
-- on the org. ──
reset role;
insert into docai_usage (org_id, request_id, model, input_tokens, output_tokens, cost_cents) values
  ('00000000-0000-0000-0000-000000000010', 'req_bridge', 'claude-opus-5', 1200, 300, 1.35),
  ('00000000-0000-0000-0000-000000000020', 'req_elite', 'claude-opus-5', 1200, 300, 1.35);

set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge owner
do $$
declare n int; cap int;
begin
  select count(*) into n from docai_usage;
  if n <> 1 then raise exception 'FAIL: user1 saw % docai_usage rows, expected 1 (Bridge''s only)', n; end if;
  select docai_budget_cents into cap from orgs where id = '00000000-0000-0000-0000-000000000010';
  if cap <> 2000 then raise exception 'FAIL: the default Doc AI budget is % cents, expected 2000', cap; end if;
  raise notice 'PASS: an org reads its own Doc AI spend and its own cap';
  begin
    insert into docai_usage (org_id, request_id, model, cost_cents) values
      ('00000000-0000-0000-0000-000000000020', 'req_x', 'claude-opus-5', 0.5);
    raise exception 'FAIL: user1 logged Doc AI spend into Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: spend cannot be logged into another org';
  end;
  insert into docai_usage (org_id, request_id, model, cost_cents) values
    ('00000000-0000-0000-0000-000000000010', 'req_y', 'claude-haiku-4-5', 0.1);
  raise notice 'PASS: staff log their own org''s spend';
end $$;

select set_test_user('00000000-0000-0000-0000-000000000003'); -- Bridge MEMBER
do $$
declare n int;
begin
  -- Elite Squad's one row only: user3 is staff there and a member of
  -- Bridge, and a member reads no spend (migration 0031).
  select count(*) into n from docai_usage;
  if n <> 1 then raise exception 'FAIL: a Bridge member who is Elite staff saw % spend rows, expected 1 (Elite''s)', n; end if;
  select count(*) into n from docai_usage where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a Bridge member saw % of Bridge''s spend rows, expected 0', n; end if;
  begin
    insert into docai_usage (org_id, request_id, model, cost_cents) values
      ('00000000-0000-0000-0000-000000000010', 'req_z', 'claude-opus-5', 0.5);
    raise exception 'FAIL: a member logged Doc AI spend';
  exception when insufficient_privilege then
    raise notice 'PASS: a member reads no spend and cannot write it';
  end;
end $$;

select set_test_user('00000000-0000-0000-0000-000000000005'); -- Bridge FAMILY
do $$
declare n int;
begin
  select count(*) into n from docai_usage;
  if n <> 0 then raise exception 'FAIL: a family member saw % spend rows, expected 0', n; end if;
  raise notice 'PASS: a family member sees no spend';
end $$;
reset role;

-- ── Migration 0039: advisors, the thread and the check-in log ────────
-- The advisor is owner or staff of the athlete's own org, nobody else.
-- Check-ins are staff only: a family login reads none and writes none,
-- because the notes are about a minor and written for staff. The thread
-- is staff and that athlete's family, never a member, and it is the one
-- table a family login may write, only as themselves. Placed before the
-- 0026 block, while user5 is family in Bridge alone (athlete A). ──
reset role;
update athletes set advisor_id = '00000000-0000-0000-0000-000000000001' where id = '00000000-0000-0000-0000-000000000110';
update athletes set advisor_id = '00000000-0000-0000-0000-000000000002' where id = '00000000-0000-0000-0000-000000000120';
insert into athlete_checkins (org_id, athlete_id, advisor_id, kind, occurred_on, notes) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000001', 'call', '2026-09-20', 'Bridge staff call note'),
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000002', 'meeting', '2026-09-20', 'Elite staff meeting note');
insert into athlete_messages (org_id, athlete_id, author_id, body) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000001', 'Bridge message on athlete A'),
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000002', 'Elite message'),
  -- Athlete B's thread, so the family boundary has something to miss.
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-000000000001', 'Bridge message on athlete B');
-- The owner's marker on athlete B's thread: a row the family must not see.
insert into athlete_message_reads (org_id, athlete_id, user_id) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-000000000001');

-- The coherence trigger, as the superuser, so RLS is not what stops it.
do $$
begin
  begin
    insert into athlete_messages (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000001', 'cross-org');
    raise exception 'FAIL: a message filed a Bridge athlete under Elite Squad''s org';
  exception when check_violation then
    raise notice 'PASS: a message must carry its athlete''s own org';
  end;
  begin
    insert into athlete_checkins (org_id, athlete_id, kind) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000110', 'call');
    raise exception 'FAIL: a check-in filed a Bridge athlete under Elite Squad''s org';
  exception when check_violation then
    raise notice 'PASS: a check-in must carry its athlete''s own org';
  end;
  begin
    insert into athlete_message_reads (org_id, athlete_id, user_id) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000002');
    raise exception 'FAIL: a read marker filed a Bridge athlete under Elite Squad''s org';
  exception when check_violation then
    raise notice 'PASS: a read marker must carry its athlete''s own org';
  end;
  begin
    update athlete_messages set org_id = '00000000-0000-0000-0000-000000000020' where body = 'Bridge message on athlete A';
    raise exception 'FAIL: a message was moved to another org by update';
  exception when check_violation then
    raise notice 'PASS: a message cannot be moved to another org';
  end;
end $$;

set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge owner
do $$
declare n int; affected int;
begin
  select count(*) into n from athlete_checkins;
  if n <> 1 then raise exception 'FAIL: Bridge''s owner saw % check-ins, expected 1 (Bridge''s)', n; end if;
  select count(*) into n from athlete_messages;
  if n <> 2 then raise exception 'FAIL: Bridge''s owner saw % messages, expected 2 (athletes A and B)', n; end if;
  select count(*) into n from athlete_checkins where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 0 then raise exception 'FAIL: Bridge''s owner read % of Elite Squad''s check-ins', n; end if;
  select count(*) into n from athlete_messages where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 0 then raise exception 'FAIL: Bridge''s owner read % of Elite Squad''s messages', n; end if;
  select count(*) into n from athlete_message_reads;
  if n <> 1 then raise exception 'FAIL: Bridge''s owner saw % read markers, expected 1', n; end if;
  raise notice 'PASS: staff read their own org''s check-ins, threads and read markers and nothing of another org''s';

  insert into athlete_checkins (org_id, athlete_id, advisor_id, kind, notes) values
    ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000001', 'text', 'owner logged this');
  insert into athlete_messages (org_id, athlete_id, author_id, body) values
    ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000001', 'owner wrote this');
  insert into athlete_message_reads (org_id, athlete_id, user_id) values
    ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000001');
  raise notice 'PASS: staff log a check-in, write to a thread and mark it read';

  begin
    insert into athlete_checkins (org_id, athlete_id, kind) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'call');
    raise exception 'FAIL: Bridge''s owner logged a check-in in Elite Squad''s org';
  exception when insufficient_privilege then
    raise notice 'PASS: a check-in cannot be logged in another org';
  end;
  begin
    insert into athlete_messages (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000001', 'sneaky');
    raise exception 'FAIL: Bridge''s owner wrote into Elite Squad''s thread';
  exception when insufficient_privilege then
    raise notice 'PASS: a message cannot be written into another org''s thread';
  end;
  begin
    insert into athlete_messages (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000003', 'written as someone else');
    raise exception 'FAIL: staff wrote a message signed as somebody else';
  exception when insufficient_privilege then
    raise notice 'PASS: staff write messages only as themselves';
  end;
  begin
    insert into athlete_message_reads (org_id, athlete_id, user_id) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-000000000003');
    raise exception 'FAIL: staff wrote a read marker for somebody else';
  exception when insufficient_privilege then
    raise notice 'PASS: a read marker is only ever the caller''s own';
  end;

  -- The advisor: owner or staff of the athlete's org, nobody else.
  begin
    update athletes set advisor_id = '00000000-0000-0000-0000-000000000003' where id = '00000000-0000-0000-0000-000000000110';
    raise exception 'FAIL: a Bridge member (Board) was made an athlete''s advisor';
  exception when check_violation then
    raise notice 'PASS: a member cannot advise';
  end;
  begin
    update athletes set advisor_id = '00000000-0000-0000-0000-000000000005' where id = '00000000-0000-0000-0000-000000000110';
    raise exception 'FAIL: a family login was made an athlete''s advisor';
  exception when check_violation then
    raise notice 'PASS: a family login cannot advise';
  end;
  begin
    update athletes set advisor_id = '00000000-0000-0000-0000-000000000002' where id = '00000000-0000-0000-0000-000000000110';
    raise exception 'FAIL: Elite Squad''s owner was made a Bridge athlete''s advisor';
  exception when check_violation then
    raise notice 'PASS: staff of another org cannot advise';
  end;
  begin
    insert into athletes (org_id, recruit_type, name, sport, advisor_id)
      values ('00000000-0000-0000-0000-000000000010', 'hs', 'Advised By A Member', 'baseball', '00000000-0000-0000-0000-000000000003');
    raise exception 'FAIL: an athlete was created with a member as advisor';
  exception when check_violation then
    raise notice 'PASS: the advisor rule holds on insert too';
  end;
  update athletes set advisor_id = '00000000-0000-0000-0000-000000000001' where id = '00000000-0000-0000-0000-000000000110';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'FAIL: the owner could not be set as advisor (% rows)', affected; end if;
  update athletes set advisor_id = null where id = '00000000-0000-0000-0000-000000000111';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'FAIL: an advisor could not be cleared (% rows)', affected; end if;
  raise notice 'PASS: owner or staff of the athlete''s org can be picked as advisor, and the pick can be cleared';
end $$;

select set_test_user('00000000-0000-0000-0000-000000000003'); -- Bridge MEMBER, Elite STAFF
do $$
declare n int; affected int;
begin
  select count(*) into n from athlete_checkins where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a Bridge member read % Bridge check-ins, expected 0', n; end if;
  select count(*) into n from athlete_messages where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a Bridge member read % Bridge messages, expected 0', n; end if;
  select count(*) into n from athlete_message_reads where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a Bridge member read % Bridge read markers, expected 0', n; end if;
  select count(*) into n from athlete_checkins where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 1 then raise exception 'FAIL: as Elite staff, user3 read % Elite check-ins, expected 1', n; end if;
  select count(*) into n from athlete_messages where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 1 then raise exception 'FAIL: as Elite staff, user3 read % Elite messages, expected 1', n; end if;
  raise notice 'PASS: a member never reads the thread, the log or the markers; the same person reads them where they are staff';

  update athlete_messages set body = 'member edit' where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL: a member edited % Bridge messages', affected; end if;
  delete from athlete_checkins where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL: a member deleted % Bridge check-ins', affected; end if;
  raise notice 'PASS: a member edits and removes nothing in the thread or the log';

  -- Staff of Elite may advise an Elite athlete: the rule is per org.
  update athletes set advisor_id = '00000000-0000-0000-0000-000000000003' where id = '00000000-0000-0000-0000-000000000120';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'FAIL: Elite staff could not be picked as an Elite athlete''s advisor (% rows)', affected; end if;
  update athletes set advisor_id = '00000000-0000-0000-0000-000000000002' where id = '00000000-0000-0000-0000-000000000120';
  raise notice 'PASS: the advisor rule is per org: the same person advises where they are staff';
end $$;

select set_test_user('00000000-0000-0000-0000-000000000005'); -- Bridge FAMILY, athlete A only
do $$
declare n int; affected int;
begin
  select count(*) into n from athlete_checkins;
  if n <> 0 then raise exception 'FAIL: a family login read % check-ins, expected 0 (staff only)', n; end if;
  select count(*) into n from athlete_checkins where athlete_id = '00000000-0000-0000-0000-000000000110';
  if n <> 0 then raise exception 'FAIL: a family login read their own athlete''s check-in notes by filtering on athlete_id'; end if;
  raise notice 'PASS: a family login reads no check-ins, not even their own athlete''s';

  select count(*) into n from athlete_messages where athlete_id = '00000000-0000-0000-0000-000000000110';
  if n <> 2 then raise exception 'FAIL: a family login read % messages on their athlete''s thread, expected 2', n; end if;
  select count(*) into n from athlete_messages where athlete_id <> '00000000-0000-0000-0000-000000000110';
  if n <> 0 then raise exception 'FAIL: a family login read % messages on other athletes'' threads', n; end if;
  select count(*) into n from athlete_messages where athlete_id = '00000000-0000-0000-0000-000000000111';
  if n <> 0 then raise exception 'FAIL: a family login read athlete B''s thread by id'; end if;
  select count(*) into n from athlete_message_reads;
  if n <> 0 then raise exception 'FAIL: a family login read % of staff''s read markers, expected 0', n; end if;
  raise notice 'PASS: a family login reads their own athlete''s thread and nothing else';

  -- Sent with a created_at of its own, which the server replaces: dated
  -- 2099 it would read as new to staff forever and sit last in the
  -- thread; backdated it would rewrite the record.
  insert into athlete_messages (org_id, athlete_id, author_id, body, created_at) values
    ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000005', 'family wrote this', '2099-01-01');
  raise notice 'PASS: a family login writes to their own athlete''s thread';
  select count(*) into n from athlete_messages where body = 'family wrote this' and created_at > now() + interval '1 minute';
  if n <> 0 then raise exception 'FAIL: a family login dated a message in the future'; end if;
  raise notice 'PASS: a message is stamped with the server''s time, whatever the caller sends';

  begin
    insert into athlete_messages (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000001', 'pretending to be staff');
    raise exception 'FAIL: a family login wrote a message signed as the owner';
  exception when insufficient_privilege then
    raise notice 'PASS: a family login writes messages only as themselves';
  end;
  begin
    insert into athlete_messages (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-000000000005', 'wrong athlete');
    raise exception 'FAIL: a family login wrote into another athlete''s thread';
  exception when insufficient_privilege then
    raise notice 'PASS: a family login cannot write into another athlete''s thread';
  end;
  begin
    insert into athlete_messages (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000005', 'filed under the wrong org');
    raise exception 'FAIL: a family login filed their athlete''s message under Elite Squad''s org';
  exception when check_violation or insufficient_privilege then
    raise notice 'PASS: a family login cannot file a message under another org';
  end;
  select count(*) into n from athlete_messages where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 0 then raise exception 'FAIL: a family login''s message landed in Elite Squad''s org'; end if;
  begin
    insert into athlete_checkins (org_id, athlete_id, kind, notes) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'call', 'family logged this');
    raise exception 'FAIL: a family login logged a check-in';
  exception when insufficient_privilege then
    raise notice 'PASS: a family login cannot log a check-in';
  end;

  insert into athlete_message_reads (org_id, athlete_id, user_id) values
    ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000005');
  update athlete_message_reads set read_at = now()
    where athlete_id = '00000000-0000-0000-0000-000000000110' and user_id = '00000000-0000-0000-0000-000000000005';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'FAIL: a family login could not move their own read marker (% rows)', affected; end if;
  select count(*) into n from athlete_message_reads;
  if n <> 1 then raise exception 'FAIL: a family login read % read markers, expected 1 (their own)', n; end if;
  raise notice 'PASS: a family login marks their own thread read';
  begin
    insert into athlete_message_reads (org_id, athlete_id, user_id) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000002');
    raise exception 'FAIL: a family login wrote a read marker for somebody else';
  exception when insufficient_privilege then
    raise notice 'PASS: a family login cannot write a read marker for somebody else';
  end;
  begin
    insert into athlete_message_reads (org_id, athlete_id, user_id) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-000000000005');
    raise exception 'FAIL: a family login marked another athlete''s thread read';
  exception when insufficient_privilege then
    raise notice 'PASS: a family login cannot mark another athlete''s thread';
  end;
  update athlete_message_reads set read_at = now() where user_id = '00000000-0000-0000-0000-000000000001';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL: a family login moved the owner''s read marker'; end if;

  update athlete_messages set body = 'family edit' where author_id = '00000000-0000-0000-0000-000000000005';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL: a family login edited % messages', affected; end if;
  update athlete_messages set body = 'family edit' where author_id = '00000000-0000-0000-0000-000000000001';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL: a family login edited % of staff''s messages', affected; end if;
  delete from athlete_messages where author_id = '00000000-0000-0000-0000-000000000005';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL: a family login deleted % messages', affected; end if;
  delete from athlete_messages where athlete_id = '00000000-0000-0000-0000-000000000110';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL: a family login deleted % messages from their thread', affected; end if;
  update athletes set advisor_id = null where id = '00000000-0000-0000-0000-000000000110';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL: a family login changed their athlete''s advisor'; end if;
  raise notice 'PASS: a family login writes one thing, their own message and their own read marker, and edits or removes nothing';
end $$;

select set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge owner
do $$
declare n int;
begin
  select count(*) into n from athlete_messages where author_id = '00000000-0000-0000-0000-000000000005';
  if n <> 1 then raise exception 'FAIL: staff cannot read the family''s message (saw %)', n; end if;
  select count(*) into n from athlete_message_reads where user_id = '00000000-0000-0000-0000-000000000005';
  if n <> 1 then raise exception 'FAIL: staff cannot see the family''s read marker (saw %)', n; end if;
  raise notice 'PASS: staff read the family''s reply and whether the family has seen the thread';

  -- Staff may edit a message, never who wrote it or when: insert as
  -- yourself, then re-sign the row as the parent, is refused.
  begin
    update athlete_messages set author_id = '00000000-0000-0000-0000-000000000005' where body = 'owner wrote this';
    raise exception 'FAIL: staff re-signed their own message as the family';
  exception when check_violation then
    raise notice 'PASS: staff cannot change who wrote a message';
  end;
  begin
    update athlete_messages set created_at = '2020-01-01' where author_id = '00000000-0000-0000-0000-000000000005';
    raise exception 'FAIL: staff backdated the family''s message';
  exception when check_violation then
    raise notice 'PASS: staff cannot change when a message was written';
  end;
  begin
    update athlete_messages set body = 'rewritten' where author_id = '00000000-0000-0000-0000-000000000005';
    raise exception 'FAIL: staff rewrote what the family said';
  exception when check_violation then
    raise notice 'PASS: nobody rewrites a message once it is sent';
  end;
  begin
    update athlete_messages set athlete_id = '00000000-0000-0000-0000-000000000111' where author_id = '00000000-0000-0000-0000-000000000005';
    raise exception 'FAIL: staff moved the family''s message into another athlete''s thread';
  exception when check_violation then
    raise notice 'PASS: a message stays in the thread it was written in';
  end;
  begin
    insert into athlete_checkins (org_id, athlete_id, advisor_id, kind) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000005', 'call');
    raise exception 'FAIL: staff logged a check-in in someone else''s name';
  exception when insufficient_privilege then
    raise notice 'PASS: a check-in is signed by whoever logs it';
  end;
end $$;

-- The one change the honesty trigger lets through: author_id going null
-- when the author's account is deleted (on delete set null). Without the
-- exception, deleting anyone who ever wrote a message would fail.
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000039', 'leaver@bridge.example');
insert into users (id, email) values ('00000000-0000-0000-0000-000000000039', 'leaver@bridge.example') on conflict (id) do nothing;
insert into athlete_messages (org_id, athlete_id, author_id, body) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000039', 'written by someone who leaves');
delete from auth.users where id = '00000000-0000-0000-0000-000000000039';
do $$
declare n int;
begin
  select count(*) into n from athlete_messages where body = 'written by someone who leaves' and author_id is null;
  if n <> 1 then raise exception 'FAIL: deleting an author did not keep their message with no author (% rows)', n; end if;
  delete from athlete_messages where body = 'written by someone who leaves';
  raise notice 'PASS: a deleted author''s message stays, unsigned';
end $$;
set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge owner

select set_test_user('00000000-0000-0000-0000-000000000002'); -- Elite owner
do $$
declare n int;
begin
  select count(*) into n from athlete_messages;
  if n <> 1 then raise exception 'FAIL: Elite Squad''s owner saw % messages, expected 1 (Elite''s own)', n; end if;
  select count(*) into n from athlete_checkins;
  if n <> 1 then raise exception 'FAIL: Elite Squad''s owner saw % check-ins, expected 1 (Elite''s own)', n; end if;
  select count(*) into n from athlete_message_reads;
  if n <> 0 then raise exception 'FAIL: Elite Squad''s owner saw % of Bridge''s read markers', n; end if;
  raise notice 'PASS: another org sees nothing of Bridge''s thread, log or markers';
end $$;

select set_test_user(null);
do $$
declare n int;
begin
  select (select count(*) from athlete_checkins) + (select count(*) from athlete_messages) + (select count(*) from athlete_message_reads) into n;
  if n <> 0 then raise exception 'FAIL: an anonymous session saw % thread, log or marker rows, expected 0', n; end if;
  raise notice 'PASS: anonymous session sees no check-ins, messages or read markers';
end $$;
reset role;

-- ── Migration 0026: a family link is only as alive as the membership,
-- and staff rows open per org, never across orgs. ──
reset role;
-- user5 becomes family in Elite Squad too, linked to its athlete. user3
-- is staff in Elite and a plain member in Bridge: their Elite row is
-- readable to user5, their Bridge row is not.
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000020', 'family');
insert into athlete_guardians (org_id, athlete_id, user_id) values
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000005');

set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000005');
do $$
declare n int;
begin
  select count(*) into n from athletes;
  if n <> 2 then raise exception 'FAIL: a family member of two orgs saw % athletes, expected 2 (one in each)', n; end if;
  select count(*) into n from org_members where user_id = '00000000-0000-0000-0000-000000000003' and org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 1 then raise exception 'FAIL: family cannot see Elite Squad''s staff row for user3'; end if;
  select count(*) into n from org_members where user_id = '00000000-0000-0000-0000-000000000003' and org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: family read user3''s Bridge MEMBER row through their Elite staff role'; end if;
  raise notice 'PASS: staff rows open to a family per org, never across orgs';
end $$;

-- Migration 0039, the two-org family. user5 may now write to a thread in
-- each org, and the insert policy admits a message by athlete_id, so
-- only the coherence trigger stops Athlete A's message being filed
-- under Elite Squad's org_id, where Elite's staff would read it.
do $$
declare n int;
begin
  begin
    insert into athlete_messages (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000005', 'Bridge athlete under Elite');
    raise exception 'FAIL: a family login in two orgs filed a Bridge athlete''s message under Elite Squad';
  exception when check_violation or insufficient_privilege then
    raise notice 'PASS: a family login in two orgs cannot file a Bridge athlete''s message under Elite Squad';
  end;
  begin
    insert into athlete_messages (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000005', 'Elite athlete under Bridge');
    raise exception 'FAIL: a family login in two orgs filed an Elite athlete''s message under Bridge';
  exception when check_violation or insufficient_privilege then
    raise notice 'PASS: a family login in two orgs cannot file an Elite athlete''s message under Bridge';
  end;
  insert into athlete_messages (org_id, athlete_id, author_id, body) values
    ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000005', 'family wrote to Elite');
  select count(*) into n from athlete_checkins;
  if n <> 0 then raise exception 'FAIL: a family login in two orgs read % check-ins, expected 0', n; end if;
  raise notice 'PASS: a family login in two orgs writes to each of their athletes'' threads in that athlete''s own org, and reads no check-ins in either';
end $$;

select set_test_user('00000000-0000-0000-0000-000000000002'); -- Elite owner
do $$
declare n int;
begin
  select count(*) into n from athlete_messages where athlete_id <> '00000000-0000-0000-0000-000000000120';
  if n <> 0 then raise exception 'FAIL: Elite Squad''s owner read % messages about a Bridge athlete', n; end if;
  select count(*) into n from athlete_messages where author_id = '00000000-0000-0000-0000-000000000005';
  if n <> 1 then raise exception 'FAIL: Elite Squad''s owner saw % of the family''s Elite messages, expected 1', n; end if;
  raise notice 'PASS: Elite Squad''s staff read the shared family''s Elite thread and nothing of Bridge''s';
end $$;

-- The Bridge membership goes, the guardian row is left behind on
-- purpose: the database must stop honouring it by itself.
reset role;
delete from org_members where user_id = '00000000-0000-0000-0000-000000000005' and org_id = '00000000-0000-0000-0000-000000000010';
set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000005');
do $$
declare n int;
begin
  select count(*) into n from athletes where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a removed family member still read % Bridge athlete(s) through a stale guardian row', n; end if;
  select count(*) into n from athlete_metrics where athlete_id = '00000000-0000-0000-0000-000000000110';
  if n <> 0 then raise exception 'FAIL: a removed family member still read the athlete''s metrics'; end if;
  select count(*) into n from family_documents('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110');
  if n <> 0 then raise exception 'FAIL: a removed family member still read the athlete''s documents'; end if;
  select count(*) into n from athlete_messages where athlete_id = '00000000-0000-0000-0000-000000000110';
  if n <> 0 then raise exception 'FAIL: a removed family member still read the athlete''s thread (migration 0039)'; end if;
  begin
    insert into athlete_messages (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000005', 'after removal');
    raise exception 'FAIL: a removed family member still wrote to the athlete''s thread (migration 0039)';
  exception when insufficient_privilege then
    null;
  end;
  select count(*) into n from athletes where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 1 then raise exception 'FAIL: the other org''s link stopped working too'; end if;
  raise notice 'PASS: a family link dies with the membership, org by org';
end $$;
reset role;

-- ── Transfer windows: one row per sport, division, season and label ──
-- Migration 0032. The entry form checks for a duplicate before it
-- writes, which is a race; this is the rule that actually holds.
do $$
declare failed boolean := false;
begin
  insert into transfer_windows (sport, division, season_year, window_label, opens_on, closes_on, source_url)
  values ('baseball', 'D1', '2099-00', 'rls probe', '2099-12-01', '2099-12-15', 'https://example.test/probe');
  begin
    insert into transfer_windows (sport, division, season_year, window_label, opens_on, closes_on, source_url)
    values ('BASEBALL', 'D1', '2099-00', 'rls probe', '2099-12-02', '2099-12-16', 'https://example.test/probe-2');
  exception when unique_violation then failed := true;
  end;
  if not failed then raise exception 'FAIL: the same transfer window was accepted twice'; end if;
  -- A different label for the same season is a different window.
  insert into transfer_windows (sport, division, season_year, window_label, opens_on, closes_on, source_url)
  values ('baseball', 'D1', '2099-00', 'rls probe, second', '2099-12-20', '2099-12-28', 'https://example.test/probe-3');
  delete from transfer_windows where season_year = '2099-00';
  raise notice 'PASS: one transfer window per sport, division, season and label';
end $$;

-- ── The member summary functions are for signed-in callers only ──────
-- Migration 0033. PostgREST exposes everything in the public schema, so
-- a function granted to everyone is callable without signing in. The
-- answer was always empty (auth.uid() is null for anon), but the call
-- should not be reachable at all.
do $$
declare anon_can boolean;
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  for anon_can in
    select has_function_privilege('anon', f, 'execute')
    from unnest(array['public.member_program(uuid)', 'public.member_program_schools(uuid, uuid)', 'public.member_giving(uuid)']) as f
  loop
    if anon_can then raise exception 'FAIL: an unauthenticated caller can execute a member summary function'; end if;
  end loop;
  for anon_can in
    select not has_function_privilege('authenticated', f, 'execute')
    from unnest(array['public.member_program(uuid)', 'public.member_program_schools(uuid, uuid)', 'public.member_giving(uuid)']) as f
  loop
    if anon_can then raise exception 'FAIL: a signed-in caller cannot execute a member summary function'; end if;
  end loop;
  raise notice 'PASS: the member summary functions are granted to signed-in callers and to nobody else';
end $$;

-- ── The member program names Enrolled athletes and their school ─────
-- Migration 0034. Same rule as placementOf() in src/lib/placement.ts:
-- an Enrolled athlete reads Enrolled, not Committed forever; the school
-- is the Committed target, else a transfer record's Current School.
reset role;
update athletes set status = 'Enrolled', recruit_type = 'transfer_4to4', detail = '{"kind":"transfer","currentSchool":" City College "}'::jsonb
  where id = '00000000-0000-0000-0000-000000000111';
set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000003');
do $$
declare st text; sc text;
begin
  select stage, committed_school into st, sc from member_program('00000000-0000-0000-0000-000000000010') where athlete_id = '00000000-0000-0000-0000-000000000111';
  if st <> 'Enrolled' then raise exception 'FAIL: an Enrolled athlete reads as % in member_program', st; end if;
  if sc is distinct from 'City College' then raise exception 'FAIL: an athlete enrolled at their Current School reads school %', sc; end if;
  select stage into st from member_program('00000000-0000-0000-0000-000000000010') where athlete_id = '00000000-0000-0000-0000-000000000110';
  if st <> 'Targeting' then raise exception 'FAIL: an athlete still recruiting now reads as %', st; end if;
  raise notice 'PASS: member_program names an Enrolled athlete and their Current School';
end $$;
reset role;
update athletes set status = 'Committed' where id = '00000000-0000-0000-0000-000000000111';
set role app_user;
do $$
declare st text; sc text;
begin
  select stage, committed_school into st, sc from member_program('00000000-0000-0000-0000-000000000010') where athlete_id = '00000000-0000-0000-0000-000000000111';
  if st <> 'Committed' then raise exception 'FAIL: an athlete set to Committed by hand reads as %', st; end if;
  if sc is not null then raise exception 'FAIL: a Committed athlete with no Committed target borrowed the Current School %', sc; end if;
  raise notice 'PASS: Current School only names the school once they are Enrolled';
end $$;
reset role;

-- ── A commitment whose enrollment day has come (migration 0084) ──────
-- Same rule as currentStatus() in src/lib/placement.ts. A high school
-- recruit only; a transfer's date is their first college's.
reset role;
update athletes set recruit_type = 'hs', detail = '{"kind":"hs","gradYear":2026}'::jsonb, first_full_time_enrollment = (now() at time zone 'America/New_York')::date
  where id = '00000000-0000-0000-0000-000000000111';
set role app_user;
do $$
declare st text;
begin
  select stage into st from member_program('00000000-0000-0000-0000-000000000010') where athlete_id = '00000000-0000-0000-0000-000000000111';
  if st <> 'Enrolled' then raise exception 'FAIL: a high school recruit enrolled as of today reads as %', st; end if;
end $$;
reset role;
update athletes set first_full_time_enrollment = (now() at time zone 'America/New_York')::date + 1 where id = '00000000-0000-0000-0000-000000000111';
set role app_user;
do $$
declare st text;
begin
  select stage into st from member_program('00000000-0000-0000-0000-000000000010') where athlete_id = '00000000-0000-0000-0000-000000000111';
  if st <> 'Committed' then raise exception 'FAIL: a recruit who enrolls tomorrow already reads as %', st; end if;
end $$;
reset role;
update athletes set recruit_type = 'transfer_4to4', first_full_time_enrollment = '2024-08-20' where id = '00000000-0000-0000-0000-000000000111';
set role app_user;
do $$
declare st text;
begin
  select stage into st from member_program('00000000-0000-0000-0000-000000000010') where athlete_id = '00000000-0000-0000-0000-000000000111';
  if st <> 'Committed' then raise exception 'FAIL: a committed transfer reads as % from their first college''s date', st; end if;
  raise notice 'PASS: member_program reads a high school recruit as Enrolled from their enrollment day, and never a transfer';
end $$;
reset role;
update athletes set first_full_time_enrollment = null, detail = '{"kind":"transfer","currentSchool":" City College "}'::jsonb where id = '00000000-0000-0000-0000-000000000111';

-- ── Graduated and Drafted (migration 0035) ───────────────────────────
reset role;
update athletes set status = 'Graduated', graduated_on = '2026-05-15' where id = '00000000-0000-0000-0000-000000000111';
set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000003');
do $$
declare st text; sc text;
begin
  select stage, committed_school into st, sc from member_program('00000000-0000-0000-0000-000000000010') where athlete_id = '00000000-0000-0000-0000-000000000111';
  if st <> 'Graduated' or sc is distinct from 'City College' then raise exception 'FAIL: a Graduated athlete reads as % at %', st, sc; end if;
  raise notice 'PASS: member_program names a Graduated athlete and their school';
end $$;
reset role;
update athletes set status = 'Drafted', draft_team = 'Fixture Pros', draft_round = 5, draft_year = 2026 where id = '00000000-0000-0000-0000-000000000111';
set role app_user;
do $$
declare st text; sc text; rd int; yr int;
begin
  select stage, committed_school, draft_round, draft_year into st, sc, rd, yr from member_program('00000000-0000-0000-0000-000000000010') where athlete_id = '00000000-0000-0000-0000-000000000111';
  if st <> 'Drafted' or sc is distinct from 'Fixture Pros' or rd is distinct from 5 or yr is distinct from 2026 then
    raise exception 'FAIL: a Drafted athlete reads as % / % / % / %', st, sc, rd, yr;
  end if;
  raise notice 'PASS: member_program names the team, round and year of a Drafted athlete';
end $$;
reset role;
do $$
begin
  if has_function_privilege('anon', 'public.member_program(uuid)', 'execute') then raise exception 'FAIL: 0035 reopened member_program to anon'; end if;
  if not has_function_privilege('authenticated', 'public.member_program(uuid)', 'execute') then raise exception 'FAIL: 0035 dropped the signed-in grant on member_program'; end if;
  begin
    update athletes set draft_round = 0 where id = '00000000-0000-0000-0000-000000000111';
    raise exception 'FAIL: a draft round of 0 was accepted';
  exception when check_violation then null;
  end;
  raise notice 'PASS: the recreated member_program keeps its grants, and the round is checked';
end $$;

-- ── The college coach directory (migration 0036) ────────────────────
-- Owners and staff in any org read it; a member, a family login, a
-- signed-in user with no org and a signed-out caller read nothing; and
-- nobody writes it except the service role. This table carries no
-- org_id, so the org_id coverage checks above never look at it.
reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000006', 'user6@bridge.example'),
  ('00000000-0000-0000-0000-000000000007', 'user7@nowhere.example');
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000010', 'member');
insert into college_coaches (school_id, school_name, name, email, phone) values
  ('00000000-0000-0000-0000-000000000130', 'Shared Reference School', 'Probe Coach', 'coach@probe.example', '555-0100');
do $$
begin
  begin
    insert into college_coaches (school_id, school_name, name) values ('00000000-0000-0000-0000-000000000130', 'Shared Reference School', 'probe coach');
    raise exception 'FAIL: the same coach was loaded twice for one school';
  exception when unique_violation then null;
  end;
  raise notice 'PASS: one row per coach per school';
end $$;
set role app_user;
do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  select count(*) into n from college_coaches;
  if n <> 1 then raise exception 'FAIL: an owner saw % coaches, expected 1', n; end if;
  perform set_test_user('00000000-0000-0000-0000-000000000006');
  select count(*) into n from college_coaches;
  if n <> 0 then raise exception 'FAIL: a board member saw % coach rows', n; end if;
  perform set_test_user('00000000-0000-0000-0000-000000000005');
  select count(*) into n from college_coaches;
  if n <> 0 then raise exception 'FAIL: a family login saw % coach rows', n; end if;
  perform set_test_user('00000000-0000-0000-0000-000000000007');
  select count(*) into n from college_coaches;
  if n <> 0 then raise exception 'FAIL: a user with no org saw % coach rows', n; end if;
  perform set_test_user(null);
  select count(*) into n from college_coaches;
  if n <> 0 then raise exception 'FAIL: a signed-out caller saw % coach rows', n; end if;
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  begin
    insert into college_coaches (school_id, school_name, name) values ('00000000-0000-0000-0000-000000000130', 'Shared Reference School', 'Owner Write');
    raise exception 'FAIL: an owner wrote to the coach directory';
  exception when insufficient_privilege then null;
  end;
  update college_coaches set email = 'changed@probe.example';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an owner changed % coach rows', n; end if;
  raise notice 'PASS: the coach directory is for owners and staff, read-only';
end $$;
reset role;
do $$
begin
  if has_table_privilege('anon', 'public.college_coaches', 'select') then raise exception 'FAIL: anon holds select on college_coaches'; end if;
  raise notice 'PASS: anon holds no grant on the coach directory';
end $$;

-- ── The school directory for every role (Stage 2, 2026-09-26) ────────
-- A member and a family login browse the same school directory staff
-- do, so they read the shared reference table directly (schools_read,
-- migration 0016) and change none of it. user6 is a member and nothing
-- else; user3 is a Bridge member (and Elite staff); user5 is a family
-- login and nothing else. The table carries no org_id, so the org_id
-- coverage checks above never look at it.
set role app_user;
do $$
declare n int; who text;
begin
  foreach who in array array['00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000005'] loop
    perform set_test_user(who::uuid);
    select count(*) into n from schools;
    if n <> 1 then raise exception 'FAIL: user % saw % schools, expected 1 (shared reference data)', who, n; end if;
    begin
      update schools set name = 'Renamed From the Directory';
      get diagnostics n = row_count;
      if n <> 0 then raise exception 'FAIL: user % changed % schools from the directory', who, n; end if;
    exception when insufficient_privilege then null;
    end;
  end loop;
  raise notice 'PASS: a member and a family login read the school directory and cannot change it';
end $$;
reset role;
do $$
declare nm text;
begin
  select name into nm from schools where id = '00000000-0000-0000-0000-000000000130';
  if nm is distinct from 'Shared Reference School' then raise exception 'FAIL: the shared school was renamed to % under a directory write', nm; end if;
  raise notice 'PASS: the shared school is unchanged after the directory writes';
end $$;

-- ── Transferring and closed_from (migration 0038) ───────────────────
-- closed_from only ever holds a status the close-out can replace;
-- Committed is never one. A Transferring athlete's leftover Committed
-- target is history: member_program reads them by their open targets,
-- and names no school. A family reads closed_from on their own athlete's
-- targets (row policies, no column policy) and writes nothing.
reset role;
do $$
begin
  begin
    insert into recruiting_targets (org_id, athlete_id, school_id, status, closed_from) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-000000000130', 'Not Interested', 'Committed');
    raise exception 'FAIL: closed_from accepted Committed';
  exception when check_violation then
    raise notice 'PASS: closed_from holds only a status a close-out can replace';
  end;
end $$;
update recruiting_targets set status = 'Committed' where id = '00000000-0000-0000-0000-000000000211';
update athletes set status = 'Transferring', draft_team = null, draft_round = null, draft_year = null where id = '00000000-0000-0000-0000-000000000111';
set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000003');
do $$
declare st text; sc text;
begin
  select stage, committed_school into st, sc from member_program('00000000-0000-0000-0000-000000000010') where athlete_id = '00000000-0000-0000-0000-000000000111';
  if st = 'Committed' then raise exception 'FAIL: a Transferring athlete with a leftover Committed target still reads as Committed'; end if;
  if st <> 'Targeting' then raise exception 'FAIL: a Transferring athlete with one open target reads as %', st; end if;
  if sc is not null then raise exception 'FAIL: a Transferring athlete is still named with the school they left, %', sc; end if;
  raise notice 'PASS: member_program reads a Transferring athlete by their open targets, not the commitment they left';
end $$;
reset role;
update recruiting_targets set status = 'In Contact' where id = '00000000-0000-0000-0000-000000000211';
update recruiting_targets set closed_from = 'Offer' where id = '00000000-0000-0000-0000-000000000220';
set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000005'); -- FAMILY, by now linked to athlete 120 in the second org (0026 block above)
do $$
declare n int; cf text;
begin
  select count(*) into n from family_targets('00000000-0000-0000-0000-000000000020', array['00000000-0000-0000-0000-000000000120']::uuid[]) where closed_from is not null;
  if n <> 1 then raise exception 'FAIL: family saw % targets with closed_from, expected 1 (their own athlete''s)', n; end if;
  select f.closed_from into cf from family_targets('00000000-0000-0000-0000-000000000020', array['00000000-0000-0000-0000-000000000120']::uuid[]) f where f.id = '00000000-0000-0000-0000-000000000220';
  if cf is distinct from 'Offer' then raise exception 'FAIL: family read closed_from as %', cf; end if;
  update recruiting_targets set closed_from = 'Visit' where id = '00000000-0000-0000-0000-000000000220';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a family member changed closed_from'; end if;
  raise notice 'PASS: a family member reads closed_from on their own athlete''s targets and cannot change it';
end $$;
reset role;
do $$
declare cf text;
begin
  select closed_from into cf from recruiting_targets where id = '00000000-0000-0000-0000-000000000220';
  if cf is distinct from 'Offer' then raise exception 'FAIL: closed_from changed under a family write to %', cf; end if;
  if has_function_privilege('anon', 'public.member_program(uuid)', 'execute') then raise exception 'FAIL: 0038 reopened member_program to anon'; end if;
  if not has_function_privilege('authenticated', 'public.member_program(uuid)', 'execute') then raise exception 'FAIL: 0038 dropped the signed-in grant on member_program'; end if;
  raise notice 'PASS: the replaced member_program keeps its grants';
end $$;

-- ── The high school directory (migration 0040) ──────────────────────
-- Shared, public, read by any signed-in user, written by nobody but the
-- service role (the NCES loader). It carries no org_id, so the coverage
-- checks above never look at it. Seeded here as the superuser, the way
-- the loader writes through the service role.
reset role;
insert into high_schools (name, city, state, nces_id, ceeb_code, source) values
  ('Probe High School', 'Hartford', 'CT', '090000000001', '070001', 'nces_ccd_probe'),
  ('  Second Probe HS ', 'Newark', 'NJ', 'P0000001', null, 'nces_pss_probe');
set role app_user;
do $$
declare n int; who text;
begin
  -- Bridge owner, Bridge member / Elite staff, a family login, a member.
  foreach who in array array['00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000006'] loop
    perform set_test_user(who::uuid);
    select count(*) into n from high_schools;
    if n <> 2 then raise exception 'FAIL: user % read % high schools, expected 2', who, n; end if;
    begin
      insert into high_schools (name, city, state) values ('Typed By A User', 'Anywhere', 'CT');
      raise exception 'FAIL: user % added a high school to the shared directory', who;
    exception when insufficient_privilege then null;
    end;
    update high_schools set name = 'Renamed By A User';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL: user % renamed % high schools', who, n; end if;
    delete from high_schools;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL: user % deleted % high schools', who, n; end if;
  end loop;
  raise notice 'PASS: every signed-in role reads the high school directory and none of them writes it';
end $$;
reset role;
do $$
declare n int; k text;
begin
  select count(*) into n from high_schools where name in ('Probe High School', '  Second Probe HS ');
  if n <> 2 then raise exception 'FAIL: the high school directory changed under user writes (% of 2 rows left as seeded)', n; end if;
  select name_key into k from high_schools where nces_id = 'P0000001';
  if k is distinct from 'second probe hs' then raise exception 'FAIL: name_key is %, expected lower(btrim(name))', k; end if;
  if exists (select 1 from high_schools where name_key <> lower(btrim(name))) then raise exception 'FAIL: a name_key differs from lower(btrim(name))'; end if;
  begin
    insert into high_schools (name, city, state) values (' PROBE high school', 'Hartford', 'CT');
    raise exception 'FAIL: the same high school in the same town was accepted twice in a different case';
  exception when unique_violation then null;
  end;
  begin
    insert into high_schools (name, city, state, nces_id) values ('Another Probe', 'Hartford', 'CT', '090000000001');
    raise exception 'FAIL: a duplicate NCES id was accepted';
  exception when unique_violation then null;
  end;
  insert into high_schools (name) values ('No Town Probe');
  begin
    insert into high_schools (name) values ('no town probe');
    raise exception 'FAIL: the same school with no town and no state was accepted twice';
  exception when unique_violation then null;
  end;
  delete from high_schools where name_key = 'no town probe';
  begin
    insert into high_schools (name, state) values ('Bad State Probe', 'Connecticut');
    raise exception 'FAIL: a state that is not two capital letters was accepted';
  exception when check_violation then null;
  end;
  if has_table_privilege('anon', 'public.high_schools', 'select') then raise exception 'FAIL: anon holds select on high_schools'; end if;
  raise notice 'PASS: one row per school per town, one per NCES id, name_key is lower(btrim(name)), and anon holds no grant';
end $$;

-- ── Staff notes on an athlete (migration 0040) ──────────────────────
-- Owner and staff of the athlete's org, and nobody else: not a member,
-- not the athlete's own family login, not someone from another org.
-- user3 is a Bridge MEMBER and Elite STAFF, which is what proves the
-- member exclusion is per org. user5 is by now family in Elite only,
-- linked to Elite's athlete (120).
reset role;
insert into athlete_notes (org_id, athlete_id, author_id, body) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000001', 'Bridge staff note'),
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000002', 'Elite staff note');
set role app_user;
do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  select count(*) into n from athlete_notes;
  if n <> 1 then raise exception 'FAIL: Bridge''s owner read % notes, expected 1', n; end if;
  select count(*) into n from athlete_notes where body = 'Bridge staff note';
  if n <> 1 then raise exception 'FAIL: Bridge''s owner cannot read Bridge''s note'; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000002');
  select count(*) into n from athlete_notes;
  if n <> 1 then raise exception 'FAIL: Elite''s owner read % notes, expected 1', n; end if;
  select count(*) into n from athlete_notes where body = 'Elite staff note';
  if n <> 1 then raise exception 'FAIL: Elite''s owner cannot read Elite''s note'; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000003');
  select count(*) into n from athlete_notes where body = 'Elite staff note';
  if n <> 1 then raise exception 'FAIL: Elite staff cannot read Elite''s note'; end if;
  select count(*) into n from athlete_notes where body = 'Bridge staff note';
  if n <> 0 then raise exception 'FAIL: a Bridge MEMBER read Bridge''s staff note through their Elite staff role'; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000005');
  select count(*) into n from athlete_notes;
  if n <> 0 then raise exception 'FAIL: a family login read % staff notes, including on their own athlete', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000006');
  select count(*) into n from athlete_notes;
  if n <> 0 then raise exception 'FAIL: a member read % staff notes', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000007');
  select count(*) into n from athlete_notes;
  if n <> 0 then raise exception 'FAIL: a user in no org read % staff notes', n; end if;

  perform set_test_user(null);
  select count(*) into n from athlete_notes;
  if n <> 0 then raise exception 'FAIL: a signed-out caller read % staff notes', n; end if;
  raise notice 'PASS: staff notes are read by owner and staff of the athlete''s org and by nobody else';
end $$;

do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000005');
  begin
    insert into athlete_notes (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000005', 'family wrote a staff note');
    raise exception 'FAIL: a family login wrote a staff note on their own athlete';
  exception when insufficient_privilege then null;
  end;

  perform set_test_user('00000000-0000-0000-0000-000000000006');
  begin
    insert into athlete_notes (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000006', 'member wrote a staff note');
    raise exception 'FAIL: a member wrote a staff note';
  exception when insufficient_privilege then null;
  end;

  perform set_test_user('00000000-0000-0000-0000-000000000003');
  begin
    insert into athlete_notes (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000003', 'Bridge member wrote a staff note');
    raise exception 'FAIL: a Bridge member wrote a Bridge staff note through their Elite staff role';
  exception when insufficient_privilege then null;
  end;

  perform set_test_user('00000000-0000-0000-0000-000000000001');
  begin
    insert into athlete_notes (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000002', 'signed as someone else');
    raise exception 'FAIL: staff filed a note in someone else''s name';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into athlete_notes (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000001', 'Elite athlete under Bridge');
    raise exception 'FAIL: a note about Elite''s athlete was filed under Bridge';
  exception when check_violation then null;
  end;
  begin
    insert into athlete_notes (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000001', '   ');
    raise exception 'FAIL: a blank note was accepted';
  exception when check_violation then null;
  end;
  insert into athlete_notes (org_id, athlete_id, author_id, context, body) values
    ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-000000000001', 'enrolled', 'Bridge owner note on enroll');
  select count(*) into n from athlete_notes where body = 'Bridge owner note on enroll' and context = 'enrolled';
  if n <> 1 then raise exception 'FAIL: staff could not add their own note'; end if;
  update athlete_notes set body = 'rewritten';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: staff edited % notes; notes are not edited', n; end if;
  raise notice 'PASS: only owner and staff add notes, only as themselves, only on their own org''s athlete, and nobody edits one';
end $$;

do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000006');
  delete from athlete_notes;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a member deleted % notes', n; end if;
  perform set_test_user('00000000-0000-0000-0000-000000000003');
  delete from athlete_notes where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a Bridge member deleted % Bridge notes through their Elite staff role', n; end if;
  perform set_test_user('00000000-0000-0000-0000-000000000002');
  delete from athlete_notes where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: Elite''s owner deleted % Bridge notes', n; end if;
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  delete from athlete_notes where body = 'Bridge owner note on enroll';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: Bridge''s owner could not delete Bridge''s note (% rows)', n; end if;
  raise notice 'PASS: staff delete their own org''s notes, and a member or another org deletes none';
end $$;
reset role;
do $$
declare n int;
begin
  select count(*) into n from athlete_notes where body in ('Bridge staff note', 'Elite staff note');
  if n <> 2 then raise exception 'FAIL: % of the 2 seeded notes survived the refused deletes', n; end if;
  if has_table_privilege('anon', 'public.athlete_notes', 'select') then raise exception 'FAIL: anon holds select on athlete_notes'; end if;
  raise notice 'PASS: the seeded notes are intact and anon holds no grant on athlete_notes';
end $$;

-- ── Transfer window notes (migration 0040) ──────────────────────────
-- Shared reference data: written by the service role (the owner's
-- action goes through it), never by an ordinary signed-in client.
reset role;
insert into transfer_windows (sport, division, season_year, window_label, opens_on, closes_on, source_url, notes)
values ('baseball', 'D1', '2099-01', 'notes probe', '2099-12-01', '2099-12-15', 'https://example.test/notes-probe', 'Seeded note');
set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000001');
do $$
declare n int; t text;
begin
  select notes into t from transfer_windows where season_year = '2099-01';
  if t is distinct from 'Seeded note' then raise exception 'FAIL: an owner read the transfer window note as %', t; end if;
  update transfer_windows set notes = 'Changed by a client' where season_year = '2099-01';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an owner changed % transfer window notes through the ordinary client', n; end if;
  raise notice 'PASS: transfer window notes are readable and not writable through the ordinary client';
end $$;
reset role;
delete from transfer_windows where season_year = '2099-01';

-- ── Which model read a document (migration 0040) ────────────────────
-- A stub reading is invented data. Once a row says 'stub' it says
-- 'stub' for good: not staff, not even the superuser, can relabel it as
-- a real model's reading and make it appliable.
reset role;
update documents set read_by = 'stub' where file_name = 'bridge-transcript.pdf';
set role app_user;
do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  select count(*) into n from documents where read_by = 'stub';
  if n <> 1 then raise exception 'FAIL: Bridge''s owner saw % stub-read documents, expected 1', n; end if;
  begin
    update documents set read_by = 'claude-opus-5' where file_name = 'bridge-transcript.pdf';
    raise exception 'FAIL: staff relabelled a stub reading as a real model''s';
  exception when check_violation then null;
  end;
  begin
    update documents set read_by = null where file_name = 'bridge-transcript.pdf';
    raise exception 'FAIL: staff cleared the stub mark off a document';
  exception when check_violation then null;
  end;
  update documents set read_by = 'claude-opus-5' where file_name = 'athlete-a-transcript.pdf';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: staff could not record the model on an unread document'; end if;
  perform set_test_user('00000000-0000-0000-0000-000000000006');
  update documents set read_by = 'claude-opus-5' where file_name = 'athlete-b-transcript.pdf';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a member marked % documents as read', n; end if;
  raise notice 'PASS: a stub reading stays marked, staff record the model on their own documents, a member records nothing';
end $$;
reset role;
do $$
declare rb text;
begin
  begin
    update documents set read_by = 'claude-opus-5' where file_name = 'bridge-transcript.pdf';
    raise exception 'FAIL: the superuser relabelled a stub reading';
  exception when check_violation then null;
  end;
  select read_by into rb from documents where file_name = 'bridge-transcript.pdf';
  if rb is distinct from 'stub' then raise exception 'FAIL: the stub mark reads %', rb; end if;
  begin
    update documents set read_by = '   ' where file_name = 'athlete-b-transcript.pdf';
    raise exception 'FAIL: a blank read_by was accepted';
  exception when check_violation then null;
  end;
  raise notice 'PASS: the stub mark holds for every role, and read_by is never blank';
end $$;

-- ── Creating an organization (migration 0040) ───────────────────────
-- A signed-in user with no org creates one and is its owner; a taken
-- address, a blank name and a malformed address are refused; a
-- signed-out caller cannot run it. Last in the file, because user7
-- stops being "in no org" here.
reset role;
do $$
begin
  if has_function_privilege('anon', 'public.create_org(text, text)', 'execute') then raise exception 'FAIL: anon can execute create_org'; end if;
  if not has_function_privilege('authenticated', 'public.create_org(text, text)', 'execute') then raise exception 'FAIL: a signed-in caller cannot execute create_org'; end if;
  if has_function_privilege('public', 'public.create_org(text, text)', 'execute') then raise exception 'FAIL: create_org is still granted to PUBLIC'; end if;
  raise notice 'PASS: create_org is granted to signed-in callers and to nobody else';
end $$;
set role app_user;
do $$
declare n int; new_id uuid; r text; nm text; sl text;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000007');
  select count(*) into n from orgs;
  if n <> 0 then raise exception 'FAIL: a user in no org read % orgs before creating one', n; end if;

  new_id := create_org('  Probe Organization ', ' Probe-Org ');
  select name, slug into nm, sl from orgs where id = new_id;
  if nm is distinct from 'Probe Organization' or sl is distinct from 'probe-org' then
    raise exception 'FAIL: create_org stored name % and slug %', nm, sl;
  end if;
  select role::text into r from org_members where org_id = new_id and user_id = '00000000-0000-0000-0000-000000000007';
  if r is distinct from 'owner' then raise exception 'FAIL: the creator is % of the new org, expected owner', r; end if;
  select count(*) into n from org_members where org_id = new_id;
  if n <> 1 then raise exception 'FAIL: the new org has % members, expected only its creator', n; end if;
  -- An owner in fact, not only in name: they can add to their own org.
  insert into athletes (org_id, recruit_type, name, sport) values (new_id, 'hs', 'Probe Org Athlete', 'baseball');
  select count(*) into n from athletes;
  if n <> 1 then raise exception 'FAIL: the new owner sees % athletes, expected only their own', n; end if;
  raise notice 'PASS: a signed-in user creates an organization and becomes its owner';
end $$;
do $$
declare before_count int; after_count int;
begin
  -- user4 has a profile and no org. Every refusal below must leave them
  -- with no org at all.
  perform set_test_user('00000000-0000-0000-0000-000000000004');
  select count(*) into before_count from org_members where user_id = '00000000-0000-0000-0000-000000000004';
  begin
    perform create_org('Taken Address', 'bridge');
    raise exception 'FAIL: create_org took another org''s address';
  exception when unique_violation then null;
  end;
  begin
    perform create_org('Taken Again', 'PROBE-ORG');
    raise exception 'FAIL: create_org took an address in a different case';
  exception when unique_violation then null;
  end;
  begin
    perform create_org('   ', 'blank-name-probe');
    raise exception 'FAIL: create_org accepted a blank name';
  exception when check_violation then null;
  end;
  begin
    perform create_org(null, 'null-name-probe');
    raise exception 'FAIL: create_org accepted a null name';
  exception when check_violation then null;
  end;
  begin
    perform create_org('Bad Address', 'bad address!');
    raise exception 'FAIL: create_org accepted a malformed address';
  exception when check_violation then null;
  end;
  select count(*) into after_count from org_members where user_id = '00000000-0000-0000-0000-000000000004';
  if after_count <> before_count then raise exception 'FAIL: a refused create_org still made the caller a member'; end if;

  perform set_test_user(null);
  begin
    perform create_org('Signed Out Org', 'signed-out-probe');
    raise exception 'FAIL: a signed-out caller created an org';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS: create_org refuses a taken or malformed address, a blank name and a signed-out caller';
end $$;
reset role;
do $$
declare n int;
begin
  select count(*) into n from orgs where slug in ('blank-name-probe', 'null-name-probe', 'signed-out-probe') or name in ('Taken Address', 'Taken Again', 'Bad Address');
  if n <> 0 then raise exception 'FAIL: % refused create_org calls left an org behind', n; end if;
  select count(*) into n from orgs where slug = 'bridge' and name = 'Bridge';
  if n <> 1 then raise exception 'FAIL: the existing org changed under a create_org with its address'; end if;
  raise notice 'PASS: refused create_org calls leave nothing behind';
end $$;

-- ── Who may create an organization, and the directory flag (0040) ───
-- Anyone who holds a membership that is not owner (staff, member or
-- family, in any org) is refused with 42501 and nothing is written. A
-- person in no org, or one who owns an org, may create one, and on an
-- install that already has orgs the new org never edits the shared
-- directory. user8 is staff in Elite Squad and nothing else; user9 owns
-- Elite Squad and is staff in Bridge, to prove one non-owner row
-- anywhere is enough to refuse even an owner.
reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000008', 'user8@elitesquad.example'),
  ('00000000-0000-0000-0000-000000000009', 'user9@both.example');
insert into users (id, email, full_name) values
  ('00000000-0000-0000-0000-000000000008', 'user8@elitesquad.example', 'User Eight'),
  ('00000000-0000-0000-0000-000000000009', 'user9@both.example', 'User Nine')
on conflict (id) do update set full_name = excluded.full_name;
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000020', 'staff'),
  ('00000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000020', 'owner'),
  ('00000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000010', 'staff');
do $$
declare r text;
begin
  select string_agg(role::text, ',' order by role::text) into r from org_members where user_id = '00000000-0000-0000-0000-000000000005';
  if r is distinct from 'family' then raise exception 'FAIL: the family probe expected user5 to be family only, found %', r; end if;
  select string_agg(role::text, ',' order by role::text) into r from org_members where user_id = '00000000-0000-0000-0000-000000000006';
  if r is distinct from 'member' then raise exception 'FAIL: the member probe expected user6 to be a member only, found %', r; end if;
end $$;
set role app_user;
do $$
declare
  who uuid;
  label text;
  before_rows int;
  after_rows int;
begin
  foreach who in array array[
    '00000000-0000-0000-0000-000000000008',  -- staff only
    '00000000-0000-0000-0000-000000000006',  -- member only
    '00000000-0000-0000-0000-000000000005',  -- a family login
    '00000000-0000-0000-0000-000000000003',  -- member in one org, staff in the other
    '00000000-0000-0000-0000-000000000009'   -- owner in one org, staff in the other
  ]::uuid[] loop
    perform set_test_user(who);
    select count(*) into before_rows from org_members where user_id = who;
    label := 'refused-probe-' || right(who::text, 1);
    begin
      perform create_org('Refused Probe', label);
      raise exception 'FAIL: % (a non-owner membership) created an org', who;
    exception when insufficient_privilege then null;
    end;
    select count(*) into after_rows from org_members where user_id = who;
    if after_rows <> before_rows then raise exception 'FAIL: a refused create_org gave % a new membership', who; end if;
  end loop;
  raise notice 'PASS: create_org refuses staff, a member, a family login, and anyone with one non-owner membership, with 42501';
end $$;
do $$
declare new_id uuid; r text;
begin
  -- An owner of an existing org (user2, Elite Squad) may start another.
  perform set_test_user('00000000-0000-0000-0000-000000000002');
  new_id := create_org('Owner Second Org', 'owner-second-org');
  select role::text into r from org_members where org_id = new_id and user_id = '00000000-0000-0000-0000-000000000002';
  if r is distinct from 'owner' then raise exception 'FAIL: an owner starting a second org is % of it', r; end if;
  -- user7 already owns the probe org from above; a second is allowed.
  perform set_test_user('00000000-0000-0000-0000-000000000007');
  perform create_org('Probe Owner Again', 'probe-owner-again');
  raise notice 'PASS: an owner, and someone in no org, may create an org';
end $$;
reset role;
do $$
declare n int;
begin
  select count(*) into n from orgs where slug like 'refused-probe-%' or name = 'Refused Probe';
  if n <> 0 then raise exception 'FAIL: % refused create_org calls left an org behind', n; end if;
  select count(*) into n from orgs where slug in ('probe-org', 'owner-second-org', 'probe-owner-again') and edits_shared_directory;
  if n <> 0 then raise exception 'FAIL: % orgs created on an install that already had orgs edit the shared directory', n; end if;
  select count(*) into n from orgs where slug in ('probe-org', 'owner-second-org', 'probe-owner-again');
  if n <> 3 then raise exception 'FAIL: expected the three allowed orgs, found %', n; end if;
  -- The seeded orgs were inserted directly, not through create_org, and
  -- keep the default.
  select count(*) into n from orgs where edits_shared_directory;
  if n <> 0 then raise exception 'FAIL: % orgs edit the shared directory without anyone turning it on', n; end if;
  raise notice 'PASS: no org created on a populated install edits the shared directory';
end $$;
-- The flag is not the org's to set: orgs has no update policy, so an
-- owner's own session cannot switch it on.
set role app_user;
do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  update orgs set edits_shared_directory = true where id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an owner switched on edits_shared_directory for their own org'; end if;
  raise notice 'PASS: an owner cannot switch on the shared directory flag for their own org';
end $$;
reset role;
do $$
declare flag boolean;
begin
  select edits_shared_directory into flag from orgs where id = '00000000-0000-0000-0000-000000000010';
  if flag then raise exception 'FAIL: the directory flag changed under an owner''s update'; end if;
end $$;

\echo 'ALL 0040 ASSERTIONS PASSED'

-- ═══════════════════════════════════════════════════════════════════
-- Migration 0041: staff becomes owner, and a Title per person.
-- Dave, 2026-09-27: "Admin, athlete, viewer. I control access of all
-- that. Within admin I can set board, title, role, whatever."
-- ═══════════════════════════════════════════════════════════════════
reset role;

-- The staff to owner move, as the migration writes it, run against the
-- seeded staff rows inside a subtransaction that is rolled back so the
-- rest of this file still has its staff probes. The migration itself
-- ran on an empty table above, which is what production looked like too.
do $$
declare staff_before int; staff_after int; owners_after int; owners_before int;
begin
  select count(*) into staff_before from org_members where role = 'staff';
  select count(*) into owners_before from org_members where role = 'owner';
  if staff_before = 0 then raise exception 'FAIL: the 0041 probe needs seeded staff rows to move'; end if;
  begin
    update org_members set role = 'owner' where role = 'staff';
    select count(*) into staff_after from org_members where role = 'staff';
    select count(*) into owners_after from org_members where role = 'owner';
    if staff_after <> 0 then raise exception 'FAIL: % staff rows survived the 0041 update', staff_after; end if;
    if owners_after <> owners_before + staff_before then raise exception 'FAIL: expected % owners after the move, found %', owners_before + staff_before, owners_after; end if;
    raise exception using errcode = 'P0001', message = 'ROLLBACK_0041_PROBE';
  exception when others then
    if sqlerrm <> 'ROLLBACK_0041_PROBE' then raise; end if;
  end;
  select count(*) into staff_after from org_members where role = 'staff';
  if staff_after <> staff_before then raise exception 'FAIL: the 0041 probe did not roll back'; end if;
  raise notice 'PASS: 0041 moves every staff membership to owner and touches nothing else';
end $$;

-- The Title column and its length rule: null, or 1 to 80 characters
-- once trimmed. Written here as the service role would (superuser),
-- since org_members has no update policy for any session.
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'org_members' and column_name = 'title' and is_nullable = 'YES') then
    raise exception 'FAIL: org_members.title is missing or not nullable';
  end if;
  update org_members set title = 'Board Chair' where user_id = '00000000-0000-0000-0000-000000000001' and org_id = '00000000-0000-0000-0000-000000000010';
  update org_members set title = repeat('x', 80) where user_id = '00000000-0000-0000-0000-000000000002' and org_id = '00000000-0000-0000-0000-000000000020';
  update org_members set title = null where user_id = '00000000-0000-0000-0000-000000000002' and org_id = '00000000-0000-0000-0000-000000000020';
  begin
    update org_members set title = '   ' where user_id = '00000000-0000-0000-0000-000000000001' and org_id = '00000000-0000-0000-0000-000000000010';
    raise exception 'FAIL: a blank Title was accepted';
  exception when check_violation then null;
  end;
  begin
    update org_members set title = repeat('x', 81) where user_id = '00000000-0000-0000-0000-000000000001' and org_id = '00000000-0000-0000-0000-000000000010';
    raise exception 'FAIL: an 81 character Title was accepted';
  exception when check_violation then null;
  end;
  begin
    update org_members set title = '' where user_id = '00000000-0000-0000-0000-000000000001' and org_id = '00000000-0000-0000-0000-000000000010';
    raise exception 'FAIL: an empty Title was accepted';
  exception when check_violation then null;
  end;
  raise notice 'PASS: org_members.title is null or 1 to 80 trimmed characters, and the database refuses the rest';
end $$;

-- No session sets a Title: not a Viewer (user3, a Bridge member), not an
-- Athlete login (user5, Bridge family), not the org's own Admin (user1)
-- and not the person on their own row. Every update matches 0 rows, and
-- the Title an Admin set through the service role stays as it was.
set role app_user;
do $$
declare who uuid; n int;
begin
  foreach who in array array['00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001']::uuid[] loop
    perform set_test_user(who);
    update org_members set title = 'Self Appointed' where org_id = '00000000-0000-0000-0000-000000000010';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL: % changed % org_members titles in their own org', who, n; end if;
    update org_members set title = 'Self Appointed' where user_id = who;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL: % changed their own Title on % rows', who, n; end if;
    update org_members set title = 'Self Appointed';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL: % changed % org_members titles across the table', who, n; end if;
  end loop;
  -- The Title is still readable by a colleague, so the members list and
  -- the Your Advisor row can show it.
  perform set_test_user('00000000-0000-0000-0000-000000000003');
  select count(*) into n from org_members where user_id = '00000000-0000-0000-0000-000000000001' and org_id = '00000000-0000-0000-0000-000000000010' and title = 'Board Chair';
  if n <> 1 then raise exception 'FAIL: a Viewer cannot read their Admin''s Title (saw % rows)', n; end if;
  perform set_test_user(null);
  raise notice 'PASS: a Viewer, an Athlete login and an Admin session each update 0 org_members rows; the Title an Admin set stays';
end $$;
reset role;
do $$
declare t text;
begin
  select title into t from org_members where user_id = '00000000-0000-0000-0000-000000000001' and org_id = '00000000-0000-0000-0000-000000000010';
  if t is distinct from 'Board Chair' then raise exception 'FAIL: the Title changed under a session''s update (now %)', t; end if;
  if exists (select 1 from org_members where title = 'Self Appointed') then raise exception 'FAIL: a session wrote a Title'; end if;
end $$;

\echo 'ALL 0041 ASSERTIONS PASSED'

-- ── Net cost on a stored match (migration 0042) ─────────────────────
-- One nullable column on athlete_school_fits, riding the read policy
-- 0023 wrote: the athlete's org for an Admin and the athlete's own
-- family login. Nothing widens. user6 is a Bridge Viewer (member) and
-- reads no fit row at all, so no net cost; user5 is by now family in
-- Elite only, linked to Elite's athlete (120), and reads the number on
-- their own athlete's row but cannot change it. Row 560 is Elite's
-- seeded match for athlete 120.
reset role;
update athlete_school_fits set net_cost = 29000 where id = '00000000-0000-0000-0000-000000000560';
do $$
declare n int;
begin
  select count(*) into n from athlete_school_fits where id = '00000000-0000-0000-0000-000000000560' and net_cost = 29000;
  if n <> 1 then raise exception 'FAIL: the seeded Elite match did not take a net cost (% rows)', n; end if;
end $$;
set role app_user;
do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000006');
  select count(*) into n from athlete_school_fits;
  if n <> 0 then raise exception 'FAIL: a Viewer read % stored matches, expected 0 (net cost rides the fit row)', n; end if;
  select count(*) into n from athlete_school_fits where net_cost is not null;
  if n <> 0 then raise exception 'FAIL: a Viewer read % net costs, expected 0', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000005');
  select count(*) into n from athlete_school_fits where athlete_id = '00000000-0000-0000-0000-000000000120' and net_cost = 29000;
  if n <> 1 then raise exception 'FAIL: a family login read % net costs on their own athlete, expected 1', n; end if;
  select count(*) into n from athlete_school_fits where athlete_id <> '00000000-0000-0000-0000-000000000120';
  if n <> 0 then raise exception 'FAIL: a family login read % other athletes'' matches', n; end if;
  update athlete_school_fits set net_cost = 0 where athlete_id = '00000000-0000-0000-0000-000000000120';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a family login changed the net cost on % of their own athlete''s rows', n; end if;
  update athlete_school_fits set net_cost = 0;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a family login changed % net costs across the table', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000002');
  select count(*) into n from athlete_school_fits where net_cost = 29000;
  if n <> 1 then raise exception 'FAIL: Elite''s Admin read % net costs, expected 1', n; end if;

  perform set_test_user(null);
  raise notice 'PASS: a Viewer reads no fit row and no net cost; a family login reads their own athlete''s net cost and updates 0 rows; the Admin reads it';
end $$;
reset role;
do $$
declare c int;
begin
  select net_cost into c from athlete_school_fits where id = '00000000-0000-0000-0000-000000000560';
  if c is distinct from 29000 then raise exception 'FAIL: the net cost changed under a family session''s update (now %)', c; end if;
end $$;

\echo 'ALL 0042 ASSERTIONS PASSED'

-- ── When an advisor was assigned (migration 0043) ───────────────────
-- One nullable column on athletes, stamped by the advisor trigger when
-- advisor_id changes to somebody, never by the app. It rides the
-- athletes policies, so nothing widens: user1 (Bridge Admin) assigns
-- and the stamp moves; an unrelated edit and a re-save of the same
-- advisor leave it; clearing leaves it too; user6 (Bridge Viewer) reads
-- no athletes row and so no stamp; user5 (by now family in Elite only,
-- linked to athlete 120) changes 0 rows on their own athlete's advisor;
-- user2 (Elite's Admin) reaches 0 Bridge rows, and the trigger refuses
-- them as a Bridge advisor even for the superuser.
reset role;
update athletes set advisor_id = null, advisor_assigned_at = null
  where id in ('00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000111');
set role app_user;
do $$
declare n int; stamp timestamptz; again timestamptz;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  update athletes set advisor_id = '00000000-0000-0000-0000-000000000001' where id = '00000000-0000-0000-0000-000000000111';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: the Admin could not assign an advisor (% rows)', n; end if;
  select advisor_assigned_at into stamp from athletes where id = '00000000-0000-0000-0000-000000000111';
  if stamp is null then raise exception 'FAIL: assigning an advisor left advisor_assigned_at null'; end if;
  if stamp < now() - interval '1 minute' then raise exception 'FAIL: the stamp is not the moment of assignment (%)', stamp; end if;

  update athletes set gpa = 3.5 where id = '00000000-0000-0000-0000-000000000111';
  select advisor_assigned_at into again from athletes where id = '00000000-0000-0000-0000-000000000111';
  if again is distinct from stamp then raise exception 'FAIL: an unrelated edit moved the stamp (% then %)', stamp, again; end if;

  update athletes set advisor_id = '00000000-0000-0000-0000-000000000001' where id = '00000000-0000-0000-0000-000000000111';
  select advisor_assigned_at into again from athletes where id = '00000000-0000-0000-0000-000000000111';
  if again is distinct from stamp then raise exception 'FAIL: re-saving the same advisor moved the stamp'; end if;

  update athletes set advisor_id = null where id = '00000000-0000-0000-0000-000000000111';
  select advisor_assigned_at into again from athletes where id = '00000000-0000-0000-0000-000000000111';
  if again is distinct from stamp then raise exception 'FAIL: clearing the advisor changed the stamp'; end if;
  select count(*) into n from athletes where id = '00000000-0000-0000-0000-000000000111' and advisor_id is null;
  if n <> 1 then raise exception 'FAIL: the advisor was not cleared'; end if;

  select count(*) into n from athletes where id = '00000000-0000-0000-0000-000000000110' and advisor_assigned_at is not null;
  if n <> 0 then raise exception 'FAIL: an athlete nobody assigned carries a stamp'; end if;
  raise notice 'PASS: assigning stamps advisor_assigned_at; an unrelated edit, a re-save and a clear leave it';

  perform set_test_user('00000000-0000-0000-0000-000000000006');
  select count(*) into n from athletes;
  if n <> 0 then raise exception 'FAIL: a Viewer read % athletes rows (the stamp rides the athletes row)', n; end if;
  select count(*) into n from athletes where advisor_assigned_at is not null;
  if n <> 0 then raise exception 'FAIL: a Viewer read % advisor stamps', n; end if;

  -- Elite's own Admin reads athlete 120's stamp (set earlier in this
  -- file) before and after the family session tries to move it.
  perform set_test_user('00000000-0000-0000-0000-000000000002');
  select advisor_assigned_at into stamp from athletes where id = '00000000-0000-0000-0000-000000000120';

  perform set_test_user('00000000-0000-0000-0000-000000000005');
  update athletes set advisor_id = '00000000-0000-0000-0000-000000000002' where id = '00000000-0000-0000-0000-000000000120';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a family login assigned an advisor on % of their own athlete''s rows', n; end if;
  update athletes set advisor_assigned_at = now() where id = '00000000-0000-0000-0000-000000000120';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a family login wrote a stamp on % rows', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000002');
  select advisor_assigned_at into again from athletes where id = '00000000-0000-0000-0000-000000000120';
  if again is distinct from stamp then raise exception 'FAIL: a family session''s stamp write landed (% then %)', stamp, again; end if;
  update athletes set advisor_id = '00000000-0000-0000-0000-000000000002' where id = '00000000-0000-0000-0000-000000000110';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: another org''s Admin reached % Bridge athletes', n; end if;
  update athletes set advisor_id = '00000000-0000-0000-0000-000000000001' where id = '00000000-0000-0000-0000-000000000110';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: another org''s Admin assigned Bridge''s own Admin on % rows', n; end if;

  perform set_test_user(null);
  raise notice 'PASS: a Viewer reads no stamp; a family login and another org''s Admin change 0 advisor rows';
end $$;
reset role;
do $$
declare n int;
begin
  -- Even without RLS in the way, the trigger holds: Elite's Admin is
  -- nobody's advisor at Bridge, and the stamp is not written on a refusal.
  begin
    update athletes set advisor_id = '00000000-0000-0000-0000-000000000002' where id = '00000000-0000-0000-0000-000000000110';
    raise exception 'FAIL: the trigger let another org''s Admin advise a Bridge athlete';
  exception when check_violation then
    null;
  end;
  select count(*) into n from athletes where id = '00000000-0000-0000-0000-000000000110' and (advisor_id is not null or advisor_assigned_at is not null);
  if n <> 0 then raise exception 'FAIL: a refused assignment left an advisor or a stamp behind'; end if;
  raise notice 'PASS: the trigger refuses another org''s Admin and writes no stamp on a refusal';
end $$;

\echo 'ALL 0043 ASSERTIONS PASSED'

-- ── The activity log (migration 0044) ───────────────────────────────
-- Append only, Admins only. user1 is Bridge's Admin (owner); user9 is a
-- leftover staff row in Bridge and an owner in Elite; user6 is a Bridge
-- Viewer (member); user3 is a Bridge Viewer and Elite staff, which is
-- what proves the exclusion is per org; user5 is by now an Athlete
-- login (family) in Elite only, linked to Elite's athlete (120); user2
-- is Elite's Admin. Athletes 110 and 111 are Bridge's, 120 is Elite's.
--
-- Planted and reverted, each failing where named: an update policy
-- (the shape check); the read policy widened to every org_members row
-- (the Bridge Viewer read 5 rows); the honesty trigger neutered (a row
-- kept its 2099 date); the coherence trigger pointed at a no-op (a
-- Bridge athlete filed under Elite); the guardian check dropped from
-- log_family_message (an Athlete login logged on another athlete); the
-- anon revoke skipped (anon could execute it). Dropping actor_id from
-- the insert policy alone does not fail here, because the honesty
-- trigger already signs the row as the session; both stay.
reset role;

-- The shape, asked of the catalog: select and insert policies only, no
-- update or delete for anyone, both triggers present, and no grant to
-- anon on the table or the function.
do $$
declare cmds text[]; n int;
begin
  select coalesce(array_agg(distinct p.cmd::text order by p.cmd::text), '{}') into cmds from pg_policies p where p.schemaname = 'public' and p.tablename = 'activity_log';
  if cmds <> array['INSERT', 'SELECT'] then raise exception 'FAIL: activity_log policies are %, expected INSERT and SELECT only', cmds; end if;
  select count(*) into n from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'activity_log' and not t.tgisinternal and t.tgname in ('activity_log_coherent', 'activity_log_honest');
  if n <> 2 then raise exception 'FAIL: activity_log carries % of its 2 triggers', n; end if;
  if has_table_privilege('anon', 'public.activity_log', 'select') then raise exception 'FAIL: anon holds select on activity_log'; end if;
  if has_table_privilege('anon', 'public.activity_log', 'insert') then raise exception 'FAIL: anon holds insert on activity_log'; end if;
  if has_function_privilege('anon', 'public.log_family_message(uuid)', 'execute') then raise exception 'FAIL: anon can execute log_family_message'; end if;
  if has_function_privilege('public', 'public.log_family_message(uuid)', 'execute') then raise exception 'FAIL: log_family_message is still granted to PUBLIC'; end if;
  if not has_function_privilege('authenticated', 'public.log_family_message(uuid)', 'execute') then raise exception 'FAIL: a signed-in caller cannot execute log_family_message'; end if;
  raise notice 'PASS: activity_log has read and insert policies only, both triggers, and nothing for anon';
end $$;

-- Seeded as the server would write them (no session, so the actor given
-- is kept): one Bridge row about athlete A, one Bridge row about no
-- athlete (a member event), one Elite row about athlete 120.
insert into activity_log (org_id, athlete_id, actor_id, action, subject_type, subject_id, summary) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000001', 'athlete_status_changed', 'athlete', '00000000-0000-0000-0000-000000000110', 'Moved Bridge Athlete A to Committed'),
  ('00000000-0000-0000-0000-000000000010', null, '00000000-0000-0000-0000-000000000001', 'member_invited', 'member', null, 'Invited User Six as a Viewer'),
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000002', 'checkin_logged', 'checkin', null, 'Logged a meeting check-in');

-- The triggers, as the superuser, so RLS is not what stops them.
do $$
declare n int; stamp timestamptz;
begin
  begin
    insert into activity_log (org_id, athlete_id, actor_id, action, subject_type, summary) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000002', 'athlete_edited', 'athlete', 'Edited Bridge Athlete A');
    raise exception 'FAIL: a log row filed a Bridge athlete under Elite Squad''s org';
  exception when check_violation then null;
  end;
  -- The clock is the server's: a row dated into the future lands now.
  insert into activity_log (org_id, athlete_id, actor_id, action, subject_type, summary, created_at) values
    ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-000000000001', 'athlete_created', 'athlete', 'Added Bridge Athlete B', '2099-01-01');
  select created_at into stamp from activity_log where summary = 'Added Bridge Athlete B';
  if stamp > now() + interval '1 minute' then raise exception 'FAIL: a log row kept a caller''s future date (%)', stamp; end if;
  -- No rewrite of any kind, superuser included.
  begin
    update activity_log set summary = 'Rewritten' where summary = 'Added Bridge Athlete B';
    raise exception 'FAIL: a log row was reworded';
  exception when check_violation then null;
  end;
  begin
    update activity_log set created_at = '2020-01-01' where summary = 'Added Bridge Athlete B';
    raise exception 'FAIL: a log row was redated';
  exception when check_violation then null;
  end;
  begin
    update activity_log set actor_id = '00000000-0000-0000-0000-000000000002' where summary = 'Added Bridge Athlete B';
    raise exception 'FAIL: a log row was re-signed';
  exception when check_violation then null;
  end;
  begin
    update activity_log set org_id = '00000000-0000-0000-0000-000000000020' where summary = 'Invited User Six as a Viewer';
    raise exception 'FAIL: a log row was moved to another org';
  exception when check_violation then null;
  end;
  begin
    update activity_log set athlete_id = '00000000-0000-0000-0000-000000000110' where summary = 'Invited User Six as a Viewer';
    raise exception 'FAIL: a log row was pointed at an athlete after the fact';
  exception when check_violation then null;
  end;
  -- A blank summary and one over 200 characters are refused.
  begin
    insert into activity_log (org_id, actor_id, action, subject_type, summary) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000001', 'member_removed', 'member', '   ');
    raise exception 'FAIL: a blank summary was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into activity_log (org_id, actor_id, action, subject_type, summary) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000001', 'member_removed', 'member', repeat('x', 201));
    raise exception 'FAIL: a 201 character summary was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into activity_log (org_id, actor_id, action, subject_type, summary) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000001', 'member_removed', 'note', 'Removed a note');
    raise exception 'FAIL: an unlisted subject type was accepted';
  exception when check_violation then null;
  end;
  raise notice 'PASS: a log row carries its athlete''s org, lands at the server''s time, and is never reworded, redated, re-signed or moved';
end $$;

-- The one update that passes: the foreign keys' own on delete set null,
-- when the actor's account or the athlete's row is gone. The row stays.
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000044', 'leaver44@bridge.example');
insert into users (id, email) values ('00000000-0000-0000-0000-000000000044', 'leaver44@bridge.example') on conflict (id) do nothing;
insert into activity_log (org_id, athlete_id, actor_id, action, subject_type, summary) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000044', 'target_added', 'target', 'Added Shared Reference School for Bridge Athlete A');
delete from auth.users where id = '00000000-0000-0000-0000-000000000044';
insert into athletes (id, org_id, recruit_type, name, sport) values
  ('00000000-0000-0000-0000-000000000144', '00000000-0000-0000-0000-000000000010', 'hs', 'Bridge Athlete Gone', 'baseball');
insert into activity_log (org_id, athlete_id, actor_id, action, subject_type, summary) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000144', '00000000-0000-0000-0000-000000000001', 'athlete_created', 'athlete', 'Added Bridge Athlete Gone');
delete from athletes where id = '00000000-0000-0000-0000-000000000144';
do $$
declare n int;
begin
  select count(*) into n from activity_log where summary = 'Added Shared Reference School for Bridge Athlete A' and actor_id is null and athlete_id = '00000000-0000-0000-0000-000000000110';
  if n <> 1 then raise exception 'FAIL: a departed actor''s log row did not survive with actor_id null (% rows)', n; end if;
  select count(*) into n from activity_log where summary = 'Added Bridge Athlete Gone' and athlete_id is null and actor_id = '00000000-0000-0000-0000-000000000001';
  if n <> 1 then raise exception 'FAIL: a hard-deleted athlete''s log row did not survive with athlete_id null (% rows)', n; end if;
  raise notice 'PASS: the log outlives the actor''s account and the athlete''s row, each set null and nothing else changed';
end $$;

-- Reads: Admins of the org and nobody else.
set role app_user;
do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge Admin
  select count(*) into n from activity_log;
  if n <> 5 then raise exception 'FAIL: Bridge''s Admin read % log rows, expected 5 (Bridge''s)', n; end if;
  select count(*) into n from activity_log where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 0 then raise exception 'FAIL: Bridge''s Admin read % of Elite Squad''s log', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000009'); -- leftover staff row in Bridge, owner in Elite
  select count(*) into n from activity_log where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 5 then raise exception 'FAIL: a leftover staff row read % Bridge log rows, expected 5', n; end if;
  select count(*) into n from activity_log where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 1 then raise exception 'FAIL: Elite''s owner read % Elite log rows, expected 1', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000002'); -- Elite Admin
  select count(*) into n from activity_log;
  if n <> 1 then raise exception 'FAIL: Elite''s Admin read % log rows, expected 1 (Elite''s)', n; end if;
  select count(*) into n from activity_log where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: Elite''s Admin read % of Bridge''s log', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000003'); -- Bridge Viewer, Elite staff
  select count(*) into n from activity_log where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a Bridge Viewer read % Bridge log rows through their Elite staff role', n; end if;
  select count(*) into n from activity_log where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 1 then raise exception 'FAIL: Elite staff read % Elite log rows, expected 1', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000006'); -- Bridge Viewer
  select count(*) into n from activity_log;
  if n <> 0 then raise exception 'FAIL: a Viewer read % log rows, expected 0', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000005'); -- Athlete login, Elite, athlete 120
  select count(*) into n from activity_log;
  if n <> 0 then raise exception 'FAIL: an Athlete login read % log rows, including on their own athlete', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000007'); -- in no seeded org
  select count(*) into n from activity_log;
  if n <> 0 then raise exception 'FAIL: a user outside both orgs read % log rows', n; end if;

  perform set_test_user(null);
  select count(*) into n from activity_log;
  if n <> 0 then raise exception 'FAIL: a signed-out caller read % log rows', n; end if;
  raise notice 'PASS: the log is read by the org''s Admins (a leftover staff row included) and by nobody else';
end $$;

-- Writes: an Admin appends as themselves, on their own org's athlete;
-- another actor's name is rewritten to the session; update and delete
-- touch 0 rows; another org, a Viewer and an Athlete login are refused.
do $$
declare n int; who uuid;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  insert into activity_log (org_id, athlete_id, actor_id, action, subject_type, summary) values
    ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000001', 'advisor_set', 'athlete', 'Set User One as the advisor for Bridge Athlete A');
  select count(*) into n from activity_log where summary = 'Set User One as the advisor for Bridge Athlete A' and actor_id = '00000000-0000-0000-0000-000000000001';
  if n <> 1 then raise exception 'FAIL: an Admin could not append to their own org''s log'; end if;
  -- Signed as someone else: the trigger signs it as the session instead.
  insert into activity_log (org_id, athlete_id, actor_id, action, subject_type, summary) values
    ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000002', 'advisor_cleared', 'athlete', 'Cleared the advisor for Bridge Athlete A');
  select actor_id into who from activity_log where summary = 'Cleared the advisor for Bridge Athlete A';
  if who is distinct from '00000000-0000-0000-0000-000000000001' then raise exception 'FAIL: an Admin signed a log row as % instead of themselves', who; end if;
  -- Another org's athlete under Bridge, and Bridge's athlete under Elite.
  begin
    insert into activity_log (org_id, athlete_id, actor_id, action, subject_type, summary) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000001', 'athlete_edited', 'athlete', 'Edited Elite Squad Athlete');
    raise exception 'FAIL: Bridge''s Admin logged Elite''s athlete under Bridge';
  exception when check_violation or insufficient_privilege then null;
  end;
  begin
    insert into activity_log (org_id, athlete_id, actor_id, action, subject_type, summary) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000001', 'athlete_edited', 'athlete', 'Edited Elite Squad Athlete');
    raise exception 'FAIL: Bridge''s Admin appended to Elite Squad''s log';
  exception when insufficient_privilege then null;
  end;
  -- Append only: an Admin's update and delete touch nothing.
  update activity_log set summary = 'Rewritten by an Admin';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Admin updated % log rows', n; end if;
  update activity_log set summary = 'Rewritten by an Admin' where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Admin updated % log rows in their own org', n; end if;
  delete from activity_log;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Admin deleted % log rows', n; end if;
  delete from activity_log where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Admin deleted % log rows in their own org', n; end if;
  raise notice 'PASS: an Admin appends as themselves on their own org, and updates or deletes 0 rows';

  -- Nobody else appends: a Viewer, a Viewer with a staff role elsewhere,
  -- an Athlete login, another org's Admin.
  foreach who in array array['00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000002']::uuid[] loop
    perform set_test_user(who);
    begin
      insert into activity_log (org_id, athlete_id, actor_id, action, subject_type, summary) values
        ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', who, 'athlete_edited', 'athlete', 'Edited Bridge Athlete A');
      raise exception 'FAIL: % appended to Bridge''s log', who;
    exception when insufficient_privilege then null;
    end;
    update activity_log set summary = 'Rewritten';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL: % updated % log rows', who, n; end if;
    delete from activity_log;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL: % deleted % log rows', who, n; end if;
  end loop;
  -- An Athlete login is refused on their own athlete's org too.
  perform set_test_user('00000000-0000-0000-0000-000000000005');
  begin
    insert into activity_log (org_id, athlete_id, actor_id, action, subject_type, summary) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000005', 'message_sent', 'message', 'Sent a message');
    raise exception 'FAIL: an Athlete login appended to the log directly';
  exception when insufficient_privilege then null;
  end;
  perform set_test_user(null);
  raise notice 'PASS: a Viewer, an Athlete login and another org''s Admin append nothing and change nothing';
end $$;

-- The family path: log_family_message for the athlete they are linked
-- to writes "Sent a message" as them; for another athlete, or signed
-- out, it is refused and writes nothing.
do $$
declare n int; before_rows int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000005');
  -- Make sure there is exactly one message from this login on the athlete
  -- to log (an earlier block may have sent one).
  select count(*) into n from athlete_messages where athlete_id = '00000000-0000-0000-0000-000000000120' and author_id = '00000000-0000-0000-0000-000000000005';
  if n = 0 then
    insert into athlete_messages (org_id, athlete_id, author_id, body) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', '00000000-0000-0000-0000-000000000005', 'synthetic message for the log');
  end if;
  perform log_family_message('00000000-0000-0000-0000-000000000120');
  -- One message, one line: a second call has nothing new behind it.
  begin
    perform log_family_message('00000000-0000-0000-0000-000000000120');
    raise exception 'FAIL: an Athlete login logged the same message twice';
  exception when insufficient_privilege then null;
  end;
  begin
    perform log_family_message('00000000-0000-0000-0000-000000000110');
    raise exception 'FAIL: an Athlete login logged a message on an athlete they are not linked to';
  exception when insufficient_privilege then null;
  end;
  begin
    perform log_family_message(null);
    raise exception 'FAIL: log_family_message accepted a null athlete';
  exception when insufficient_privilege then null;
  end;
  -- Still reads nothing, their own row included.
  select count(*) into n from activity_log;
  if n <> 0 then raise exception 'FAIL: an Athlete login read % log rows after logging a message', n; end if;

  -- An Admin of Elite reads the family's row, signed as the family login.
  perform set_test_user('00000000-0000-0000-0000-000000000002');
  select count(*) into n from activity_log where action = 'message_sent' and summary = 'Sent a message' and actor_id = '00000000-0000-0000-0000-000000000005' and athlete_id = '00000000-0000-0000-0000-000000000120' and org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 1 then raise exception 'FAIL: Elite''s Admin saw % family message rows, expected 1', n; end if;
  select count(*) into n from activity_log where athlete_id = '00000000-0000-0000-0000-000000000110';
  if n <> 0 then raise exception 'FAIL: the refused call left a row on Bridge''s athlete'; end if;

  -- An Admin is not a family login and has no link: refused too.
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  select count(*) into before_rows from activity_log;
  begin
    perform log_family_message('00000000-0000-0000-0000-000000000110');
    raise exception 'FAIL: an Admin used the family path';
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from activity_log;
  if n <> before_rows then raise exception 'FAIL: a refused log_family_message wrote a row'; end if;

  perform set_test_user(null);
  begin
    perform log_family_message('00000000-0000-0000-0000-000000000120');
    raise exception 'FAIL: a signed-out caller logged a family message';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS: log_family_message writes "Sent a message" as the linked family login and refuses everyone else';
end $$;

-- The anon role itself, not only its grants: the function and the table
-- are both refused outright.
reset role;
set role anon;
do $$
declare n int;
begin
  begin
    perform log_family_message('00000000-0000-0000-0000-000000000120');
    raise exception 'FAIL: anon executed log_family_message';
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from activity_log;
    raise exception 'FAIL: anon read activity_log';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into activity_log (org_id, actor_id, action, subject_type, summary) values
      ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000001', 'member_removed', 'member', 'Removed Someone');
    raise exception 'FAIL: anon appended to activity_log';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS: anon can neither call log_family_message nor touch activity_log';
end $$;
reset role;
do $$
declare n int;
begin
  select count(*) into n from activity_log where summary in ('Rewritten', 'Rewritten by an Admin');
  if n <> 0 then raise exception 'FAIL: % log rows were rewritten under a session''s update', n; end if;
  select count(*) into n from activity_log;
  if n <> 9 then raise exception 'FAIL: expected 9 log rows at the end, found %', n; end if;
  -- The family function's summary is a literal: its source names no
  -- text parameter and no assignment from one.
  if exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname = 'public' and p.proname = 'log_family_message' and (pg_get_function_arguments(p.oid) ~* 'text' or p.prosrc ~* 'summary\s*:=\s*p_')) then
    raise exception 'FAIL: log_family_message takes text or assigns summary from a parameter';
  end if;
  raise notice 'PASS: every refused write left the log as it was, and the family function carries no text';
end $$;

\echo 'ALL 0044 ASSERTIONS PASSED'

-- ── Assignments (migrations 0045 and 0046) ──────────────────────────
-- Work an Admin gives an athlete. Admins read, create, update; the
-- Athlete login reads its own athlete's rows and writes only through
-- submit_assignment; a Viewer reads nothing; nobody deletes. user2 is
-- Elite's Admin (owner), user1 is Bridge's Admin, user9 is a leftover
-- staff row in Bridge (owner in Elite), user6 a Bridge Viewer, user3 a
-- Bridge Viewer and Elite staff, user5 by now an Athlete login (family)
-- in Elite only, linked to athlete 120. Athlete 121 is Elite's second
-- athlete, not linked to user5; 122 is a removed Elite athlete linked
-- to user5 late in the block.
--
-- Planted and reverted, each failing where named: the read policy
-- widened to _any_org_ids (the Viewer read rows); the created_by clause
-- and the honesty trigger's rewrite dropped together (an Admin signed a
-- row as someone else; either alone holds); the coherence trigger
-- dropped (a Bridge athlete filed under Elite); the guardian check
-- dropped from submit_assignment (an Athlete login submitted another
-- athlete's row); the [2] = 'family' check dropped from the storage
-- policy (a family login wrote into a staff request folder); the anon
-- revoke skipped (anon could execute submit_assignment).
reset role;

-- The shape, asked of the catalog: select, insert and update policies
-- only (delete arrived with 0071), the three triggers, the new enum value,
-- the storage policy, and nothing for anon.
do $$
declare cmds text[]; n int; pol text;
begin
  select coalesce(array_agg(distinct p.cmd::text order by p.cmd::text), '{}') into cmds from pg_policies p where p.schemaname = 'public' and p.tablename = 'assignments';
  -- DELETE arrived with 0071 (bulk delete, Admins only).
  if cmds <> array['DELETE', 'INSERT', 'SELECT', 'UPDATE'] then raise exception 'FAIL: assignments policies are %, expected DELETE, INSERT, SELECT and UPDATE only', cmds; end if;
  select count(*) into n from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'assignments' and not t.tgisinternal and t.tgname in ('assignments_coherent', 'assignments_document_coherent', 'assignments_honest');
  if n <> 3 then raise exception 'FAIL: assignments carries % of its 3 triggers', n; end if;
  if not ('filed' = any (enum_range(null::doc_status)::text[])) then raise exception 'FAIL: doc_status has no filed value'; end if;
  if has_table_privilege('anon', 'public.assignments', 'select') then raise exception 'FAIL: anon holds select on assignments'; end if;
  if has_table_privilege('anon', 'public.assignments', 'insert') then raise exception 'FAIL: anon holds insert on assignments'; end if;
  if has_function_privilege('anon', 'public.submit_assignment(uuid, text, text, int, text, text, text)', 'execute') then raise exception 'FAIL: anon can execute submit_assignment'; end if;
  if has_function_privilege('public', 'public.submit_assignment(uuid, text, text, int, text, text, text)', 'execute') then raise exception 'FAIL: submit_assignment is still granted to PUBLIC'; end if;
  if not has_function_privilege('authenticated', 'public.submit_assignment(uuid, text, text, int, text, text, text)', 'execute') then raise exception 'FAIL: a signed-in caller cannot execute submit_assignment'; end if;
  -- The one new storage policy names the family folder in its check.
  select pg_get_expr(p.polwithcheck, p.polrelid) into pol from pg_policy p where p.polname = 'documents_bucket_family_insert' and p.polrelid = 'storage.objects'::regclass;
  if pol is null or pol !~ 'family' then raise exception 'FAIL: the family storage policy is missing or does not name the family folder'; end if;
  raise notice 'PASS: assignments has select, insert and update policies only, its three triggers, filed status, the family storage policy, and nothing for anon';
end $$;

-- Seed, as the server would write it (no session, so the author given
-- is kept). Elite gets a second athlete and a removed third; both orgs
-- get rows so "sees only its own" is a real assertion.
insert into athletes (id, org_id, recruit_type, name, sport) values
  ('00000000-0000-0000-0000-000000000121', '00000000-0000-0000-0000-000000000020', 'hs', 'Elite Squad Athlete Two', 'baseball'),
  ('00000000-0000-0000-0000-000000000122', '00000000-0000-0000-0000-000000000020', 'hs', 'Elite Squad Athlete Gone', 'baseball');
insert into assignments (id, org_id, athlete_id, title, kind, status, due_on, created_by, reviewer_comment) values
  ('00000000-0000-0000-0000-0000000a0001', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Bridge Transcript Request', 'upload', 'assigned', '2026-09-01', '00000000-0000-0000-0000-000000000001', null),
  ('00000000-0000-0000-0000-0000000a0002', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Elite Report Card', 'upload', 'assigned', '2026-09-01', '00000000-0000-0000-0000-000000000002', null),
  ('00000000-0000-0000-0000-0000000a0003', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000121', 'Elite Other Athlete Report Card', 'upload', 'assigned', '2026-10-15', '00000000-0000-0000-0000-000000000002', null),
  ('00000000-0000-0000-0000-0000000a0004', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Elite Confirm Schedule', 'confirm', 'assigned', '2026-10-01', '00000000-0000-0000-0000-000000000002', null),
  ('00000000-0000-0000-0000-0000000a0005', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Elite Finished Task', 'other', 'complete', null, '00000000-0000-0000-0000-000000000002', null),
  ('00000000-0000-0000-0000-0000000a0006', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Elite Cancelled Task', 'other', 'cancelled', null, '00000000-0000-0000-0000-000000000002', null),
  ('00000000-0000-0000-0000-0000000a0007', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Elite Waiting For Review', 'other', 'submitted', null, '00000000-0000-0000-0000-000000000002', null),
  ('00000000-0000-0000-0000-0000000a0008', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Elite Sent Back Upload', 'upload', 'needs_revision', '2026-09-20', '00000000-0000-0000-0000-000000000002', 'Please redo page two'),
  ('00000000-0000-0000-0000-0000000a0009', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Elite Refusal Target', 'upload', 'assigned', null, '00000000-0000-0000-0000-000000000002', null),
  ('00000000-0000-0000-0000-0000000a000a', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000122', 'Elite Removed Athlete Task', 'other', 'assigned', null, '00000000-0000-0000-0000-000000000002', null);
update athletes set deleted_at = now() where id = '00000000-0000-0000-0000-000000000122';
-- A document of the other Elite athlete, and objects in the bucket: three
-- the Athlete login put there, one another person put there.
insert into documents (id, org_id, athlete_id, file_name, file_size, media_type, source_role, status) values
  ('00000000-0000-0000-0000-0000000d0121', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000121', 'athlete-two-report.pdf', 1000, 'application/pdf', 'parent', 'filed');
insert into storage.objects (bucket_id, name, owner) values
  ('documents', '00000000-0000-0000-0000-000000000020/family/req1/report-card.pdf', '00000000-0000-0000-0000-000000000005'),
  ('documents', '00000000-0000-0000-0000-000000000020/family/req2/second.pdf', '00000000-0000-0000-0000-000000000005'),
  ('documents', '00000000-0000-0000-0000-000000000020/family/req3/theirs.pdf', '00000000-0000-0000-0000-000000000002'),
  -- The same, in a folder named for the login's athlete (0066's shape).
  ('documents', '00000000-0000-0000-0000-000000000020/family/00000000-0000-0000-0000-000000000120_req3/theirs.pdf', '00000000-0000-0000-0000-000000000002'),
  -- The same, in a folder 0068 lets the Athlete login write to.
  ('documents', '00000000-0000-0000-0000-000000000020/family/00000000-0000-0000-0000-0000000a0002/theirs.pdf', '00000000-0000-0000-0000-000000000002'),
  ('documents', '00000000-0000-0000-0000-000000000020/family/req4/third.pdf', '00000000-0000-0000-0000-000000000005'),
  -- Objects the login owns whose paths are wrong in shape: another org's
  -- folder, a staff request folder, a climb out of the folder, a bare
  -- dot segment. Only the path rule in the function stops these.
  ('documents', '00000000-0000-0000-0000-000000000010/family/req1/x.pdf', '00000000-0000-0000-0000-000000000005'),
  ('documents', '00000000-0000-0000-0000-000000000020/req1/x.pdf', '00000000-0000-0000-0000-000000000005'),
  ('documents', '00000000-0000-0000-0000-000000000020/family/req4/../x.pdf', '00000000-0000-0000-0000-000000000005'),
  ('documents', '00000000-0000-0000-0000-000000000020/family/req4/..', '00000000-0000-0000-0000-000000000005');

-- The triggers, as the superuser, so RLS is not what stops them.
do $$
declare n int; stamp timestamptz;
begin
  begin
    insert into assignments (org_id, athlete_id, title) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000110', 'Bridge athlete under Elite');
    raise exception 'FAIL: an assignment filed a Bridge athlete under Elite Squad''s org';
  exception when check_violation then null;
  end;
  -- The clock is the server's: a row dated into the future lands now.
  insert into assignments (id, org_id, athlete_id, title, created_by, created_at, updated_at) values
    ('00000000-0000-0000-0000-0000000a00f1', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', 'Dated Into 2099', '00000000-0000-0000-0000-000000000001', '2099-01-01', '2099-01-01');
  select created_at into stamp from assignments where id = '00000000-0000-0000-0000-0000000a00f1';
  if stamp > now() + interval '1 minute' then raise exception 'FAIL: an assignment kept a caller''s future date (%)', stamp; end if;
  -- A row keeps its author, its time, its athlete and its org.
  begin
    update assignments set created_by = '00000000-0000-0000-0000-000000000002' where id = '00000000-0000-0000-0000-0000000a00f1';
    raise exception 'FAIL: an assignment was re-signed';
  exception when check_violation then null;
  end;
  begin
    update assignments set created_at = '2020-01-01' where id = '00000000-0000-0000-0000-0000000a00f1';
    raise exception 'FAIL: an assignment was redated';
  exception when check_violation then null;
  end;
  -- Since 0071 an open row with no file may move to another athlete of
  -- its org (Reassign); a submitted one may not. The moves are proved in
  -- the 0071 section at the end of this file.
  begin
    update assignments set athlete_id = '00000000-0000-0000-0000-000000000121' where id = '00000000-0000-0000-0000-0000000a0007';
    raise exception 'FAIL: a submitted assignment was moved to another athlete';
  exception when check_violation then null;
  end;
  begin
    update assignments set org_id = '00000000-0000-0000-0000-000000000020' where id = '00000000-0000-0000-0000-0000000a00f1';
    raise exception 'FAIL: an assignment was moved to another org';
  exception when check_violation then null;
  end;
  -- A linked document is the same athlete's in the same org.
  begin
    update assignments set document_id = '00000000-0000-0000-0000-0000000d0121' where id = '00000000-0000-0000-0000-0000000a0002';
    raise exception 'FAIL: an assignment linked another athlete''s document';
  exception when check_violation then null;
  end;
  begin
    update assignments set document_id = (select id from documents where org_id = '00000000-0000-0000-0000-000000000010' and athlete_id = '00000000-0000-0000-0000-000000000110' limit 1) where id = '00000000-0000-0000-0000-0000000a0002';
    raise exception 'FAIL: an assignment linked another org''s document';
  exception when check_violation then null;
  end;
  -- The column checks: a blank or long title, a long note, an unlisted status.
  begin
    insert into assignments (org_id, athlete_id, title) values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '   ');
    raise exception 'FAIL: a blank title was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into assignments (org_id, athlete_id, title) values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', repeat('x', 201));
    raise exception 'FAIL: a 201 character title was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into assignments (org_id, athlete_id, title, family_note) values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Long Note', repeat('x', 4001));
    raise exception 'FAIL: a 4001 character note was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into assignments (org_id, athlete_id, title, status) values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'In Progress', 'in_progress');
    raise exception 'FAIL: an in_progress status was accepted';
  exception when invalid_text_representation then null;
  end;
  delete from assignments where id = '00000000-0000-0000-0000-0000000a00f1';
  raise notice 'PASS: an assignment carries its athlete''s org and a same-athlete document, lands at the server''s time, and keeps its author, time, athlete and org';
end $$;

-- Reads first, before any test writes a row. Bridge holds 1 row (A1),
-- Elite holds 9 (E1 to E10 without the second athlete's count split:
-- 7 on athlete 120, 1 on 121, 1 on the removed 122).
set role app_user;
do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge Admin
  select count(*) into n from assignments;
  if n <> 1 then raise exception 'FAIL: Bridge''s Admin read % assignments, expected 1 (Bridge''s)', n; end if;
  select count(*) into n from assignments where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 0 then raise exception 'FAIL: Bridge''s Admin read % of Elite Squad''s assignments', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000009'); -- leftover staff row in Bridge, owner in Elite
  select count(*) into n from assignments where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 1 then raise exception 'FAIL: a leftover staff row read % Bridge assignments, expected 1', n; end if;
  select count(*) into n from assignments where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 9 then raise exception 'FAIL: Elite''s owner read % Elite assignments, expected 9', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000002'); -- Elite Admin
  select count(*) into n from assignments;
  if n <> 9 then raise exception 'FAIL: Elite''s Admin read % assignments, expected 9 (Elite''s)', n; end if;
  select count(*) into n from assignments where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: Elite''s Admin read % of Bridge''s assignments', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000003'); -- Bridge Viewer, Elite staff
  select count(*) into n from assignments where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: a Bridge Viewer read % Bridge assignments through their Elite staff role', n; end if;
  select count(*) into n from assignments where org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 9 then raise exception 'FAIL: Elite staff read % Elite assignments, expected 9', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000006'); -- Bridge Viewer
  select count(*) into n from assignments;
  if n <> 0 then raise exception 'FAIL: a Viewer read % assignments, expected 0', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000005'); -- Athlete login, Elite, athlete 120 only
  select count(*) into n from assignments;
  if n <> 6 then raise exception 'FAIL: an Athlete login read % assignments, expected 6 (its own athlete''s, cancelled ones hidden)', n; end if;
  select count(*) into n from assignments where status = 'cancelled';
  if n <> 0 then raise exception 'FAIL: an Athlete login read % cancelled assignments', n; end if;
  select count(*) into n from assignments where athlete_id <> '00000000-0000-0000-0000-000000000120';
  if n <> 0 then raise exception 'FAIL: an Athlete login read % assignments of another athlete', n; end if;
  select count(*) into n from assignments where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: an Athlete login in Elite read % of Bridge''s assignments', n; end if;

  perform set_test_user('00000000-0000-0000-0000-000000000007'); -- in no seeded org
  select count(*) into n from assignments;
  if n <> 0 then raise exception 'FAIL: a user outside both orgs read % assignments', n; end if;

  perform set_test_user(null);
  select count(*) into n from assignments;
  if n <> 0 then raise exception 'FAIL: a signed-out caller read % assignments', n; end if;
  raise notice 'PASS: assignments are read by the org''s Admins (a leftover staff row included), by the Athlete login for its own athlete only, and by nobody else';
end $$;

-- Admin writes: create as themselves, review, cancel; another org and
-- another author's name are refused or rewritten; nothing is deleted.
do $$
declare n int; who uuid; before_at timestamptz; after_at timestamptz;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000002'); -- Elite Admin
  insert into assignments (id, org_id, athlete_id, title, category, kind, due_on, instructions) values
    ('00000000-0000-0000-0000-0000000a0101', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000121', 'Admin Made This', 'academics', 'complete_info', '2026-11-01', 'Fill in the form.');
  select created_by into who from assignments where id = '00000000-0000-0000-0000-0000000a0101';
  if who is distinct from '00000000-0000-0000-0000-000000000002' then raise exception 'FAIL: an Admin''s new assignment was signed %', who; end if;
  -- Signed as someone else: the trigger signs it as the session instead.
  insert into assignments (id, org_id, athlete_id, title, created_by) values
    ('00000000-0000-0000-0000-0000000a0102', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000121', 'Signed As Another', '00000000-0000-0000-0000-000000000001');
  select created_by into who from assignments where id = '00000000-0000-0000-0000-0000000a0102';
  if who is distinct from '00000000-0000-0000-0000-000000000002' then raise exception 'FAIL: an Admin signed an assignment as % instead of themselves', who; end if;
  -- Another org's athlete under Elite, and Elite's athlete under Bridge.
  begin
    insert into assignments (org_id, athlete_id, title) values ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000110', 'Bridge athlete under Elite');
    raise exception 'FAIL: Elite''s Admin assigned Bridge''s athlete under Elite';
  exception when check_violation or insufficient_privilege then null;
  end;
  begin
    insert into assignments (org_id, athlete_id, title) values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Elite Admin writing into Bridge');
    raise exception 'FAIL: Elite''s Admin created an assignment in Bridge';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into assignments (org_id, athlete_id, title) values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000120', 'Elite athlete under Bridge');
    raise exception 'FAIL: Elite''s Admin assigned Elite''s athlete under Bridge';
  exception when check_violation or insufficient_privilege then null;
  end;
  -- Review: Needs Revision with a comment, then Complete; updated_at moves.
  select updated_at into before_at from assignments where id = '00000000-0000-0000-0000-0000000a0003';
  update assignments set status = 'needs_revision', reviewer_comment = 'Missing the second page', reviewed_by = '00000000-0000-0000-0000-000000000002', reviewed_at = now() where id = '00000000-0000-0000-0000-0000000a0003';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: an Admin could not review an assignment in their own org (% rows)', n; end if;
  select updated_at into after_at from assignments where id = '00000000-0000-0000-0000-0000000a0003';
  if after_at <= before_at then raise exception 'FAIL: an update did not move updated_at (% to %)', before_at, after_at; end if;
  update assignments set status = 'complete' where id = '00000000-0000-0000-0000-0000000a0003';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: an Admin could not complete an assignment (% rows)', n; end if;
  -- Cancel is a status, and history stays.
  update assignments set status = 'cancelled' where id = '00000000-0000-0000-0000-0000000a0102';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: an Admin could not cancel an assignment (% rows)', n; end if;
  -- Another org's rows: 0 rows changed, whatever the filter.
  update assignments set title = 'Rewritten by another org' where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: Elite''s Admin updated % of Bridge''s assignments', n; end if;
  -- An Admin deletes nothing outside their own org (0071 gave Admins a
  -- delete in their own org; the 0071 section at the end of this file
  -- proves that, and who else cannot).
  delete from assignments where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Admin deleted % assignments in another org', n; end if;
  raise notice 'PASS: an Admin creates as themselves, reviews and cancels in their own org, is refused elsewhere, and deletes nothing in another org';

  -- The leftover staff row in Bridge works as an Admin does.
  perform set_test_user('00000000-0000-0000-0000-000000000009');
  insert into assignments (id, org_id, athlete_id, title) values
    ('00000000-0000-0000-0000-0000000a0201', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Staff Row Made This');
  select created_by into who from assignments where id = '00000000-0000-0000-0000-0000000a0201';
  if who is distinct from '00000000-0000-0000-0000-000000000009' then raise exception 'FAIL: a leftover staff row''s assignment was signed %', who; end if;
  update assignments set reviewer_comment = 'Looks fine' where id = '00000000-0000-0000-0000-0000000a0001';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: a leftover staff row could not update a Bridge assignment (% rows)', n; end if;
  raise notice 'PASS: a leftover staff row creates and updates assignments as an Admin does';

  -- Nobody else writes: a Viewer, a Viewer with a staff role elsewhere,
  -- an Athlete login, a user in neither org.
  foreach who in array array['00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000007']::uuid[] loop
    perform set_test_user(who);
    begin
      insert into assignments (org_id, athlete_id, title, created_by) values
        ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Not Mine To Make', who);
      raise exception 'FAIL: % created an assignment in Bridge', who;
    exception when insufficient_privilege then null;
    end;
    -- Bridge's rows only: user3 is Elite staff and may write Elite's.
    update assignments set title = 'Rewritten', status = 'complete' where org_id = '00000000-0000-0000-0000-000000000010';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL: % updated % Bridge assignments', who, n; end if;
    delete from assignments where org_id = '00000000-0000-0000-0000-000000000010';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL: % deleted % Bridge assignments', who, n; end if;
  end loop;
  perform set_test_user('00000000-0000-0000-0000-000000000005');
  update assignments set title = 'Rewritten', status = 'complete';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Athlete login updated % assignments', n; end if;
  delete from assignments;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Athlete login deleted % assignments', n; end if;
  -- An Athlete login is refused on its own athlete's org too.
  perform set_test_user('00000000-0000-0000-0000-000000000005');
  begin
    insert into assignments (org_id, athlete_id, title, created_by) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Made By The Athlete', '00000000-0000-0000-0000-000000000005');
    raise exception 'FAIL: an Athlete login created an assignment for its own athlete';
  exception when insufficient_privilege then null;
  end;
  update assignments set status = 'complete' where athlete_id = '00000000-0000-0000-0000-000000000120';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Athlete login completed % of its own assignments directly', n; end if;
  update assignments set family_note = 'written directly' where athlete_id = '00000000-0000-0000-0000-000000000120';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Athlete login wrote a note directly on % assignments', n; end if;
  perform set_test_user(null);
  raise notice 'PASS: a Viewer, a user outside the org and an Athlete login create, update and delete nothing directly';
end $$;

-- The bucket: an Athlete login may add a file under its org's family
-- folder and nowhere else, reads none back and deletes none. A staff
-- request folder, another org's folder, no folder, a Viewer and a user
-- outside the org are all refused.
do $$
declare n int; who uuid; target text;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000005'); -- Athlete login, Elite
  insert into storage.objects (bucket_id, name, owner) values
    -- The request folder starts with the linked athlete's id (0066).
    ('documents', '00000000-0000-0000-0000-000000000020/family/00000000-0000-0000-0000-000000000120_x/f.pdf', '00000000-0000-0000-0000-000000000005'),
    -- Or the id of one of its athlete's assignments (0068).
    ('documents', '00000000-0000-0000-0000-000000000020/family/00000000-0000-0000-0000-0000000a0002/f.pdf', '00000000-0000-0000-0000-000000000005');
  foreach target in array array[
    '00000000-0000-0000-0000-000000000020/req9/f.pdf',
    '00000000-0000-0000-0000-000000000020/other/x/f.pdf',
    '00000000-0000-0000-0000-000000000010/family/x/f.pdf',
    'loose-family-file.pdf',
    -- Flatter and deeper than <org>/family/<request>/<file>: refused too.
    '00000000-0000-0000-0000-000000000020/family/flat.pdf',
    '00000000-0000-0000-0000-000000000020/family/a/b/c.pdf'
  ] loop
    begin
      insert into storage.objects (bucket_id, name, owner) values ('documents', target, '00000000-0000-0000-0000-000000000005');
      raise exception 'FAIL: an Athlete login wrote to %', target;
    exception when insufficient_privilege then null;
    end;
  end loop;
  -- Onto a name someone else already holds, in its own family folder: a
  -- second object cannot take the name (no overwrite, no lookalike that
  -- would carry the login's ownership into a submission).
  foreach target in array array[
    '00000000-0000-0000-0000-000000000020/family/00000000-0000-0000-0000-000000000120_req3/theirs.pdf',
    '00000000-0000-0000-0000-000000000020/family/00000000-0000-0000-0000-0000000a0002/theirs.pdf'
  ] loop
    begin
      insert into storage.objects (bucket_id, name, owner) values ('documents', target, '00000000-0000-0000-0000-000000000005');
      raise exception 'FAIL: an Athlete login wrote a second object onto another person''s file name at %', target;
    exception when unique_violation then null;
    end;
  end loop;
  -- Its own upload is not readable, and it cannot remove one.
  select count(*) into n from storage.objects where bucket_id = 'documents';
  if n <> 0 then raise exception 'FAIL: an Athlete login read % objects from the documents bucket', n; end if;
  delete from storage.objects where name like '00000000-0000-0000-0000-000000000020/family/%';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Athlete login deleted % objects from the family folder', n; end if;
  update storage.objects set name = '00000000-0000-0000-0000-000000000020/family/00000000-0000-0000-0000-000000000120_x/renamed.pdf' where name = '00000000-0000-0000-0000-000000000020/family/00000000-0000-0000-0000-000000000120_x/f.pdf';
  update storage.objects set name = '00000000-0000-0000-0000-000000000020/family/00000000-0000-0000-0000-0000000a0002/renamed.pdf' where name = '00000000-0000-0000-0000-000000000020/family/00000000-0000-0000-0000-0000000a0002/f.pdf';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Athlete login renamed % objects', n; end if;
  raise notice 'PASS: an Athlete login writes only under <org>/family/, and reads, renames and deletes nothing in the bucket';

  -- A Viewer and a user in no org are not family: refused everywhere.
  foreach who in array array['00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000007']::uuid[] loop
    perform set_test_user(who);
    foreach target in array array['00000000-0000-0000-0000-000000000010/family/x/f.pdf', '00000000-0000-0000-0000-000000000020/family/x/f.pdf'] loop
      begin
        insert into storage.objects (bucket_id, name, owner) values ('documents', target, who);
        raise exception 'FAIL: % wrote to %', who, target;
      exception when insufficient_privilege then null;
      end;
    end loop;
  end loop;
  -- Bridge's Admin still cannot write into Elite's family folder.
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  begin
    insert into storage.objects (bucket_id, name, owner) values ('documents', '00000000-0000-0000-0000-000000000020/family/x/g.pdf', '00000000-0000-0000-0000-000000000001');
    raise exception 'FAIL: Bridge''s Admin wrote into Elite Squad''s family folder';
  exception when insufficient_privilege then null;
  end;
  perform set_test_user(null);
  raise notice 'PASS: a Viewer, a user outside the org and another org''s Admin write nothing under an org''s family folder';
end $$;

-- submit_assignment, refusals. Each row: assignment, path, media type,
-- size, and which refusal is expected (check for check_violation, priv
-- for insufficient_privilege). Every path is under Elite's family
-- folder unless the row says otherwise; a0009 is assigned throughout.
do $$
declare
  cases text[][] := array[
    array['00000000-0000-0000-0000-0000000a0009', '00000000-0000-0000-0000-000000000010/family/req1/x.pdf', 'application/pdf', '1000', 'check'],
    array['00000000-0000-0000-0000-0000000a0009', '00000000-0000-0000-0000-000000000020/req1/x.pdf', 'application/pdf', '1000', 'check'],
    array['00000000-0000-0000-0000-0000000a0009', '00000000-0000-0000-0000-000000000020/family/req1/x.pdf', 'application/pdf', '1000', 'check'],
    array['00000000-0000-0000-0000-0000000a0009', '00000000-0000-0000-0000-000000000020/family/req3/theirs.pdf', 'application/pdf', '1000', 'check'],
    array['00000000-0000-0000-0000-0000000a0009', '00000000-0000-0000-0000-000000000020/family/req4/../x.pdf', 'application/pdf', '1000', 'check'],
    array['00000000-0000-0000-0000-0000000a0009', '00000000-0000-0000-0000-000000000020/family/req4/..', 'application/pdf', '1000', 'check'],
    array['00000000-0000-0000-0000-0000000a0009', '00000000-0000-0000-0000-000000000020/family/req4/third.pdf', 'text/html', '1000', 'check'],
    array['00000000-0000-0000-0000-0000000a0009', '00000000-0000-0000-0000-000000000020/family/req4/third.pdf', 'application/pdf', '10485761', 'check'],
    array['00000000-0000-0000-0000-0000000a0009', '00000000-0000-0000-0000-000000000020/family/req4/third.pdf', 'application/pdf', '0', 'check'],
    array['00000000-0000-0000-0000-0000000a0005', '00000000-0000-0000-0000-000000000020/family/req4/third.pdf', 'application/pdf', '1000', 'check'],
    array['00000000-0000-0000-0000-0000000a0006', null, null, null, 'check'],
    -- An upload assignment with no file and none attached before.
    array['00000000-0000-0000-0000-0000000a0009', null, null, null, 'check'],
    array['00000000-0000-0000-0000-0000000a0003', '00000000-0000-0000-0000-000000000020/family/req4/third.pdf', 'application/pdf', '1000', 'priv'],
    array['00000000-0000-0000-0000-0000000a0003', null, null, null, 'priv'],
    array['00000000-0000-0000-0000-0000000a0001', null, null, null, 'priv'],
    array['00000000-0000-0000-0000-0000000a9999', null, null, null, 'priv']
  ];
  got text; n_before int; n_after int; st text;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000005'); -- Athlete login, Elite, athlete 120
  select count(*) into n_before from documents where status = 'filed';
  for i in 1 .. array_length(cases, 1) loop
    got := null;
    begin
      perform submit_assignment(cases[i][1]::uuid, 'a note', case when cases[i][2] is null then null else 'x.pdf' end, cases[i][4]::int, cases[i][3], cases[i][2]);
      raise exception 'FAIL: submit_assignment accepted case % (%)', i, cases[i][2];
    exception
      when check_violation then got := 'check';
      when insufficient_privilege then got := 'priv';
    end;
    if got is distinct from cases[i][5] then raise exception 'FAIL: submit_assignment case % was refused as %, expected %', i, got, cases[i][5]; end if;
  end loop;
  select count(*) into n_after from documents where status = 'filed';
  if n_after <> n_before then raise exception 'FAIL: refused submissions left % filed documents behind', n_after - n_before; end if;
  select status::text into st from assignments where id = '00000000-0000-0000-0000-0000000a0009';
  if st <> 'assigned' then raise exception 'FAIL: a refused submission moved the row to %', st; end if;
  -- Null id: nothing to find.
  begin
    perform submit_assignment(null, 'a note', null, null, null, null);
    raise exception 'FAIL: submit_assignment accepted a null assignment';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS: submit_assignment refuses another org''s row, another athlete''s, a complete or cancelled one, and every bad path, type and size, leaving no file and no state change';
end $$;

-- submit_assignment, acceptance: with a file, with a note only, and a
-- resubmission after Needs Revision.
do $$
declare r uuid; st text; d uuid; note text; n int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000005');
  r := submit_assignment('00000000-0000-0000-0000-0000000a0002', 'Here is the report card', 'report-card.pdf', 1234, 'application/pdf', '00000000-0000-0000-0000-000000000020/family/req1/report-card.pdf', 'hash-one');
  if r is distinct from '00000000-0000-0000-0000-0000000a0002' then raise exception 'FAIL: submit_assignment returned % instead of the assignment id', r; end if;
  select status::text, document_id, family_note into st, d, note from assignments where id = '00000000-0000-0000-0000-0000000a0002';
  if st <> 'submitted' or d is null or note <> 'Here is the report card' then raise exception 'FAIL: the submitted row is % / % / %', st, d, note; end if;

  -- A note only, whitespace trimmed, no file.
  perform submit_assignment('00000000-0000-0000-0000-0000000a0004', '  confirmed  ', null, null, null, null);
  select status::text, document_id, family_note into st, d, note from assignments where id = '00000000-0000-0000-0000-0000000a0004';
  if st <> 'submitted' or d is not null or note <> 'confirmed' then raise exception 'FAIL: the note-only row is % / % / %', st, d, note; end if;

  -- Sent back, then resubmitted with a new file; the reviewer's comment stays.
  perform submit_assignment('00000000-0000-0000-0000-0000000a0008', null, 'page-two.pdf', 900, 'application/pdf', '00000000-0000-0000-0000-000000000020/family/req2/second.pdf');
  select status::text, document_id, reviewer_comment into st, d, note from assignments where id = '00000000-0000-0000-0000-0000000a0008';
  if st <> 'submitted' or d is null or note <> 'Please redo page two' then raise exception 'FAIL: the resubmitted row is % / % / %', st, d, note; end if;

  -- Once submitted, it is not open again from the family's side.
  begin
    perform submit_assignment('00000000-0000-0000-0000-0000000a0002', 'again', null, null, null, null);
    raise exception 'FAIL: a submitted assignment was submitted twice';
  exception when check_violation then null;
  end;
  -- A file already filed cannot be filed again on another row.
  begin
    perform submit_assignment('00000000-0000-0000-0000-0000000a0009', null, 'report-card.pdf', 1234, 'application/pdf', '00000000-0000-0000-0000-000000000020/family/req1/report-card.pdf');
    raise exception 'FAIL: a filed file was filed twice';
  exception when check_violation then null;
  end;
  -- After it: its own rows read back as submitted, and it still writes nothing directly.
  select count(*) into n from assignments where athlete_id = '00000000-0000-0000-0000-000000000120' and status = 'submitted';
  -- Its three, and the one seeded as already submitted.
  if n <> 4 then raise exception 'FAIL: the Athlete login reads % submitted rows, expected 4', n; end if;
  update assignments set status = 'assigned' where id = '00000000-0000-0000-0000-0000000a0002';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Athlete login reopened its own submitted assignment directly'; end if;
  perform set_test_user(null);
  raise notice 'PASS: submit_assignment moves an assigned or needs_revision row to submitted for its own athlete''s login, with a file, with a note, or resubmitted';
end $$;

-- What it wrote, as the superuser: a filed document per file, never
-- read by a model, and one log line per submission in a fixed template
-- that carries no note, no title and no name.
reset role;
do $$
declare n int; d uuid; linked uuid;
begin
  select count(*) into n from documents where athlete_id = '00000000-0000-0000-0000-000000000120' and status = 'filed';
  if n <> 2 then raise exception 'FAIL: % filed documents on the athlete, expected 2', n; end if;
  select count(*) into n from documents where athlete_id = '00000000-0000-0000-0000-000000000120' and status = 'filed'
    and org_id = '00000000-0000-0000-0000-000000000020' and source_role = 'parent' and read_by is null and route is null and category is null
    and array_length(storage_paths, 1) = 1 and storage_paths[1] like '00000000-0000-0000-0000-000000000020/family/%';
  if n <> 2 then raise exception 'FAIL: only % of 2 filed documents have the parent source, no reading and one family path', n; end if;
  select id into d from documents where content_hash = 'hash-one' and file_name = 'report-card.pdf' and file_size = 1234 and media_type = 'application/pdf';
  select document_id into linked from assignments where id = '00000000-0000-0000-0000-0000000a0002';
  if d is null or d is distinct from linked then raise exception 'FAIL: the assignment links % but the filed document is %', linked, d; end if;

  select count(*) into n from activity_log where action = 'assignment_submitted' and subject_type = 'assignment' and actor_id = '00000000-0000-0000-0000-000000000005'
    and athlete_id = '00000000-0000-0000-0000-000000000120' and org_id = '00000000-0000-0000-0000-000000000020';
  if n <> 3 then raise exception 'FAIL: % assignment_submitted log rows, expected 3', n; end if;
  select count(*) into n from activity_log where summary = 'Submitted the upload assignment' and subject_id in ('00000000-0000-0000-0000-0000000a0002', '00000000-0000-0000-0000-0000000a0008');
  if n <> 2 then raise exception 'FAIL: % upload log lines carry the template, expected 2', n; end if;
  select count(*) into n from activity_log where summary = 'Submitted the confirmation assignment' and subject_id = '00000000-0000-0000-0000-0000000a0004';
  if n <> 1 then raise exception 'FAIL: % confirmation log lines carry the template, expected 1', n; end if;
  select count(*) into n from activity_log where action = 'assignment_submitted' and (summary ilike '%report card%' or summary ilike '%confirmed%' or summary ilike '%page two%' or summary ilike '%Elite%');
  if n <> 0 then raise exception 'FAIL: % log lines carry a note, a comment, a title or a name', n; end if;
  -- The line's writer takes only the assignment's id, and writes literals.
  if exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname = 'private' and p.proname = 'log_assignment_submitted' and (pg_get_function_arguments(p.oid) ~* 'text' or p.prosrc ~* 'summary\s*:=' or p.prosrc ~ '\|\|')) then
    raise exception 'FAIL: log_assignment_submitted takes text or builds its line from a value';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname = 'public' and p.proname = 'submit_assignment' and (p.prosrc ~* 'insert\s+into\s+(public\.)?activity_log' or p.prosrc ~* 'summary')) then
    raise exception 'FAIL: submit_assignment writes the log line itself instead of through the helper';
  end if;
  if has_function_privilege('authenticated', 'private.log_assignment_submitted(uuid)', 'execute') or has_function_privilege('anon', 'private.log_assignment_submitted(uuid)', 'execute') then
    raise exception 'FAIL: a signed-in or anon caller can execute the log helper directly';
  end if;
  raise notice 'PASS: a submission files one parent document per file, never read, and logs one fixed line with no note and no title';
end $$;

-- After it, as the Athlete login: the filed document is its athlete's to
-- see and not to change, the log is closed, and the bucket shows only its
-- own athlete's files (0077). The athlete's own objects are listed first,
-- as the superuser, because the login cannot read documents rows.
drop table if exists rls_own_objects;
create table rls_own_objects as
  select o.name from storage.objects o
  where o.bucket_id = 'documents'
    and exists (select 1 from documents d where o.name = any (d.storage_paths) and coalesce(d.athlete_id, d.linked_athlete_id, d.subject_athlete_id) = '00000000-0000-0000-0000-000000000120');
grant select on rls_own_objects to app_user;
set role app_user;
do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000005');
  select count(*) into n from family_documents('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120') where status = 'filed';
  if n <> 2 then raise exception 'FAIL: an Athlete login reads % filed documents, expected its 2', n; end if;
  update documents set status = 'applied' where status = 'filed';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Athlete login changed % filed documents', n; end if;
  delete from documents where status = 'filed';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Athlete login deleted % filed documents', n; end if;
  begin
    insert into documents (org_id, athlete_id, file_name, file_size, media_type, source_role, status) values
      ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'direct.pdf', 10, 'application/pdf', 'parent', 'filed');
    raise exception 'FAIL: an Athlete login inserted a document row directly';
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from activity_log;
  if n <> 0 then raise exception 'FAIL: an Athlete login read % log rows after submitting', n; end if;
  -- Since 0077 (Punch 85, Dave: an athlete's data is visible only to the
  -- athlete, the advisor and Dave) the login reads its own athlete's
  -- files in the bucket, and nothing else.
  select count(*) into n from storage.objects o where o.bucket_id = 'documents'
    and o.name not in (select name from rls_own_objects);
  if n <> 0 then raise exception 'FAIL: an Athlete login read % bucket objects that are not its own athlete''s', n; end if;

  -- The other Elite athlete's filed document is not this login's.
  select count(*) into n from family_documents('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000121');
  if n <> 0 then raise exception 'FAIL: an Athlete login read another athlete''s filed document'; end if;

  -- Elite's Admin reads the filed documents and the log lines; Bridge's Admin neither.
  perform set_test_user('00000000-0000-0000-0000-000000000002');
  select count(*) into n from documents where status = 'filed' and athlete_id = '00000000-0000-0000-0000-000000000120';
  if n <> 2 then raise exception 'FAIL: Elite''s Admin read % filed documents, expected 2', n; end if;
  select count(*) into n from activity_log where action = 'assignment_submitted';
  if n <> 3 then raise exception 'FAIL: Elite''s Admin read % submission log lines, expected 3', n; end if;
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  select count(*) into n from documents where status = 'filed';
  if n <> 0 then raise exception 'FAIL: Bridge''s Admin read % of Elite''s filed documents', n; end if;
  select count(*) into n from activity_log where action = 'assignment_submitted';
  if n <> 0 then raise exception 'FAIL: Bridge''s Admin read % of Elite''s submission log lines', n; end if;

  -- The Viewer reads none of it.
  perform set_test_user('00000000-0000-0000-0000-000000000006');
  select count(*) into n from assignments;
  if n <> 0 then raise exception 'FAIL: a Viewer read % assignments after a submission', n; end if;
  select count(*) into n from documents where status = 'filed';
  if n <> 0 then raise exception 'FAIL: a Viewer read % filed documents', n; end if;
  perform set_test_user(null);
  raise notice 'PASS: the filed document is read by the athlete''s login and its Admins only; the log and the bucket stay closed to the family';
end $$;
reset role;
drop table if exists rls_own_objects;
set role app_user;

-- Everyone else is refused the function: another org's Admin, a Viewer, a
-- user in no org, and a signed-out caller. Nothing changes.
do $$
declare who uuid; target uuid; n int; st text;
begin
  foreach who in array array['00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000007']::uuid[] loop
    perform set_test_user(who);
    foreach target in array array['00000000-0000-0000-0000-0000000a0009', '00000000-0000-0000-0000-0000000a0001']::uuid[] loop
      begin
        perform submit_assignment(target, 'not mine', null, null, null, null);
        raise exception 'FAIL: % submitted %', who, target;
      exception when insufficient_privilege then null;
      end;
    end loop;
  end loop;
  perform set_test_user(null);
  begin
    perform submit_assignment('00000000-0000-0000-0000-0000000a0009', 'signed out', null, null, null, null);
    raise exception 'FAIL: a signed-out caller submitted an assignment';
  exception when insufficient_privilege then null;
  end;
  reset role;
  select count(*) into n from assignments where id in ('00000000-0000-0000-0000-0000000a0009', '00000000-0000-0000-0000-0000000a0001') and status = 'assigned';
  if n <> 2 then raise exception 'FAIL: a refused caller moved an assignment (% of 2 still assigned)', n; end if;
  select count(*) into n from activity_log where action = 'assignment_submitted';
  if n <> 3 then raise exception 'FAIL: a refused caller left a log line (% total)', n; end if;
  raise notice 'PASS: another org''s Admin, a Viewer, a user in no org and a signed-out caller cannot submit an assignment, and nothing changes';
end $$;

-- The anon role itself, not only its grants.
reset role;
set role anon;
do $$
declare n int;
begin
  begin
    perform submit_assignment('00000000-0000-0000-0000-0000000a0009', 'anon', null, null, null, null);
    raise exception 'FAIL: anon executed submit_assignment';
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from assignments;
    raise exception 'FAIL: anon read assignments';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into assignments (org_id, athlete_id, title) values ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Anon Made This');
    raise exception 'FAIL: anon inserted an assignment';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS: anon can neither call submit_assignment nor touch assignments';
end $$;
reset role;

-- A link is only as alive as the membership, and a removed athlete is
-- not submittable. user5 is linked to the removed athlete 122 here.
insert into athlete_guardians (org_id, athlete_id, user_id, relationship) values
  ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000122', '00000000-0000-0000-0000-000000000005', 'parent');
set role app_user;
do $$
begin
  perform set_test_user('00000000-0000-0000-0000-000000000005');
  begin
    perform submit_assignment('00000000-0000-0000-0000-0000000a000a', 'removed athlete', null, null, null, null);
    raise exception 'FAIL: an Athlete login submitted for a removed athlete';
  exception when insufficient_privilege then null;
  end;
  perform set_test_user(null);
  raise notice 'PASS: submit_assignment refuses an athlete who has been removed';
end $$;
reset role;
delete from org_members where user_id = '00000000-0000-0000-0000-000000000005' and org_id = '00000000-0000-0000-0000-000000000020';
set role app_user;
do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000005');
  select count(*) into n from assignments;
  if n <> 0 then raise exception 'FAIL: a login whose family membership was removed still read % assignments', n; end if;
  begin
    perform submit_assignment('00000000-0000-0000-0000-0000000a0009', 'membership gone', null, null, null, null);
    raise exception 'FAIL: a login whose family membership was removed submitted an assignment';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name, owner) values ('documents', '00000000-0000-0000-0000-000000000020/family/y/f.pdf', '00000000-0000-0000-0000-000000000005');
    raise exception 'FAIL: a login whose family membership was removed wrote to the family folder';
  exception when insufficient_privilege then null;
  end;
  perform set_test_user(null);
  raise notice 'PASS: removing the family membership closes assignments, the function and the family folder together';
end $$;
reset role;

\echo 'ALL 0046 ASSERTIONS PASSED'

-- ═══ Migration 0048: the document vault ═══════════════════════════════
-- Originals are permanent, a row never points at a missing file, the
-- lifecycle moves only along seven paths, the original record never
-- changes, and visibility is exactly what it was. Its own orgs and
-- users, so nothing above can reach into it. Each assertion is planted
-- to fail: scripts/run_rls_test.sh is run with the rule removed from
-- the migration and the named FAIL appears (see docs/PLAN_DOCAI_PIECE1.md).
reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000480a1', 'vault-owner@v.example'),
  ('00000000-0000-0000-0000-0000000480a2', 'vault-staff@v.example'),
  ('00000000-0000-0000-0000-0000000480a3', 'vault-viewer@v.example'),
  ('00000000-0000-0000-0000-0000000480a4', 'vault-family@v.example'),
  ('00000000-0000-0000-0000-0000000480a5', 'vault-other@v.example');
insert into users (id, email, full_name) values
  ('00000000-0000-0000-0000-0000000480a1', 'vault-owner@v.example', 'Vault Owner'),
  ('00000000-0000-0000-0000-0000000480a2', 'vault-staff@v.example', 'Vault Staff'),
  ('00000000-0000-0000-0000-0000000480a3', 'vault-viewer@v.example', 'Vault Viewer'),
  ('00000000-0000-0000-0000-0000000480a4', 'vault-family@v.example', 'Vault Family'),
  ('00000000-0000-0000-0000-0000000480a5', 'vault-other@v.example', 'Vault Other')
on conflict (id) do update set full_name = excluded.full_name;
insert into orgs (id, name, slug) values
  ('00000000-0000-0000-0000-000000048010', 'Vault Org', 'vault-org'),
  ('00000000-0000-0000-0000-000000048020', 'Vault Other Org', 'vault-other-org');
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-0000000480a1', '00000000-0000-0000-0000-000000048010', 'owner'),
  ('00000000-0000-0000-0000-0000000480a2', '00000000-0000-0000-0000-000000048010', 'staff'),
  ('00000000-0000-0000-0000-0000000480a3', '00000000-0000-0000-0000-000000048010', 'member'),
  ('00000000-0000-0000-0000-0000000480a4', '00000000-0000-0000-0000-000000048010', 'family'),
  ('00000000-0000-0000-0000-0000000480a5', '00000000-0000-0000-0000-000000048020', 'owner');
insert into athletes (id, org_id, recruit_type, name, sport) values
  ('00000000-0000-0000-0000-000000048110', '00000000-0000-0000-0000-000000048010', 'hs', 'Vault Athlete One', 'baseball'),
  ('00000000-0000-0000-0000-000000048111', '00000000-0000-0000-0000-000000048010', 'hs', 'Vault Athlete Two', 'baseball');
insert into athlete_guardians (org_id, athlete_id, user_id, relationship) values
  ('00000000-0000-0000-0000-000000048010', '00000000-0000-0000-0000-000000048110', '00000000-0000-0000-0000-0000000480a4', 'parent');
-- Files that exist in storage (seeded as superuser, which bypasses RLS).
insert into storage.objects (bucket_id, name) values
  ('documents', '00000000-0000-0000-0000-000000048010/req1/1-one.pdf'),
  ('documents', '00000000-0000-0000-0000-000000048010/req2/1-two.pdf'),
  ('documents', '00000000-0000-0000-0000-000000048010/req3/1-keep.pdf');

create or replace function pg_temp.try_move(doc uuid, target doc_lifecycle) returns boolean
language plpgsql as $$
declare n int;
begin
  update documents set lifecycle = target where id = doc;
  get diagnostics n = row_count;
  return n = 1;
exception when check_violation then
  return false;
end $$;

-- 1. A row cannot point at a missing file, and a new row starts clean.
set role app_user;
do $$
declare s text; n int;
begin
  perform set_test_user('00000000-0000-0000-0000-0000000480a1');
  begin
    insert into documents (org_id, file_name, file_size, media_type, source_role, lifecycle, storage_paths, original_paths)
    values ('00000000-0000-0000-0000-000000048010', 'ghost.pdf', 10, 'application/pdf', 'coordinator', 'uploaded',
            array['00000000-0000-0000-0000-000000048010/req1/ghost.pdf'], array['00000000-0000-0000-0000-000000048010/req1/ghost.pdf']);
    raise exception 'FAIL: a document row was created pointing at a file that is not in storage';
  exception when foreign_key_violation then null;
  end;
  foreach s in array array['ready', 'archived', 'processing'] loop
    begin
      execute format($f$insert into documents (org_id, file_name, file_size, media_type, source_role, lifecycle, storage_paths, original_paths)
        values ('00000000-0000-0000-0000-000000048010', 'early.pdf', 10, 'application/pdf', 'coordinator', %L, array['00000000-0000-0000-0000-000000048010/req1/1-one.pdf'], array['00000000-0000-0000-0000-000000048010/req1/1-one.pdf'])$f$, s);
      raise exception 'FAIL: a document row was created already %', s;
    exception when check_violation then null;
    end;
  end loop;
  insert into documents (id, org_id, athlete_id, file_name, file_size, media_type, format, source_role, lifecycle, uploaded_by, content_hash, storage_paths, original_paths) values
    ('00000000-0000-0000-0000-0000000480c1', '00000000-0000-0000-0000-000000048010', '00000000-0000-0000-0000-000000048110', 'one.pdf', 100, 'application/pdf', 'pdf', 'coordinator', 'uploaded', '00000000-0000-0000-0000-0000000480a1', 'hash-one',
     array['00000000-0000-0000-0000-000000048010/req1/1-one.pdf'], array['00000000-0000-0000-0000-000000048010/req1/1-one.pdf']),
    ('00000000-0000-0000-0000-0000000480c2', '00000000-0000-0000-0000-000000048010', '00000000-0000-0000-0000-000000048111', 'two.pdf', 100, 'application/pdf', 'pdf', 'coordinator', 'uploaded', '00000000-0000-0000-0000-0000000480a1', 'hash-two',
     array['00000000-0000-0000-0000-000000048010/req2/1-two.pdf'], array['00000000-0000-0000-0000-000000048010/req2/1-two.pdf']);
  select count(*) into n from documents where org_id = '00000000-0000-0000-0000-000000048010';
  if n <> 2 then raise exception 'FAIL: expected the two vault documents, found %', n; end if;
  perform set_test_user(null);
  raise notice 'PASS: no document row without its file, and a new row starts as Uploaded';
end $$;
reset role;

-- 2. The original file record never changes.
set role app_user;
do $$
declare stmt text;
begin
  perform set_test_user('00000000-0000-0000-0000-0000000480a1');
  foreach stmt in array array[
    $s$file_name = 'renamed.pdf'$s$,
    $s$file_size = 99999$s$,
    $s$media_type = 'text/plain'$s$,
    $s$format = 'txt'$s$,
    $s$content_hash = 'tampered'$s$,
    $s$storage_paths = array['00000000-0000-0000-0000-000000048010/req2/1-two.pdf']$s$,
    $s$original_paths = array['00000000-0000-0000-0000-000000048010/req2/1-two.pdf']$s$,
    $s$uploaded_by = '00000000-0000-0000-0000-0000000480a2'$s$,
    $s$created_at = now() - interval '9 days'$s$,
    $s$org_id = '00000000-0000-0000-0000-000000048020'$s$
  ] loop
    begin
      execute 'update documents set ' || stmt || ' where id = ''00000000-0000-0000-0000-0000000480c1''';
      raise exception 'FAIL: the original file record changed (%)', stmt;
    exception when check_violation or insufficient_privilege then null;
    end;
  end loop;
  perform set_test_user(null);
  raise notice 'PASS: name, size, type, format, hash, paths, uploader, time and org never change after upload';
end $$;
reset role;

-- 3. The lifecycle moves only along the seven allowed paths.
set role app_user;
do $$
declare doc uuid := '00000000-0000-0000-0000-0000000480c1'; before_ts timestamptz;
begin
  perform set_test_user('00000000-0000-0000-0000-0000000480a1');
  if pg_temp.try_move(doc, 'ready') then raise exception 'FAIL: Uploaded went straight to Ready'; end if;
  if pg_temp.try_move(doc, 'archived') then raise exception 'FAIL: Uploaded went straight to Archived'; end if;
  if not pg_temp.try_move(doc, 'processing') then raise exception 'FAIL: Uploaded to Processing was refused'; end if;
  if pg_temp.try_move(doc, 'ready') then raise exception 'FAIL: Processing went straight to Ready'; end if;
  if pg_temp.try_move(doc, 'archived') then raise exception 'FAIL: Processing went straight to Archived'; end if;
  select lifecycle_changed_at into before_ts from documents where id = doc;
  perform pg_sleep(0.02);
  if not pg_temp.try_move(doc, 'needs_review') then raise exception 'FAIL: Processing to Needs Review was refused'; end if;
  if (select lifecycle_changed_at from documents where id = doc) <= before_ts then raise exception 'FAIL: the move did not stamp lifecycle_changed_at'; end if;
  if pg_temp.try_move(doc, 'uploaded') then raise exception 'FAIL: Needs Review went back to Uploaded'; end if;
  -- Read Again (0055): Needs Review back to Processing, and back.
  if not pg_temp.try_move(doc, 'processing') then raise exception 'FAIL: Needs Review to Processing (Read Again) was refused'; end if;
  if not pg_temp.try_move(doc, 'needs_review') then raise exception 'FAIL: Processing to Needs Review was refused'; end if;
  if not pg_temp.try_move(doc, 'ready') then raise exception 'FAIL: Needs Review to Ready was refused'; end if;
  -- The undo for Mark Ready (0055), then Ready again.
  if not pg_temp.try_move(doc, 'needs_review') then raise exception 'FAIL: Ready back to Needs Review was refused'; end if;
  if not pg_temp.try_move(doc, 'ready') then raise exception 'FAIL: Needs Review to Ready was refused the second time'; end if;
  if pg_temp.try_move(doc, 'processing') then raise exception 'FAIL: Ready went to Processing'; end if;
  if not pg_temp.try_move(doc, 'archived') then raise exception 'FAIL: Ready to Archived was refused'; end if;
  if pg_temp.try_move(doc, 'ready') then raise exception 'FAIL: Archived went straight to Ready'; end if;
  if pg_temp.try_move(doc, 'uploaded') then raise exception 'FAIL: Archived went back to Uploaded'; end if;
  if not pg_temp.try_move(doc, 'needs_review') then raise exception 'FAIL: Archived to Needs Review (Unarchive) was refused'; end if;
  if not pg_temp.try_move(doc, 'archived') then raise exception 'FAIL: Needs Review to Archived was refused'; end if;
  perform set_test_user(null);
  raise notice 'PASS: the lifecycle moves only along the allowed paths';
end $$;
reset role;

-- 4. Nobody signed in can delete a document or an original file.
set role app_user;
do $$
declare n int; owner_uid text;
begin
  foreach owner_uid in array array['00000000-0000-0000-0000-0000000480a1', '00000000-0000-0000-0000-0000000480a2', '00000000-0000-0000-0000-0000000480a5'] loop
    perform set_test_user(owner_uid::uuid);
    with d as (delete from documents where id in ('00000000-0000-0000-0000-0000000480c1', '00000000-0000-0000-0000-0000000480c2') returning 1) select count(*) into n from d;
    if n <> 0 then raise exception 'FAIL: % deleted % document rows', owner_uid, n; end if;
    with d as (delete from storage.objects where bucket_id = 'documents' and name like '00000000-0000-0000-0000-000000048010/%' returning 1) select count(*) into n from d;
    if n <> 0 then raise exception 'FAIL: % deleted % stored originals', owner_uid, n; end if;
  end loop;
  perform set_test_user(null);
  raise notice 'PASS: no one signed in deletes a document row or an original file';
end $$;
reset role;
do $$
declare n int;
begin
  select count(*) into n from documents where org_id = '00000000-0000-0000-0000-000000048010';
  if n <> 2 then raise exception 'FAIL: the vault documents were deleted (% left of 2)', n; end if;
  select count(*) into n from storage.objects where bucket_id = 'documents' and name like '00000000-0000-0000-0000-000000048010/req%';
  if n <> 3 then raise exception 'FAIL: stored originals were deleted (% left of 3)', n; end if;
end $$;

-- 5. Visibility is exactly what it was.
update documents set lifecycle = 'needs_review' where id = '00000000-0000-0000-0000-0000000480c1';
set role app_user;
do $$
declare n int; rows_changed int;
begin
  perform set_test_user('00000000-0000-0000-0000-0000000480a3');
  select count(*) into n from documents;
  if n <> 0 then raise exception 'FAIL: a Viewer (the board) read % documents', n; end if;
  begin
    update documents set lifecycle = 'ready' where id = '00000000-0000-0000-0000-0000000480c1';
    get diagnostics rows_changed = row_count;
    if rows_changed <> 0 then raise exception 'FAIL: a Viewer changed a document''s state'; end if;
  exception when check_violation or insufficient_privilege then null;
  end;
  perform set_test_user(null);
  select count(*) into n from documents;
  if n <> 0 then raise exception 'FAIL: a signed-out client read % documents', n; end if;
  perform set_test_user('00000000-0000-0000-0000-0000000480a5');
  select count(*) into n from documents where org_id = '00000000-0000-0000-0000-000000048010';
  if n <> 0 then raise exception 'FAIL: another org''s owner read % of this org''s documents', n; end if;
  update documents set lifecycle = 'ready' where id = '00000000-0000-0000-0000-0000000480c1';
  get diagnostics rows_changed = row_count;
  if rows_changed <> 0 then raise exception 'FAIL: another org''s owner changed this org''s document'; end if;
  perform set_test_user('00000000-0000-0000-0000-0000000480a4');
  select count(*) into n from family_documents('00000000-0000-0000-0000-000000048010', '00000000-0000-0000-0000-000000048110');
  if n <> 1 then raise exception 'FAIL: the family read % documents, expected only its own athlete''s 1', n; end if;
  if not exists (select 1 from family_documents('00000000-0000-0000-0000-000000048010', '00000000-0000-0000-0000-000000048110') f where f.id = '00000000-0000-0000-0000-0000000480c1') then raise exception 'FAIL: the family cannot read its own athlete''s document'; end if;
  update documents set lifecycle = 'ready' where id = '00000000-0000-0000-0000-0000000480c1';
  get diagnostics rows_changed = row_count;
  if rows_changed <> 0 then raise exception 'FAIL: the family changed a document''s state'; end if;
  begin
    insert into documents (org_id, athlete_id, file_name, file_size, media_type, source_role, storage_paths, original_paths)
    values ('00000000-0000-0000-0000-000000048010', '00000000-0000-0000-0000-000000048110', 'f.pdf', 1, 'application/pdf', 'parent',
            array['00000000-0000-0000-0000-000000048010/req3/1-keep.pdf'], array['00000000-0000-0000-0000-000000048010/req3/1-keep.pdf']);
    raise exception 'FAIL: the family inserted a document row directly';
  exception when insufficient_privilege then null;
  end;
  perform set_test_user(null);
  raise notice 'PASS: Viewer, signed-out and other-org callers read and change nothing; the family reads only its own athlete''s document and changes nothing';
end $$;
reset role;

-- 6. The Athlete login's folder keeps taking PDF, JPG and PNG only.
set role app_user;
do $$
declare bad text;
begin
  perform set_test_user('00000000-0000-0000-0000-0000000480a4');
  insert into storage.objects (bucket_id, name, owner) values
    ('documents', '00000000-0000-0000-0000-000000048010/family/00000000-0000-0000-0000-000000048110_x/ok.pdf', '00000000-0000-0000-0000-0000000480a4'),
    ('documents', '00000000-0000-0000-0000-000000048010/family/00000000-0000-0000-0000-000000048110_x/PHOTO.JPEG', '00000000-0000-0000-0000-0000000480a4'),
    ('documents', '00000000-0000-0000-0000-000000048010/family/00000000-0000-0000-0000-000000048110_x/scan.png', '00000000-0000-0000-0000-0000000480a4');
  foreach bad in array array['bad.docx', 'sheet.xlsx', 'list.csv', 'note.txt', 'run.exe', 'pdf', 'x.pdf.exe'] loop
    begin
      insert into storage.objects (bucket_id, name, owner) values ('documents', '00000000-0000-0000-0000-000000048010/family/00000000-0000-0000-0000-000000048110_x/' || bad, '00000000-0000-0000-0000-0000000480a4');
      raise exception 'FAIL: the family folder took %', bad;
    exception when insufficient_privilege then null;
    end;
  end loop;
  perform set_test_user(null);
  raise notice 'PASS: the Athlete login''s folder takes PDF, JPG and PNG and nothing else';
end $$;
reset role;

-- 7. The bucket: nine media types for the seven formats, 10 MB.
do $$
declare types text[]; lim bigint;
begin
  select allowed_mime_types, file_size_limit into types, lim from storage.buckets where id = 'documents';
  if lim is distinct from 10485760 then raise exception 'FAIL: the bucket limit is %, expected 10485760', lim; end if;
  if cardinality(types) <> 9 then raise exception 'FAIL: the bucket lists % types, expected 9', cardinality(types); end if;
  if types && array['image/gif', 'image/webp'] then raise exception 'FAIL: the bucket still lists GIF or WebP'; end if;
  if not types @> array['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                        'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                        'text/csv', 'text/plain', 'image/jpeg', 'image/png'] then
    raise exception 'FAIL: the bucket is missing one of the seven formats'' types';
  end if;
  raise notice 'PASS: the bucket lists the seven formats'' nine types and keeps its 10 MB limit';
end $$;

-- 8. The activity log can say what happened to a document.
do $$
declare n int;
begin
  select count(*) into n from pg_enum where enumtypid = 'activity_action'::regtype
    and enumlabel in ('document_reading', 'document_needs_review', 'document_ready', 'document_archived', 'document_unarchived');
  if n <> 5 then raise exception 'FAIL: % of 5 new activity actions exist', n; end if;
  raise notice 'PASS: the five new document activity actions exist';
end $$;

-- Clean up this block's own rows (superuser: the org cascade is the
-- service role's, not an app caller's).
delete from storage.objects where bucket_id = 'documents' and name like '00000000-0000-0000-0000-000000048010/%';
delete from orgs where id in ('00000000-0000-0000-0000-000000048010', '00000000-0000-0000-0000-000000048020');
delete from users where id::text like '00000000-0000-0000-0000-0000000480a%';
delete from auth.users where id::text like '00000000-0000-0000-0000-0000000480a%';

\echo 'ALL 0048 ASSERTIONS PASSED'

-- ═══ Migrations 0049 and 0050: member photos, board meetings ═════════
-- Meetings and their materials are Admins only, in their own org; a link
-- never joins across orgs; removing a meeting never removes a document.
-- A photo path has one shape. Planted to fail like the blocks above.
reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000500a1', 'meet-owner@m.example'),
  ('00000000-0000-0000-0000-0000000500a3', 'meet-viewer@m.example'),
  ('00000000-0000-0000-0000-0000000500a4', 'meet-family@m.example'),
  ('00000000-0000-0000-0000-0000000500a5', 'meet-other@m.example');
insert into users (id, email, full_name) values
  ('00000000-0000-0000-0000-0000000500a1', 'meet-owner@m.example', 'Meet Owner'),
  ('00000000-0000-0000-0000-0000000500a3', 'meet-viewer@m.example', 'Meet Viewer'),
  ('00000000-0000-0000-0000-0000000500a4', 'meet-family@m.example', 'Meet Family'),
  ('00000000-0000-0000-0000-0000000500a5', 'meet-other@m.example', 'Meet Other')
on conflict (id) do update set full_name = excluded.full_name;
insert into orgs (id, name, slug) values
  ('00000000-0000-0000-0000-000000050010', 'Meet Org', 'meet-org'),
  ('00000000-0000-0000-0000-000000050020', 'Meet Other Org', 'meet-other-org');
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-0000000500a1', '00000000-0000-0000-0000-000000050010', 'owner'),
  ('00000000-0000-0000-0000-0000000500a3', '00000000-0000-0000-0000-000000050010', 'member'),
  ('00000000-0000-0000-0000-0000000500a4', '00000000-0000-0000-0000-000000050010', 'family'),
  ('00000000-0000-0000-0000-0000000500a5', '00000000-0000-0000-0000-000000050020', 'owner');
insert into boards (id, org_id, name, kind) values
  ('00000000-0000-0000-0000-000000050030', '00000000-0000-0000-0000-000000050010', 'Meet Board', 'executive'),
  ('00000000-0000-0000-0000-000000050031', '00000000-0000-0000-0000-000000050020', 'Other Board', 'executive');
insert into storage.objects (bucket_id, name) values
  ('documents', '00000000-0000-0000-0000-000000050010/req1/1-agenda.pdf'),
  ('documents', '00000000-0000-0000-0000-000000050020/req1/1-theirs.pdf');
insert into documents (id, org_id, file_name, file_size, media_type, source_role, lifecycle, storage_paths, original_paths) values
  ('00000000-0000-0000-0000-000000050040', '00000000-0000-0000-0000-000000050010', 'agenda.pdf', 10, 'application/pdf', 'coordinator', 'needs_review',
   array['00000000-0000-0000-0000-000000050010/req1/1-agenda.pdf'], array['00000000-0000-0000-0000-000000050010/req1/1-agenda.pdf']),
  ('00000000-0000-0000-0000-000000050041', '00000000-0000-0000-0000-000000050020', 'theirs.pdf', 10, 'application/pdf', 'coordinator', 'needs_review',
   array['00000000-0000-0000-0000-000000050020/req1/1-theirs.pdf'], array['00000000-0000-0000-0000-000000050020/req1/1-theirs.pdf']);

set role app_user;
-- 1. An Admin makes a meeting and attaches this org's document.
do $$
begin
  perform set_test_user('00000000-0000-0000-0000-0000000500a1');
  insert into board_meetings (id, org_id, board_id, title, meets_on) values
    ('00000000-0000-0000-0000-000000050050', '00000000-0000-0000-0000-000000050010', '00000000-0000-0000-0000-000000050030', 'October Meeting', '2026-10-20');
  insert into board_meeting_documents (meeting_id, document_id, org_id) values
    ('00000000-0000-0000-0000-000000050050', '00000000-0000-0000-0000-000000050040', '00000000-0000-0000-0000-000000050010');
  if (select count(*) from board_meeting_documents where meeting_id = '00000000-0000-0000-0000-000000050050') <> 1 then
    raise exception 'FAIL: the Admin could not attach a document to a meeting';
  end if;
  raise notice 'PASS: an Admin makes a meeting and attaches a document';
end $$;

-- 2. No link across orgs, no meeting on another org's board.
do $$
begin
  perform set_test_user('00000000-0000-0000-0000-0000000500a1');
  begin
    insert into board_meeting_documents (meeting_id, document_id, org_id) values
      ('00000000-0000-0000-0000-000000050050', '00000000-0000-0000-0000-000000050041', '00000000-0000-0000-0000-000000050010');
    raise exception 'FAIL: a meeting was linked to another org''s document';
  exception when check_violation then null;
  end;
  begin
    insert into board_meetings (org_id, board_id, title, meets_on) values
      ('00000000-0000-0000-0000-000000050010', '00000000-0000-0000-0000-000000050031', 'Wrong Board', '2026-10-21');
    raise exception 'FAIL: a meeting was put on another org''s board';
  exception when check_violation then null;
  end;
  raise notice 'PASS: no meeting link or board reaches across orgs';
end $$;

-- 3. Viewer, family, signed out and another org's Admin read nothing and write nothing.
do $$
declare who uuid; n int;
begin
  foreach who in array array['00000000-0000-0000-0000-0000000500a3', '00000000-0000-0000-0000-0000000500a4', '00000000-0000-0000-0000-0000000500a5']::uuid[] loop
    perform set_test_user(who);
    select count(*) into n from board_meetings where org_id = '00000000-0000-0000-0000-000000050010';
    if n <> 0 then raise exception 'FAIL: % read % meetings of an org they are not an Admin of', who, n; end if;
    select count(*) into n from board_meeting_documents where org_id = '00000000-0000-0000-0000-000000050010';
    if n <> 0 then raise exception 'FAIL: % read % meeting materials', who, n; end if;
    begin
      insert into board_meetings (org_id, title, meets_on) values ('00000000-0000-0000-0000-000000050010', 'Sneaky', '2026-10-22');
      raise exception 'FAIL: % created a meeting', who;
    exception when insufficient_privilege then null;
    end;
  end loop;
  perform set_test_user(null);
  select count(*) into n from board_meetings;
  if n <> 0 then raise exception 'FAIL: signed out read % meetings', n; end if;
  raise notice 'PASS: only an org''s Admins read or write its meetings';
end $$;

-- 4. Removing a meeting removes its links and never the document; a
-- linked document cannot be removed out from under a meeting.
do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-0000000500a1');
  delete from board_meetings where id = '00000000-0000-0000-0000-000000050050';
  select count(*) into n from board_meeting_documents where meeting_id = '00000000-0000-0000-0000-000000050050';
  if n <> 0 then raise exception 'FAIL: a removed meeting left % links', n; end if;
  select count(*) into n from documents where id = '00000000-0000-0000-0000-000000050040';
  if n <> 1 then raise exception 'FAIL: removing a meeting removed its document'; end if;
  raise notice 'PASS: removing a meeting keeps its documents';
end $$;

-- 5. A photo path has one shape, and the photo bucket is private and small.
reset role;
do $$
declare pub boolean; lim bigint;
begin
  begin
    update org_members set photo_path = '../../etc/passwd'
    where user_id = '00000000-0000-0000-0000-0000000500a1' and org_id = '00000000-0000-0000-0000-000000050010';
    raise exception 'FAIL: a photo path outside the shape was stored';
  exception when check_violation then null;
  end;
  update org_members set photo_path = '00000000-0000-0000-0000-000000050010/00000000-0000-0000-0000-0000000500a1/1.jpg'
  where user_id = '00000000-0000-0000-0000-0000000500a1' and org_id = '00000000-0000-0000-0000-000000050010';
  select public, file_size_limit into pub, lim from storage.buckets where id = 'member-photos';
  if pub is distinct from false then raise exception 'FAIL: the photo bucket is public or missing'; end if;
  if lim is distinct from 1048576 then raise exception 'FAIL: the photo bucket limit is %', lim; end if;
  if exists (select 1 from pg_policies where schemaname = 'storage' and cmd <> 'INSERT' and (coalesce(qual, '') ilike '%member-photos%' or coalesce(with_check, '') ilike '%member-photos%')) then
    raise exception 'FAIL: a storage policy lets someone read, replace or delete a photo';
  end if;
  raise notice 'PASS: photo paths have one shape and the bucket is private and 1 MB, with no read, update or delete policy';
end $$;

-- 6. An Admin adds a photo only under their own org's folder; a Viewer,
-- a family login and another org's Admin cannot; nobody reads one back.
set role app_user;
do $$
declare n int; who uuid;
begin
  perform set_test_user('00000000-0000-0000-0000-0000000500a1');
  insert into storage.objects (bucket_id, name) values ('member-photos', '00000000-0000-0000-0000-000000050010/00000000-0000-0000-0000-0000000500a3/1.jpg');
  begin
    insert into storage.objects (bucket_id, name) values ('member-photos', '00000000-0000-0000-0000-000000050020/00000000-0000-0000-0000-0000000500a5/1.jpg');
    raise exception 'FAIL: an Admin added a photo under another org''s folder';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('member-photos', '00000000-0000-0000-0000-000000050010/00000000-0000-0000-0000-0000000500a3/evil.png');
    raise exception 'FAIL: a photo with another name shape was added';
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from storage.objects where bucket_id = 'member-photos';
  if n <> 0 then raise exception 'FAIL: an Admin read % photo objects directly', n; end if;
  foreach who in array array['00000000-0000-0000-0000-0000000500a3', '00000000-0000-0000-0000-0000000500a4']::uuid[] loop
    perform set_test_user(who);
    begin
      insert into storage.objects (bucket_id, name) values ('member-photos', '00000000-0000-0000-0000-000000050010/00000000-0000-0000-0000-0000000500a1/2.jpg');
      raise exception 'FAIL: % added a photo', who;
    exception when insufficient_privilege then null;
    end;
  end loop;
  raise notice 'PASS: only an org''s Admins add photos, only under its folder, and nobody reads them directly';
end $$;
reset role;
delete from storage.objects where bucket_id = 'member-photos' and name like '00000000-0000-0000-0000-00000005%';
-- 0056 (check-in photos): the same Admin, Viewer and family logins,
-- run here while they exist; 0056 is applied before this file runs.
set role app_user;
do $$
declare n int; who uuid;
begin
  perform set_test_user('00000000-0000-0000-0000-0000000500a1');
  insert into storage.objects (bucket_id, name) values ('checkin-photos', '00000000-0000-0000-0000-000000050010/00000000-0000-0000-0000-0000000500b1/1.jpg');
  begin
    insert into storage.objects (bucket_id, name) values ('checkin-photos', '00000000-0000-0000-0000-000000050020/00000000-0000-0000-0000-0000000500b1/1.jpg');
    raise exception 'FAIL: an Admin added a check-in photo under another org''s folder';
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from storage.objects where bucket_id = 'checkin-photos';
  if n <> 0 then raise exception 'FAIL: an Admin read % check-in photo objects directly', n; end if;
  foreach who in array array['00000000-0000-0000-0000-0000000500a3', '00000000-0000-0000-0000-0000000500a4']::uuid[] loop
    perform set_test_user(who);
    begin
      insert into storage.objects (bucket_id, name) values ('checkin-photos', '00000000-0000-0000-0000-000000050010/00000000-0000-0000-0000-0000000500b1/2.jpg');
      raise exception 'FAIL: % added a check-in photo', who;
    exception when insufficient_privilege then null;
    end;
  end loop;
  raise notice 'PASS: only an org''s Admins add check-in photos, only under its folder';
end $$;
reset role;
delete from storage.objects where bucket_id = 'checkin-photos' and name like '00000000-0000-0000-0000-00000005%';

reset role;
delete from storage.objects where name like '00000000-0000-0000-0000-00000005001%' or name like '00000000-0000-0000-0000-00000005002%';
delete from orgs where id in ('00000000-0000-0000-0000-000000050010', '00000000-0000-0000-0000-000000050020');
delete from users where id::text like '00000000-0000-0000-0000-0000000500a%';
delete from auth.users where id::text like '00000000-0000-0000-0000-0000000500a%';

\echo 'ALL 0049 AND 0050 ASSERTIONS PASSED'

-- ── Migration 0053: a stand-in reading is never applied ─────────────
-- Backend audit F-01. The database refuses 'applied' on a stub reading,
-- for an update, for an insert, and from a session that skips row level
-- security; a real model's reading still applies. Planted to fail: with
-- the trigger dropped, the first refusal below is accepted.
reset role;
insert into orgs (id, name, slug) values ('00000000-0000-0000-0000-000000053010', 'Stub Org', 'stub-org');
insert into storage.objects (bucket_id, name) values
  ('documents', '00000000-0000-0000-0000-000000053010/req1/1-stub.pdf'),
  ('documents', '00000000-0000-0000-0000-000000053010/req1/1-real.pdf'),
  ('documents', '00000000-0000-0000-0000-000000053010/req1/1-new.pdf');
insert into documents (id, org_id, file_name, file_size, media_type, source_role, status, read_by, storage_paths, original_paths) values
  ('00000000-0000-0000-0000-000000053040', '00000000-0000-0000-0000-000000053010', 'stub.pdf', 10, 'application/pdf', 'coordinator', 'pending', 'stub',
   array['00000000-0000-0000-0000-000000053010/req1/1-stub.pdf'], array['00000000-0000-0000-0000-000000053010/req1/1-stub.pdf']),
  ('00000000-0000-0000-0000-000000053041', '00000000-0000-0000-0000-000000053010', 'real.pdf', 10, 'application/pdf', 'coordinator', 'pending', 'claude-model',
   array['00000000-0000-0000-0000-000000053010/req1/1-real.pdf'], array['00000000-0000-0000-0000-000000053010/req1/1-real.pdf']);

do $$
begin
  begin
    update documents set status = 'applied' where id = '00000000-0000-0000-0000-000000053040';
    raise exception 'FAIL 0053: a stub reading was applied by update';
  exception when check_violation then null;
  end;
  begin
    insert into documents (org_id, file_name, file_size, media_type, source_role, status, read_by, storage_paths, original_paths) values
      ('00000000-0000-0000-0000-000000053010', 'new.pdf', 10, 'application/pdf', 'coordinator', 'applied', 'stub',
       array['00000000-0000-0000-0000-000000053010/req1/1-new.pdf'], array['00000000-0000-0000-0000-000000053010/req1/1-new.pdf']);
    raise exception 'FAIL 0053: a stub reading was inserted as applied';
  exception when check_violation then null;
  end;
  update documents set status = 'applied' where id = '00000000-0000-0000-0000-000000053041';
  if (select status::text from documents where id = '00000000-0000-0000-0000-000000053041') <> 'applied' then
    raise exception 'FAIL 0053: a real reading could not be applied';
  end if;
  if (select status::text from documents where id = '00000000-0000-0000-0000-000000053040') <> 'pending' then
    raise exception 'FAIL 0053: the stub reading moved';
  end if;
end $$;

\echo 'ALL 0053 ASSERTIONS PASSED'

-- ── Migration 0054: a file-only type ─────────────────────────────────
-- A document can be filed as one of three types the reader never reads,
-- and nothing else; filing it does not touch the original record.
reset role;
do $$
begin
  update documents set filed_as = 'board_document' where id = '00000000-0000-0000-0000-000000053040';
  if (select filed_as from documents where id = '00000000-0000-0000-0000-000000053040') <> 'board_document' then
    raise exception 'FAIL 0054: filed_as did not save';
  end if;
  begin
    update documents set filed_as = 'bylaws' where id = '00000000-0000-0000-0000-000000053040';
    raise exception 'FAIL 0054: an unknown type was accepted';
  exception when check_violation then null;
  end;
end $$;
\echo 'ALL 0054 ASSERTIONS PASSED'

-- ── Migration 0055: Ready back to Needs Review, and Read Again ────────
reset role;
do $$
begin
  update documents set lifecycle = 'needs_review' where id = '00000000-0000-0000-0000-000000053041' and lifecycle <> 'needs_review';
  update documents set lifecycle = 'ready' where id = '00000000-0000-0000-0000-000000053041';
  update documents set lifecycle = 'needs_review' where id = '00000000-0000-0000-0000-000000053041';
  update documents set lifecycle = 'processing' where id = '00000000-0000-0000-0000-000000053041';
  update documents set lifecycle = 'needs_review' where id = '00000000-0000-0000-0000-000000053041';
  if (select lifecycle::text from documents where id = '00000000-0000-0000-0000-000000053041') <> 'needs_review' then
    raise exception 'FAIL 0055: the new moves did not take';
  end if;
  begin
    update documents set lifecycle = 'ready' where id = '00000000-0000-0000-0000-000000053041';
    update documents set lifecycle = 'processing' where id = '00000000-0000-0000-0000-000000053041';
    raise exception 'FAIL 0055: ready to processing was allowed';
  exception when check_violation then null;
  end;
end $$;
\echo 'ALL 0055 ASSERTIONS PASSED'

-- ═══ Migration 0056: check-in photos ════════════════════════════════
do $$
declare pub boolean; lim bigint;
begin
  if not exists (select 1 from pg_constraint where conname = 'athlete_checkins_photo_path_shape') then
    raise exception 'FAIL: check-in photo paths have no shape check';
  end if;
  select public, file_size_limit into pub, lim from storage.buckets where id = 'checkin-photos';
  if pub is distinct from false then raise exception 'FAIL: the check-in photo bucket is public or missing'; end if;
  if lim is distinct from 1048576 then raise exception 'FAIL: the check-in photo bucket limit is %', lim; end if;
  if exists (select 1 from pg_policies where schemaname = 'storage' and cmd <> 'INSERT' and (coalesce(qual, '') ilike '%checkin-photos%' or coalesce(with_check, '') ilike '%checkin-photos%')) then
    raise exception 'FAIL: a storage policy lets someone read, replace or delete a check-in photo';
  end if;
  raise notice 'PASS: check-in photos are private, 1 MB, one path shape, no read policy';
end $$;

\echo 'ALL 0056 ASSERTIONS PASSED'

-- ═══ Migration 0057: the migration history, Admins only ═════════════
set role app_user;
do $$
declare n int;
begin
  perform set_test_user('00000000-0000-0000-0000-0000000500a1');
  select count(*) into n from public.applied_migrations();
  if n <> 0 then raise exception 'FAIL: a database with no history table answered % rows', n; end if;
  perform set_test_user('00000000-0000-0000-0000-0000000500a4');
  perform * from public.applied_migrations();
  raise notice 'PASS: applied_migrations answers empty where there is no history and runs for a signed-in user';
end $$;
reset role;
do $$
begin
  if has_function_privilege('anon', 'public.applied_migrations()', 'execute') then
    raise exception 'FAIL: a signed-out visitor can call applied_migrations';
  end if;
  if (select prosecdef from pg_proc where proname = 'applied_migrations') is not true then
    raise exception 'FAIL: applied_migrations is not security definer';
  end if;
  raise notice 'PASS: applied_migrations is closed to anon';
end $$;
\echo 'ALL 0057 ASSERTIONS PASSED'

-- ── Migration 0058: a document linked to an athlete ──────────────────
-- A link to an athlete of the document's own org saves; one to another
-- org's athlete is refused; deleting the athlete clears the link, not
-- the document.
reset role;
do $$
declare d uuid;
begin
  insert into documents (org_id, file_name, file_size, media_type, source_role, status)
  values ('00000000-0000-0000-0000-000000000010', 'link.pdf', 10, 'application/pdf', 'coordinator', 'pending')
  returning id into d;
  update documents set linked_athlete_id = '00000000-0000-0000-0000-000000000110' where id = d;
  if (select linked_athlete_id from documents where id = d) is distinct from '00000000-0000-0000-0000-000000000110'::uuid then
    raise exception 'FAIL 0058: the link did not save';
  end if;
  begin
    update documents set linked_athlete_id = '00000000-0000-0000-0000-000000000120' where id = d;
    raise exception 'FAIL 0058: a document was linked to another org''s athlete';
  exception when check_violation then null;
  end;
  begin
    insert into documents (org_id, file_name, file_size, media_type, source_role, status, linked_athlete_id)
    values ('00000000-0000-0000-0000-000000000010', 'x.pdf', 10, 'application/pdf', 'coordinator', 'pending', '00000000-0000-0000-0000-000000000120');
    raise exception 'FAIL 0058: a new document was linked to another org''s athlete';
  exception when check_violation then null;
  end;
  update documents set linked_athlete_id = null where id = d;
  delete from documents where id = d;
  raise notice 'PASS: a document links only to its own org''s athlete, and the link is optional';
end $$;
\echo 'ALL 0058 ASSERTIONS PASSED'

-- ── Migration 0059: Athlete Profile is a reading type ────────────────
reset role;
do $$
declare d uuid;
begin
  insert into documents (org_id, file_name, file_size, media_type, source_role, status, requested_category)
  values ('00000000-0000-0000-0000-000000000010', 'profile.pdf', 10, 'application/pdf', 'coordinator', 'pending', 'athlete_profile')
  returning id into d;
  update documents set category = 'athlete_profile' where id = d;
  delete from documents where id = d;
  raise notice 'PASS: athlete_profile is a document category';
end $$;
\echo 'ALL 0059 ASSERTIONS PASSED'

-- ── Migration 0060: Board Document and Other are reading types ───────
reset role;
do $$
declare d uuid;
begin
  insert into documents (org_id, file_name, file_size, media_type, source_role, status, requested_category)
  values ('00000000-0000-0000-0000-000000000010', 'bylaws.pdf', 10, 'application/pdf', 'coordinator', 'pending', 'board_document')
  returning id into d;
  update documents set category = 'other' where id = d;
  delete from documents where id = d;
  raise notice 'PASS: board_document and other are document categories';
end $$;
\echo 'ALL 0060 ASSERTIONS PASSED'

-- ── Migration 0063: an Athlete login reads columns, not whole rows ───
-- The family clause is off documents, recruiting_targets and
-- target_visits, so the staff-only columns (a reading's candidates,
-- which name other athletes; target and visit notes; the coach's name)
-- are out of reach; the functions return the rest. Staff still read the
-- tables, and the functions return nothing for a stranger.
-- A fresh family login, linked to Bridge Athlete A only (user5 has moved
-- orgs by this point in the file).
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000006301', 'fam63@bridge.example');
insert into users (id, email, full_name) values ('00000000-0000-0000-0000-000000006301', 'fam63@bridge.example', 'Family 63')
on conflict (id) do update set full_name = excluded.full_name;
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-000000006301', '00000000-0000-0000-0000-000000000010', 'family');
insert into athlete_guardians (org_id, athlete_id, user_id, relationship) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000006301', 'parent');
insert into recruiting_targets (id, org_id, athlete_id, school_id, status, notes, coach_name) values
  ('00000000-0000-0000-0000-000000006310', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-000000000130', 'Target', 'staff only', 'Coach X')
on conflict do nothing;
update recruiting_targets set notes = 'staff only', coach_name = 'Coach X' where athlete_id = '00000000-0000-0000-0000-000000000110';
insert into documents (org_id, athlete_id, file_name, file_size, media_type, source_role, status, content_hash) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'a63.pdf', 10, 'application/pdf', 'parent', 'pending', 'hash-63'),
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', 'b63.pdf', 10, 'application/pdf', 'parent', 'pending', 'hash-63b');
set role app_user;
select set_test_user('00000000-0000-0000-0000-000000006301'); -- Bridge FAMILY, athlete A only
do $$
declare n int;
begin
  select count(*) into n from documents;
  if n <> 0 then raise exception 'FAIL: family read % whole document rows, expected 0', n; end if;
  select count(*) into n from recruiting_targets;
  if n <> 0 then raise exception 'FAIL: family read % whole target rows (notes, coach), expected 0', n; end if;
  select count(*) into n from target_visits;
  if n <> 0 then raise exception 'FAIL: family read % whole visit rows (notes), expected 0', n; end if;
  select count(*) into n from family_targets('00000000-0000-0000-0000-000000000010', array['00000000-0000-0000-0000-000000000110']::uuid[]);
  if n < 1 then raise exception 'FAIL: family lost its own athlete''s targets'; end if;
  select count(*) into n from family_targets('00000000-0000-0000-0000-000000000010', array['00000000-0000-0000-0000-000000000111']::uuid[]);
  if n <> 0 then raise exception 'FAIL: family read another athlete''s targets through the function'; end if;
  select count(*) into n from family_documents('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110');
  if n < 1 then raise exception 'FAIL: family lost its own athlete''s documents'; end if;
  select count(*) into n from family_documents('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111');
  if n <> 0 then raise exception 'FAIL: family read another athlete''s documents through the function'; end if;
  select count(*) into n from family_document_twin('00000000-0000-0000-0000-000000000010', 'hash-63');
  if n <> 1 then raise exception 'FAIL: family cannot find its own earlier copy (% rows)', n; end if;
  select count(*) into n from family_document_twin('00000000-0000-0000-0000-000000000010', 'hash-63b');
  if n <> 0 then raise exception 'FAIL: family learned another athlete''s file name through the twin check'; end if;
  raise notice 'PASS: a family login reads its athlete''s targets, visits and documents through the functions and no whole row';
end $$;
do $$
begin
  perform notes from family_targets('00000000-0000-0000-0000-000000000010', array['00000000-0000-0000-0000-000000000110']::uuid[]);
  raise exception 'FAIL: family_targets returns notes';
exception when undefined_column then
  raise notice 'PASS: family_targets has no notes or coach column';
end $$;
do $$
begin
  perform candidates from family_documents('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110');
  raise exception 'FAIL: family_documents returns candidates';
exception when undefined_column then
  raise notice 'PASS: family_documents has no reading columns';
end $$;
select set_test_user('00000000-0000-0000-0000-000000000002'); -- Elite OWNER, a stranger to Bridge
do $$
declare n int;
begin
  select count(*) into n from family_targets('00000000-0000-0000-0000-000000000010', array['00000000-0000-0000-0000-000000000110']::uuid[]);
  if n <> 0 then raise exception 'FAIL: another org''s Admin read % Bridge targets through the function', n; end if;
  select count(*) into n from family_documents('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110');
  if n <> 0 then raise exception 'FAIL: another org''s Admin read % Bridge documents through the function', n; end if;
  raise notice 'PASS: the functions return nothing to a stranger';
end $$;
select set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge OWNER
do $$
declare n int;
begin
  select count(*) into n from recruiting_targets where notes = 'staff only';
  if n < 1 then raise exception 'FAIL: staff lost their own target notes'; end if;
  select count(*) into n from documents where org_id = '00000000-0000-0000-0000-000000000010';
  if n < 2 then raise exception 'FAIL: staff read % Bridge documents, expected at least 2', n; end if;
  raise notice 'PASS: staff still read whole target and document rows';
end $$;
reset role;
do $$
begin
  if has_function_privilege('anon', 'public.family_targets(uuid, uuid[])', 'execute') then raise exception 'FAIL: anon can run family_targets'; end if;
  if has_function_privilege('anon', 'public.family_documents(uuid, uuid)', 'execute') then raise exception 'FAIL: anon can run family_documents'; end if;
  if not has_function_privilege('authenticated', 'public.family_targets(uuid, uuid[])', 'execute') then raise exception 'FAIL: signed-in cannot run family_targets'; end if;
  raise notice 'PASS: the family functions are for the signed in only';
end $$;
\echo 'ALL 0063 ASSERTIONS PASSED'

-- ── Migration 0064: member_giving follows the Fundraising module ─────
-- Elite Squad runs no Fundraising; its own Admin asking for the giving
-- summary gets null, and Bridge's member still gets theirs.
reset role;
update orgs set modules = modules || '{"donor_fundraising": false}'::jsonb where id = '00000000-0000-0000-0000-000000000020';
update orgs set modules = modules || '{"donor_fundraising": true}'::jsonb where id = '00000000-0000-0000-0000-000000000010';
set role app_user;
select set_test_user('00000000-0000-0000-0000-000000000002'); -- Elite OWNER
do $$
begin
  if member_giving('00000000-0000-0000-0000-000000000020') is not null then raise exception 'FAIL: member_giving answered for an org with Fundraising off'; end if;
  raise notice 'PASS: member_giving returns nothing when the org runs no Fundraising';
end $$;
select set_test_user('00000000-0000-0000-0000-000000000003'); -- Bridge MEMBER
do $$
begin
  if member_giving('00000000-0000-0000-0000-000000000010') is null then raise exception 'FAIL: member_giving went quiet for an org with Fundraising on'; end if;
  raise notice 'PASS: member_giving still answers with Fundraising on';
end $$;
reset role;
\echo 'ALL 0064 ASSERTIONS PASSED'

-- ═══ Migration 0066: an Athlete login sends a document ═══════════════
-- family_send_document files a document for the caller's own athlete,
-- outside any assignment: filed, Needs Review, never read, one literal
-- log line. Its own orgs and users. a1 is Org A's Admin (staff only),
-- a2 an Athlete login in Org A linked to athlete 066110 (not to 066111),
-- a3 a Viewer in Org A, a4 an Athlete login in Org B linked to 066210.
--
-- Planted and reverted, each failing where named: the link check dropped
-- from the function (an Athlete login filed a document for an athlete it
-- is not linked to); the owner check dropped (an Athlete login filed a
-- file someone else uploaded); the hash check dropped (the same bytes
-- filed twice); the athlete line dropped from the storage policy (an
-- Athlete login wrote into another athlete's folder); the anon revoke
-- skipped (anon could execute family_send_document).
reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000660a1', 'send-owner@s.example'),
  ('00000000-0000-0000-0000-0000000660a2', 'send-family@s.example'),
  ('00000000-0000-0000-0000-0000000660a3', 'send-viewer@s.example'),
  ('00000000-0000-0000-0000-0000000660a4', 'send-family-b@s.example');
insert into users (id, email, full_name) values
  ('00000000-0000-0000-0000-0000000660a1', 'send-owner@s.example', 'Send Owner'),
  ('00000000-0000-0000-0000-0000000660a2', 'send-family@s.example', 'Send Family'),
  ('00000000-0000-0000-0000-0000000660a3', 'send-viewer@s.example', 'Send Viewer'),
  ('00000000-0000-0000-0000-0000000660a4', 'send-family-b@s.example', 'Send Family B')
on conflict (id) do update set full_name = excluded.full_name;
insert into orgs (id, name, slug) values
  ('00000000-0000-0000-0000-000000066010', 'Send Org A', 'send-org-a'),
  ('00000000-0000-0000-0000-000000066020', 'Send Org B', 'send-org-b');
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-0000000660a1', '00000000-0000-0000-0000-000000066010', 'owner'),
  ('00000000-0000-0000-0000-0000000660a2', '00000000-0000-0000-0000-000000066010', 'family'),
  ('00000000-0000-0000-0000-0000000660a3', '00000000-0000-0000-0000-000000066010', 'member'),
  ('00000000-0000-0000-0000-0000000660a4', '00000000-0000-0000-0000-000000066020', 'family');
insert into athletes (id, org_id, recruit_type, name, sport) values
  ('00000000-0000-0000-0000-000000066110', '00000000-0000-0000-0000-000000066010', 'hs', 'Send Athlete One', 'baseball'),
  ('00000000-0000-0000-0000-000000066111', '00000000-0000-0000-0000-000000066010', 'hs', 'Send Athlete Two', 'baseball'),
  ('00000000-0000-0000-0000-000000066210', '00000000-0000-0000-0000-000000066020', 'hs', 'Send Athlete B', 'baseball');
insert into athlete_guardians (org_id, athlete_id, user_id, relationship) values
  ('00000000-0000-0000-0000-000000066010', '00000000-0000-0000-0000-000000066110', '00000000-0000-0000-0000-0000000660a2', 'parent'),
  ('00000000-0000-0000-0000-000000066020', '00000000-0000-0000-0000-000000066210', '00000000-0000-0000-0000-0000000660a4', 'parent');
-- Objects in the bucket, seeded as the superuser with their owners.
insert into storage.objects (bucket_id, name, owner) values
  ('documents', '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r1/report.pdf', '00000000-0000-0000-0000-0000000660a2'),
  ('documents', '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r2/photo.jpg', '00000000-0000-0000-0000-0000000660a2'),
  ('documents', '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r2/reader-photo.jpg', '00000000-0000-0000-0000-0000000660a2'),
  ('documents', '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r3/same.pdf', '00000000-0000-0000-0000-0000000660a2'),
  ('documents', '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066111_r1/other.pdf', '00000000-0000-0000-0000-0000000660a2'),
  ('documents', '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r4/theirs.pdf', '00000000-0000-0000-0000-0000000660a1'),
  ('documents', '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r5/later.pdf', '00000000-0000-0000-0000-0000000660a2'),
  ('documents', '00000000-0000-0000-0000-000000066010/req_staff/staff.pdf', '00000000-0000-0000-0000-0000000660a2'),
  ('documents', '00000000-0000-0000-0000-000000066020/family/00000000-0000-0000-0000-000000066210_r1/b.pdf', '00000000-0000-0000-0000-0000000660a4');

-- 1. The shape: the function, its grants, the note column.
do $$
begin
  if not exists (select 1 from information_schema.columns where table_name = 'documents' and column_name = 'family_note') then raise exception 'FAIL: documents has no family_note'; end if;
  if has_function_privilege('anon', 'public.family_send_document(uuid, text, int, text, text, text, text, text, text)', 'execute') then raise exception 'FAIL: anon can execute family_send_document'; end if;
  if has_function_privilege('public', 'public.family_send_document(uuid, text, int, text, text, text, text, text, text)', 'execute') then raise exception 'FAIL: family_send_document is still granted to PUBLIC'; end if;
  if not has_function_privilege('authenticated', 'public.family_send_document(uuid, text, int, text, text, text, text, text, text)', 'execute') then raise exception 'FAIL: a signed-in caller cannot execute family_send_document'; end if;
  if has_function_privilege('authenticated', 'private.log_family_document_sent(uuid)', 'execute') then raise exception 'FAIL: a signed-in caller can write the send log line directly'; end if;
  raise notice 'PASS: family_send_document is for the signed in only, its log helper for nobody, and documents carries family_note';
end $$;

-- 2. The linked Athlete login sends for its own athlete: a PDF with a
-- note and a type, then a photo with its reader copy.
set role app_user;
do $$
declare doc uuid; photo uuid; n int;
begin
  perform set_test_user('00000000-0000-0000-0000-0000000660a2');
  doc := family_send_document('00000000-0000-0000-0000-000000066110', 'report.pdf', 1200, 'application/pdf',
    '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r1/report.pdf', 'hash-send-one', '  the fall report  ', 'transcript');
  if doc is null then raise exception 'FAIL: family_send_document returned no id'; end if;
  photo := family_send_document('00000000-0000-0000-0000-000000066110', 'photo.jpg', 900, 'image/jpeg',
    '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r2/photo.jpg', 'hash-send-two', null, null,
    '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r2/reader-photo.jpg');
  -- The family reads its own documents back through family_documents.
  select count(*) into n from family_documents('00000000-0000-0000-0000-000000066010', '00000000-0000-0000-0000-000000066110') f where f.id in (doc, photo) and f.status = 'filed';
  if n <> 2 then raise exception 'FAIL: the family sees % of the 2 documents it sent', n; end if;
  perform set_test_user(null);
  raise notice 'PASS: a linked Athlete login sends a PDF and a photo for its own athlete';
end $$;
reset role;
do $$
declare d record; n int;
begin
  select * into d from documents where file_name = 'report.pdf' and org_id = '00000000-0000-0000-0000-000000066010';
  if d.status <> 'filed' or d.lifecycle <> 'needs_review' or d.source_role <> 'parent' or d.format <> 'pdf' then
    raise exception 'FAIL: a sent document is %/%/%/%, expected filed, needs_review, parent, pdf', d.status, d.lifecycle, d.source_role, d.format;
  end if;
  if d.athlete_id is distinct from '00000000-0000-0000-0000-000000066110' or d.linked_athlete_id is distinct from '00000000-0000-0000-0000-000000066110' then raise exception 'FAIL: a sent document is not on its athlete'; end if;
  if d.uploaded_by is distinct from '00000000-0000-0000-0000-0000000660a2' then raise exception 'FAIL: a sent document is not signed by its sender'; end if;
  if d.family_note is distinct from 'the fall report' then raise exception 'FAIL: the note was kept as %', d.family_note; end if;
  if d.requested_category::text is distinct from 'transcript' then raise exception 'FAIL: the type was kept as %', d.requested_category; end if;
  if d.read_by is not null or d.extracted is not null then raise exception 'FAIL: a sent document carries a reading'; end if;
  if d.content_hash is distinct from 'hash-send-one' then raise exception 'FAIL: the hash was not kept'; end if;
  select * into d from documents where file_name = 'photo.jpg' and org_id = '00000000-0000-0000-0000-000000066010';
  if d.storage_paths <> array['00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r2/reader-photo.jpg']
     or d.original_paths <> array['00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r2/photo.jpg'] or d.format <> 'jpg' then
    raise exception 'FAIL: a photo is filed with % and %, expected its reader copy and its original', d.storage_paths, d.original_paths;
  end if;
  select count(*) into n from activity_log where org_id = '00000000-0000-0000-0000-000000066010' and action = 'document_uploaded' and subject_type = 'document'
    and summary = 'Uploaded a document' and actor_id = '00000000-0000-0000-0000-0000000660a2' and athlete_id = '00000000-0000-0000-0000-000000066110';
  if n <> 2 then raise exception 'FAIL: % log lines for 2 sent documents', n; end if;
  if exists (select 1 from activity_log where org_id = '00000000-0000-0000-0000-000000066010' and (summary ~* 'fall report|report\.pdf|Send Athlete')) then raise exception 'FAIL: the note, file name or athlete name reached the log'; end if;
  raise notice 'PASS: a sent document is filed, in Needs Review, on its athlete, signed, unread, with one literal log line each';
end $$;

-- 3. Refusals, each with nothing written.
set role app_user;
do $$
declare
  before_docs int; after_docs int; got text; i int;
  base text := '00000000-0000-0000-0000-000000066010/family/';
  cases text[][];
begin
  cases := array[
    -- athlete, path, media type, size, type, hash, expected
    array['00000000-0000-0000-0000-000000066111', base || '00000000-0000-0000-0000-000000066111_r1/other.pdf', 'application/pdf', '100', '', '', 'priv'],
    array['00000000-0000-0000-0000-000000066210', '00000000-0000-0000-0000-000000066020/family/00000000-0000-0000-0000-000000066210_r1/b.pdf', 'application/pdf', '100', '', '', 'priv'],
    array['00000000-0000-0000-0000-000000066110', base || '00000000-0000-0000-0000-000000066111_r1/other.pdf', 'application/pdf', '100', '', '', 'check'],
    array['00000000-0000-0000-0000-000000066110', base || '00000000-0000-0000-0000-000000066110_r4/theirs.pdf', 'application/pdf', '100', '', '', 'check'],
    array['00000000-0000-0000-0000-000000066110', base || '00000000-0000-0000-0000-000000066110_r9/missing.pdf', 'application/pdf', '100', '', '', 'check'],
    array['00000000-0000-0000-0000-000000066110', '00000000-0000-0000-0000-000000066010/req_staff/staff.pdf', 'application/pdf', '100', '', '', 'check'],
    array['00000000-0000-0000-0000-000000066110', base || '00000000-0000-0000-0000-000000066110_r1/report.pdf', 'application/pdf', '100', '', '', 'check'],
    array['00000000-0000-0000-0000-000000066110', base || '00000000-0000-0000-0000-000000066110_r3/same.pdf', 'application/pdf', '100', '', 'hash-send-one', 'check'],
    array['00000000-0000-0000-0000-000000066110', base || '00000000-0000-0000-0000-000000066110_r5/later.pdf', 'text/html', '100', '', '', 'check'],
    array['00000000-0000-0000-0000-000000066110', base || '00000000-0000-0000-0000-000000066110_r5/later.pdf', 'application/pdf', '10485761', '', '', 'check'],
    array['00000000-0000-0000-0000-000000066110', base || '00000000-0000-0000-0000-000000066110_r5/later.pdf', 'application/pdf', '0', '', '', 'check'],
    array['00000000-0000-0000-0000-000000066110', base || '00000000-0000-0000-0000-000000066110_r5/later.pdf', 'application/pdf', '100', 'board_document', '', 'check']
  ];
  perform set_test_user('00000000-0000-0000-0000-0000000660a2');
  select count(*) into before_docs from family_documents('00000000-0000-0000-0000-000000066010', '00000000-0000-0000-0000-000000066110');
  for i in 1 .. array_length(cases, 1) loop
    got := null;
    begin
      perform family_send_document(cases[i][1]::uuid, 'x.pdf', cases[i][4]::int, cases[i][3], cases[i][2], nullif(cases[i][6], ''), null, nullif(cases[i][5], ''));
      raise exception 'FAIL: family_send_document accepted case % (%)', i, cases[i][2];
    exception
      when insufficient_privilege then got := 'priv';
      when check_violation then got := 'check';
    end;
    if got is distinct from cases[i][7] then raise exception 'FAIL: family_send_document case % was refused as %, expected %', i, got, cases[i][7]; end if;
  end loop;
  -- A note over the limit, and a reader copy for a PDF from another folder.
  begin
    perform family_send_document('00000000-0000-0000-0000-000000066110', 'later.pdf', 100, 'application/pdf', base || '00000000-0000-0000-0000-000000066110_r5/later.pdf', null, repeat('x', 4001));
    raise exception 'FAIL: family_send_document took a note over 4,000 characters';
  exception when check_violation then null;
  end;
  begin
    perform family_send_document('00000000-0000-0000-0000-000000066110', 'later.pdf', 100, 'application/pdf', base || '00000000-0000-0000-0000-000000066110_r5/later.pdf', null, null, null,
      base || '00000000-0000-0000-0000-000000066110_r3/same.pdf');
    raise exception 'FAIL: family_send_document took a reader copy for a PDF from another folder';
  exception when check_violation then null;
  end;
  select count(*) into after_docs from family_documents('00000000-0000-0000-0000-000000066010', '00000000-0000-0000-0000-000000066110');
  if after_docs <> before_docs then raise exception 'FAIL: a refused send left % documents behind', after_docs - before_docs; end if;
  perform set_test_user(null);
  raise notice 'PASS: family_send_document refuses another athlete, another org, another folder, a file not the caller''s, a filed file, the same bytes, a bad type, size or document type';
end $$;

-- 4. Not an Athlete login for this athlete, or not signed in: refused.
do $$
declare who uuid;
begin
  foreach who in array array['00000000-0000-0000-0000-0000000660a1', '00000000-0000-0000-0000-0000000660a3', '00000000-0000-0000-0000-0000000660a4']::uuid[] loop
    perform set_test_user(who);
    begin
      perform family_send_document('00000000-0000-0000-0000-000000066110', 'later.pdf', 100, 'application/pdf',
        '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r5/later.pdf');
      raise exception 'FAIL: % sent a document through family_send_document', who;
    exception when insufficient_privilege then null;
    end;
  end loop;
  perform set_test_user(null);
  begin
    perform family_send_document('00000000-0000-0000-0000-000000066110', 'later.pdf', 100, 'application/pdf',
      '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r5/later.pdf');
    raise exception 'FAIL: a signed-out caller sent a document';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS: an Admin, a Viewer, another org''s Athlete login and a signed-out caller cannot send through family_send_document';
end $$;
reset role;
do $$
declare n int;
begin
  select count(*) into n from documents where org_id = '00000000-0000-0000-0000-000000066010' and file_name = 'later.pdf';
  if n <> 0 then raise exception 'FAIL: a refused caller filed % documents', n; end if;
  select count(*) into n from activity_log where org_id = '00000000-0000-0000-0000-000000066010';
  if n <> 2 then raise exception 'FAIL: % log lines in Org A, expected the 2 sends only', n; end if;
  raise notice 'PASS: the refusals wrote no document and no log line';
end $$;
set role anon;
do $$
begin
  perform family_send_document('00000000-0000-0000-0000-000000066110', 'later.pdf', 100, 'application/pdf',
    '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_r5/later.pdf');
  raise exception 'FAIL: anon executed family_send_document';
exception when insufficient_privilege then
  raise notice 'PASS: anon cannot execute family_send_document';
end $$;
reset role;

-- 5. The family folder, tightened: only under a folder named for an
-- athlete the login is linked to.
set role app_user;
do $$
declare target text;
begin
  perform set_test_user('00000000-0000-0000-0000-0000000660a2');
  insert into storage.objects (bucket_id, name, owner) values
    ('documents', '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_req_new/new.pdf', '00000000-0000-0000-0000-0000000660a2');
  foreach target in array array[
    '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066111_req_new/new.pdf',
    '00000000-0000-0000-0000-000000066010/family/req_new/new.pdf',
    '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066111/new.pdf',
    '00000000-0000-0000-0000-000000066020/family/00000000-0000-0000-0000-000000066210_req_new/new.pdf',
    '00000000-0000-0000-0000-000000066010/family/00000000-0000-0000-0000-000000066110_req_new/new.docx'
  ] loop
    begin
      insert into storage.objects (bucket_id, name, owner) values ('documents', target, '00000000-0000-0000-0000-0000000660a2');
      raise exception 'FAIL: an Athlete login wrote to %', target;
    exception when insufficient_privilege then null;
    end;
  end loop;
  perform set_test_user(null);
  raise notice 'PASS: an Athlete login writes only under a family folder named for its own athlete';
end $$;
reset role;

\echo 'ALL 0066 ASSERTIONS PASSED'

-- ── Migration 0068: access tightening ───────────────────────────────
-- 1. An Athlete login uploads only into a folder it can account for: an
--    assignment of its own athlete, or its own athlete's id. A made-up
--    folder, another athlete's id or assignment, and another org's
--    folder are refused.
-- 2. applied_migrations answers Admins only (0057's own check, proved
--    here against a stand-in history table, which the plain database
--    does not otherwise have).
-- 3. log_family_message writes nothing for a login with no message.
-- Family 63 (Bridge, linked to athlete A only) from the 0063 block.
reset role;
insert into assignments (id, org_id, athlete_id, title, kind, status, created_by) values
  ('00000000-0000-0000-0000-0000000a6801', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', 'Bridge Other Athlete Upload', 'upload', 'assigned', '00000000-0000-0000-0000-000000000001');
set role app_user;
do $$
declare target text;
begin
  perform set_test_user('00000000-0000-0000-0000-000000006301');
  -- An assignment of its own athlete, and its own athlete's id: allowed.
  insert into storage.objects (bucket_id, name, owner) values
    ('documents', '00000000-0000-0000-0000-000000000010/family/00000000-0000-0000-0000-0000000a0001/68-a.pdf', '00000000-0000-0000-0000-000000006301'),
    ('documents', '00000000-0000-0000-0000-000000000010/family/00000000-0000-0000-0000-000000000110/68-b.jpg', '00000000-0000-0000-0000-000000006301');
  foreach target in array array[
    -- A folder named by nobody.
    '00000000-0000-0000-0000-000000000010/family/req_made_up/68-c.pdf',
    -- Another athlete of the same org, by id and by assignment.
    '00000000-0000-0000-0000-000000000010/family/00000000-0000-0000-0000-000000000111/68-d.pdf',
    '00000000-0000-0000-0000-000000000010/family/00000000-0000-0000-0000-0000000a6801/68-e.pdf',
    -- Another org's athlete under this org's folder.
    '00000000-0000-0000-0000-000000000010/family/00000000-0000-0000-0000-000000000120/68-f.pdf',
    -- Its own assignment under another org's folder.
    '00000000-0000-0000-0000-000000000020/family/00000000-0000-0000-0000-0000000a0001/68-g.pdf',
    -- Its own folder, a format the family path does not take.
    '00000000-0000-0000-0000-000000000010/family/00000000-0000-0000-0000-000000000110/68-h.html'
  ] loop
    begin
      insert into storage.objects (bucket_id, name, owner) values ('documents', target, '00000000-0000-0000-0000-000000006301');
      raise exception 'FAIL 0068: an Athlete login wrote to %', target;
    exception when insufficient_privilege then null;
    end;
  end loop;
  perform set_test_user(null);
  raise notice 'PASS: an Athlete login uploads only under an assignment of its own athlete or its own athlete''s id';
end $$;
reset role;
do $$
declare n int;
begin
  select count(*) into n from storage.objects where name like '%/family/%/68-%';
  if n <> 2 then raise exception 'FAIL 0068: % family objects stored, expected the 2 allowed', n; end if;
  delete from storage.objects where name like '%/family/%/68-%';
  delete from assignments where id = '00000000-0000-0000-0000-0000000a6801';
end $$;

-- 2. A stand-in for Supabase's history table, so the Admin check inside
-- applied_migrations is what decides, not the missing table.
reset role;
-- A Viewer of Bridge and nothing else (user 3 is staff at Elite by now,
-- which makes them an Admin of some org, so they would rightly see it).
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000006802', 'viewer68@bridge.example');
insert into users (id, email, full_name) values ('00000000-0000-0000-0000-000000006802', 'viewer68@bridge.example', 'Viewer 68')
on conflict (id) do update set full_name = excluded.full_name;
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-000000006802', '00000000-0000-0000-0000-000000000010', 'member');
-- And a signed-in person in no org at all.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000006803', 'nobody68@nowhere.example');
insert into users (id, email, full_name) values ('00000000-0000-0000-0000-000000006803', 'nobody68@nowhere.example', 'Nobody 68')
on conflict (id) do update set full_name = excluded.full_name;
create schema supabase_migrations;
create table supabase_migrations.schema_migrations (version text primary key, name text);
insert into supabase_migrations.schema_migrations values ('20261013000000', 'access_tightening');
set role app_user;
do $$
declare n int; who uuid;
begin
  perform set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge OWNER
  select count(*) into n from public.applied_migrations();
  if n <> 1 then raise exception 'FAIL 0068: an Admin read % migration rows, expected 1', n; end if;
  foreach who in array array[
    '00000000-0000-0000-0000-000000006802', -- Bridge MEMBER (Viewer) only
    '00000000-0000-0000-0000-000000006301', -- Bridge FAMILY (Athlete login)
    '00000000-0000-0000-0000-000000006803'  -- in no org
  ]::uuid[] loop
    perform set_test_user(who);
    select count(*) into n from public.applied_migrations();
    if n <> 0 then raise exception 'FAIL 0068: % read % migration rows, expected none', who, n; end if;
  end loop;
  perform set_test_user(null);
  select count(*) into n from public.applied_migrations();
  if n <> 0 then raise exception 'FAIL 0068: a signed-out session read % migration rows', n; end if;
  raise notice 'PASS: applied_migrations answers an Admin and nobody else';
end $$;
reset role;
drop schema supabase_migrations cascade;

-- 3. log_family_message with no message behind it: refused, no row.
reset role;
do $$
begin
  if exists (select 1 from athlete_messages where author_id = '00000000-0000-0000-0000-000000006301') then
    raise exception 'FAIL 0068: the test login already has a message, so this would prove nothing';
  end if;
end $$;
create temp table log_rows_0068 as select count(*) as n from activity_log;
set role app_user;
do $$
begin
  perform set_test_user('00000000-0000-0000-0000-000000006301');
  begin
    perform log_family_message('00000000-0000-0000-0000-000000000110');
    raise exception 'FAIL 0068: an Athlete login logged "Sent a message" with no message';
  exception when insufficient_privilege then null;
  end;
  perform set_test_user(null);
end $$;
reset role;
do $$
declare n int;
begin
  select count(*) into n from activity_log;
  if n <> (select l.n from log_rows_0068 l) then raise exception 'FAIL 0068: a refused log_family_message wrote a row'; end if;
  raise notice 'PASS: log_family_message refuses a linked Athlete login that sent no message, and writes nothing';
end $$;
drop table log_rows_0068;
\echo 'ALL 0068 ASSERTIONS PASSED'

-- ── Migration 0067: document approvers ──────────────────────────────
-- Per org and area, at most one Admin signs a document off. Admins read
-- and write the row; a Viewer, an Athlete login and another org see and
-- change nothing; the person must be an Admin of the same org. With an
-- approver named, only they move a document of that area to Ready, and
-- who approved is stamped and cleared by the database.
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000006701', 'approver67@bridge.example');
insert into users (id, email, full_name) values ('00000000-0000-0000-0000-000000006701', 'approver67@bridge.example', 'Approver 67')
on conflict (id) do update set full_name = excluded.full_name;
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-000000006701', '00000000-0000-0000-0000-000000000010', 'owner');
insert into documents (id, org_id, file_name, file_size, media_type, source_role, status, content_hash, category) values
  ('00000000-0000-0000-0000-000000006710', '00000000-0000-0000-0000-000000000010', 't67.pdf', 10, 'application/pdf', 'admin', 'pending', 'hash-67t', 'transcript'),
  ('00000000-0000-0000-0000-000000006711', '00000000-0000-0000-0000-000000000010', 's67.pdf', 10, 'application/pdf', 'admin', 'pending', 'hash-67s', 'test_scores'),
  ('00000000-0000-0000-0000-000000006712', '00000000-0000-0000-0000-000000000010', 'r67.pdf', 10, 'application/pdf', 'admin', 'pending', 'hash-67r', 'recommendation');
set role app_user;

select set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge OWNER
do $$
declare n int;
begin
  select count(*) into n from documents where id in ('00000000-0000-0000-0000-000000006710', '00000000-0000-0000-0000-000000006711', '00000000-0000-0000-0000-000000006712') and lifecycle = 'needs_review';
  if n <> 3 then raise exception 'FAIL: the 0067 probe documents did not start in Needs Review (% of 3)', n; end if;
  -- Nobody named: a transcript is one Admin tap, and who did it is kept.
  update documents set lifecycle = 'ready' where id = '00000000-0000-0000-0000-000000006712';
  select count(*) into n from documents where id = '00000000-0000-0000-0000-000000006712' and lifecycle = 'ready' and approved_by = '00000000-0000-0000-0000-000000000001' and approved_at is not null;
  if n <> 1 then raise exception 'FAIL: with nobody named an Admin could not mark Ready, or the approval was not stamped'; end if;
  update documents set lifecycle = 'needs_review' where id = '00000000-0000-0000-0000-000000006712';
  select count(*) into n from documents where id = '00000000-0000-0000-0000-000000006712' and approved_by is null and approved_at is null;
  if n <> 1 then raise exception 'FAIL: moving back to Needs Review kept the approval'; end if;
  raise notice 'PASS: with nobody named any Admin marks Ready, stamped and cleared by the database';

  -- A Viewer is never an approver.
  begin
    insert into doc_approvers (org_id, area, user_id, set_by) values ('00000000-0000-0000-0000-000000000010', 'academic', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001');
    raise exception 'FAIL: a Viewer was made an approver';
  exception when check_violation then null;
  end;
  -- Nor an Admin of another org.
  begin
    insert into doc_approvers (org_id, area, user_id, set_by) values ('00000000-0000-0000-0000-000000000010', 'eligibility', '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001');
    raise exception 'FAIL: another org''s Admin was made an approver here';
  exception when check_violation then null;
  end;
  -- Nor an area that does not exist.
  begin
    insert into doc_approvers (org_id, area, user_id) values ('00000000-0000-0000-0000-000000000010', 'athletic', '00000000-0000-0000-0000-000000006701');
    raise exception 'FAIL: an unknown area was accepted';
  exception when check_violation then null;
  end;
  raise notice 'PASS: only an Admin of the same org holds a known area';

  insert into doc_approvers (org_id, area, user_id, set_by) values ('00000000-0000-0000-0000-000000000010', 'academic', '00000000-0000-0000-0000-000000006701', '00000000-0000-0000-0000-000000000001');
  select count(*) into n from doc_approvers where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 1 then raise exception 'FAIL: an Admin reads % approver rows, expected 1', n; end if;
  -- One per area.
  begin
    insert into doc_approvers (org_id, area, user_id) values ('00000000-0000-0000-0000-000000000010', 'academic', '00000000-0000-0000-0000-000000000001');
    raise exception 'FAIL: two approvers held one area';
  exception when unique_violation then null;
  end;
  -- Not into another org.
  begin
    insert into doc_approvers (org_id, area, user_id) values ('00000000-0000-0000-0000-000000000020', 'academic', '00000000-0000-0000-0000-000000000002');
    raise exception 'FAIL: Bridge''s Admin named an approver for Elite Squad';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS: an Admin names one approver per area in their own org only';

  -- Named: the transcript waits on them; another Admin is refused.
  begin
    update documents set lifecycle = 'ready' where id = '00000000-0000-0000-0000-000000006710';
    raise exception 'FAIL: an Admin who is not the academic approver marked a transcript Ready';
  exception when insufficient_privilege then null;
  end;
  -- Test scores have no named approver, so they stay one tap.
  update documents set lifecycle = 'ready' where id = '00000000-0000-0000-0000-000000006711';
  select count(*) into n from documents where id = '00000000-0000-0000-0000-000000006711' and lifecycle = 'ready';
  if n <> 1 then raise exception 'FAIL: an area with nobody named stopped taking a single tap'; end if;
  -- Who approved is never edited on its own.
  update documents set approved_by = '00000000-0000-0000-0000-000000006701' where id = '00000000-0000-0000-0000-000000006711';
  select count(*) into n from documents where id = '00000000-0000-0000-0000-000000006711' and approved_by = '00000000-0000-0000-0000-000000000001';
  if n <> 1 then raise exception 'FAIL: approved_by was rewritten outside a move'; end if;
  raise notice 'PASS: a named approver gates their area only, and who approved cannot be rewritten';
end $$;

select set_test_user('00000000-0000-0000-0000-000000006701'); -- Bridge OWNER, the academic approver
do $$
declare n int;
begin
  update documents set lifecycle = 'ready' where id = '00000000-0000-0000-0000-000000006710';
  select count(*) into n from documents where id = '00000000-0000-0000-0000-000000006710' and lifecycle = 'ready' and approved_by = '00000000-0000-0000-0000-000000006701';
  if n <> 1 then raise exception 'FAIL: the academic approver could not mark their transcript Ready'; end if;
  raise notice 'PASS: the named approver marks Ready and is recorded';
end $$;

select set_test_user('00000000-0000-0000-0000-000000000003'); -- Bridge MEMBER (Viewer)
do $$
declare n int;
begin
  select count(*) into n from doc_approvers;
  if n <> 0 then raise exception 'FAIL: a Viewer read % approver rows', n; end if;
  update doc_approvers set user_id = '00000000-0000-0000-0000-000000000001' where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a Viewer changed an approver'; end if;
  delete from doc_approvers where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a Viewer cleared an approver'; end if;
  begin
    insert into doc_approvers (org_id, area, user_id) values ('00000000-0000-0000-0000-000000000010', 'financial', '00000000-0000-0000-0000-000000000001');
    raise exception 'FAIL: a Viewer named an approver';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS: a Viewer neither reads nor writes approvers';
end $$;

select set_test_user('00000000-0000-0000-0000-000000006301'); -- Bridge FAMILY (Athlete login)
do $$
declare n int;
begin
  select count(*) into n from doc_approvers;
  if n <> 0 then raise exception 'FAIL: an Athlete login read % approver rows', n; end if;
  delete from doc_approvers;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Athlete login cleared an approver'; end if;
  begin
    insert into doc_approvers (org_id, area, user_id) values ('00000000-0000-0000-0000-000000000010', 'financial', '00000000-0000-0000-0000-000000000001');
    raise exception 'FAIL: an Athlete login named an approver';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS: an Athlete login neither reads nor writes approvers';
end $$;

select set_test_user('00000000-0000-0000-0000-000000000002'); -- Elite OWNER, a stranger to Bridge
do $$
declare n int;
begin
  select count(*) into n from doc_approvers where org_id = '00000000-0000-0000-0000-000000000010';
  if n <> 0 then raise exception 'FAIL: another org''s Admin read Bridge''s approvers'; end if;
  delete from doc_approvers where org_id = '00000000-0000-0000-0000-000000000010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: another org''s Admin cleared Bridge''s approver'; end if;
  raise notice 'PASS: approvers stay inside their org';
end $$;

-- A demoted approver no longer gates: the row is stale, and the gate
-- reads only Admins. (The app clears and logs the row on a demotion.)
select set_test_user('00000000-0000-0000-0000-000000000001'); -- Bridge OWNER
do $$
declare n int;
begin
  update documents set lifecycle = 'needs_review' where id = '00000000-0000-0000-0000-000000006710';
  select count(*) into n from documents where id = '00000000-0000-0000-0000-000000006710' and approved_by is null;
  if n <> 1 then raise exception 'FAIL: the move back left the approval on the document'; end if;
end $$;
reset role;
update org_members set role = 'member' where user_id = '00000000-0000-0000-0000-000000006701' and org_id = '00000000-0000-0000-0000-000000000010';
set role app_user;
do $$
declare n int;
begin
  update documents set lifecycle = 'ready' where id = '00000000-0000-0000-0000-000000006710';
  select count(*) into n from documents where id = '00000000-0000-0000-0000-000000006710' and lifecycle = 'ready';
  if n <> 1 then raise exception 'FAIL: a demoted approver''s stale row still blocked Ready'; end if;
  raise notice 'PASS: a demoted approver no longer blocks Ready';
end $$;
reset role;
select set_test_user(null);
\echo 'ALL 0067 ASSERTIONS PASSED'

-- ── Migration 0069: a document's title is its own, the file name never changes ──
reset role;
do $$
declare d uuid;
begin
  insert into documents (org_id, file_name, file_size, media_type, source_role, status)
  values ('00000000-0000-0000-0000-000000000010', 'updated-cert-of-inc.pdf', 10, 'application/pdf', 'coordinator', 'pending')
  returning id into d;
  update documents set title = 'NY DOS Rejection Letter' where id = d;
  if (select title from documents where id = d) <> 'NY DOS Rejection Letter' then raise exception 'FAIL: a title did not save'; end if;
  begin
    update documents set file_name = 'renamed.pdf' where id = d;
    raise exception 'FAIL: the file name changed';
  exception when check_violation then null;
  end;
  begin
    update documents set title = '   ' where id = d;
    raise exception 'FAIL: a blank title saved';
  exception when check_violation then null;
  end;
  update documents set title = null where id = d;
  delete from documents where id = d;
  raise notice 'PASS: a document takes a title of its own, never blank, and its file name stays as uploaded';
end $$;
\echo 'ALL 0069 ASSERTIONS PASSED'

-- ── Migration 0070: the master account, and no recommendation for a family ──
reset role;
select set_test_user(null);
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000700a1', 'master@m.example'),
  ('00000000-0000-0000-0000-0000000700a2', 'admin2@m.example'),
  ('00000000-0000-0000-0000-0000000700a3', 'viewer@m.example'),
  ('00000000-0000-0000-0000-0000000700a4', 'family@m.example');
insert into users (id, email, full_name) values
  ('00000000-0000-0000-0000-0000000700a1', 'master@m.example', 'Master Admin'),
  ('00000000-0000-0000-0000-0000000700a2', 'admin2@m.example', 'Second Admin'),
  ('00000000-0000-0000-0000-0000000700a3', 'viewer@m.example', 'A Viewer'),
  ('00000000-0000-0000-0000-0000000700a4', 'family@m.example', 'A Family')
on conflict (id) do update set full_name = excluded.full_name;
insert into orgs (id, name, slug) values ('00000000-0000-0000-0000-000000070010', 'Master Org', 'master-org');
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-0000000700a1', '00000000-0000-0000-0000-000000070010', 'owner'),
  ('00000000-0000-0000-0000-0000000700a2', '00000000-0000-0000-0000-000000070010', 'owner'),
  ('00000000-0000-0000-0000-0000000700a3', '00000000-0000-0000-0000-000000070010', 'member'),
  ('00000000-0000-0000-0000-0000000700a4', '00000000-0000-0000-0000-000000070010', 'family');
insert into athletes (id, org_id, recruit_type, name, sport) values
  ('00000000-0000-0000-0000-000000070110', '00000000-0000-0000-0000-000000070010', 'hs', 'Master Athlete', 'baseball');
insert into athlete_guardians (org_id, athlete_id, user_id, relationship) values
  ('00000000-0000-0000-0000-000000070010', '00000000-0000-0000-0000-000000070110', '00000000-0000-0000-0000-0000000700a4', 'parent');
insert into documents (org_id, athlete_id, file_name, file_size, media_type, source_role, status, category) values
  ('00000000-0000-0000-0000-000000070010', '00000000-0000-0000-0000-000000070110', 'transcript70.pdf', 10, 'application/pdf', 'coordinator', 'pending', 'transcript'),
  ('00000000-0000-0000-0000-000000070010', '00000000-0000-0000-0000-000000070110', 'letter70.pdf', 10, 'application/pdf', 'coordinator', 'pending', 'recommendation');
insert into documents (org_id, athlete_id, file_name, file_size, media_type, source_role, status, requested_category) values
  ('00000000-0000-0000-0000-000000070010', '00000000-0000-0000-0000-000000070110', 'asked70.pdf', 10, 'application/pdf', 'coordinator', 'pending', 'recommendation');
do $$
begin
  begin
    update orgs set master_user_id = '00000000-0000-0000-0000-0000000700a3' where id = '00000000-0000-0000-0000-000000070010';
    raise exception 'FAIL: a Viewer became the master account';
  exception when check_violation then null;
  end;
  begin
    update orgs set master_user_id = '00000000-0000-0000-0000-000000000001' where id = '00000000-0000-0000-0000-000000070010';
    raise exception 'FAIL: another org''s Admin became the master account';
  exception when check_violation then null;
  end;
  update orgs set master_user_id = '00000000-0000-0000-0000-0000000700a1' where id = '00000000-0000-0000-0000-000000070010';
  begin
    update org_members set role = 'member' where user_id = '00000000-0000-0000-0000-0000000700a1' and org_id = '00000000-0000-0000-0000-000000070010';
    raise exception 'FAIL: the master account was demoted';
  exception when check_violation then null;
  end;
  begin
    delete from org_members where user_id = '00000000-0000-0000-0000-0000000700a1' and org_id = '00000000-0000-0000-0000-000000070010';
    raise exception 'FAIL: the master account was removed';
  exception when check_violation then null;
  end;
  -- A non-master Admin is demoted and restored as before.
  update org_members set role = 'member' where user_id = '00000000-0000-0000-0000-0000000700a2' and org_id = '00000000-0000-0000-0000-000000070010';
  update org_members set role = 'owner' where user_id = '00000000-0000-0000-0000-0000000700a2' and org_id = '00000000-0000-0000-0000-000000070010';
  -- A title change on the master is not an access change.
  update org_members set title = 'Founder' where user_id = '00000000-0000-0000-0000-0000000700a1' and org_id = '00000000-0000-0000-0000-000000070010';
  -- Transfer, then the old master can step down.
  update orgs set master_user_id = '00000000-0000-0000-0000-0000000700a2' where id = '00000000-0000-0000-0000-000000070010';
  update org_members set role = 'member' where user_id = '00000000-0000-0000-0000-0000000700a1' and org_id = '00000000-0000-0000-0000-000000070010';
  update org_members set role = 'owner' where user_id = '00000000-0000-0000-0000-0000000700a1' and org_id = '00000000-0000-0000-0000-000000070010';
  raise notice 'PASS: the master account is always an Admin, cannot be demoted or removed, and transfers';
end $$;
-- No client writes orgs at all: the master is set by the server only.
set role app_user;
select set_test_user('00000000-0000-0000-0000-0000000700a1'); -- Master Org Admin
do $$
declare n int;
begin
  update orgs set master_user_id = '00000000-0000-0000-0000-0000000700a1' where id = '00000000-0000-0000-0000-000000070010';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Admin set the master account from a client'; end if;
  raise notice 'PASS: only the server sets the master account';
exception when insufficient_privilege then
  raise notice 'PASS: only the server sets the master account';
end $$;
-- An Admin still sees the recommendation; the family never does.
do $$
declare n int;
begin
  select count(*) into n from documents where athlete_id = '00000000-0000-0000-0000-000000070110';
  if n <> 3 then raise exception 'FAIL: an Admin read % of the athlete''s documents, expected 3', n; end if;
end $$;
select set_test_user('00000000-0000-0000-0000-0000000700a4'); -- Master Org FAMILY
do $$
declare n int;
begin
  select count(*) into n from family_documents('00000000-0000-0000-0000-000000070010', '00000000-0000-0000-0000-000000070110');
  if n <> 1 then raise exception 'FAIL: the family read % documents, expected 1 (no recommendation)', n; end if;
  select count(*) into n from family_documents('00000000-0000-0000-0000-000000070010', '00000000-0000-0000-0000-000000070110') where category = 'recommendation';
  if n <> 0 then raise exception 'FAIL: the family read a recommendation letter'; end if;
  raise notice 'PASS: an Athlete login never reads a recommendation letter';
end $$;
reset role;
select set_test_user(null);
\echo 'ALL 0070 ASSERTIONS PASSED'

-- ── Migration 0072: bulk Documents; the log can say a document was typed ──
-- The enum gains one value and nothing else changes: who may write the
-- log, and what a row must satisfy, are the policies and triggers already
-- asserted above. The server writes this row like any other.
reset role;
select set_test_user(null);
do $$
declare n int;
begin
  if not exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'activity_action' and e.enumlabel = 'document_typed') then
    raise exception 'FAIL: activity_action has no document_typed';
  end if;
  insert into activity_log (org_id, actor_id, action, subject_type, summary)
  values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000001', 'document_typed', 'document', 'Set the type of a document to Transcript');
  select count(*) into n from activity_log where action = 'document_typed';
  if n <> 1 then raise exception 'FAIL: read % document_typed rows, expected 1', n; end if;
  begin
    insert into activity_log (org_id, actor_id, action, subject_type, summary)
    values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000001', 'document_typed', 'note', 'Set the type of a note');
    raise exception 'FAIL: a document_typed row with an unlisted subject type was accepted';
  exception when check_violation then null;
  end;
  raise notice 'PASS: the log accepts a document_typed row and still holds its subject-type rule';
end $$;
\echo 'ALL 0072 ASSERTIONS PASSED'
-- ===== 0071: bulk delete and reassign =====
-- Appended at the end of the file on purpose: it seeds its own rows and
-- leaves every earlier section's counts alone. Proves, as the app's
-- non-superuser role: an Admin deletes their own org's assignments (any
-- status) and no one else's; a Viewer, another athlete's login, another
-- org's Admin, a user in neither org and a signed-out caller delete
-- nothing; an open row with no file moves to another athlete of its org
-- and a submitted one, one with a file, and one aimed at another org's
-- athlete do not; the org and the author still cannot change.
--
-- Planted and reverted, each failing where named: the delete policy keyed
-- off _member_org_ids (a Viewer deleted); the delete policy dropped
-- (the Admin delete found 0 rows); the status/document clause dropped from
-- the honesty trigger (a submitted row moved).
reset role;
select set_test_user(null);
insert into athletes (id, org_id, recruit_type, name, sport) values
  ('00000000-0000-0000-0000-000000071111', '00000000-0000-0000-0000-000000000010', 'hs', 'Bulk Athlete Two', 'baseball');
insert into documents (id, org_id, athlete_id, file_name, file_size, media_type, source_role, status) values
  ('00000000-0000-0000-0000-000000071d01', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'bulk-filed.pdf', 1000, 'application/pdf', 'parent', 'filed');
insert into assignments (id, org_id, athlete_id, title, kind, status, created_by) values
  ('00000000-0000-0000-0000-000000071a01', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Bulk Delete One', 'other', 'assigned', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000071a02', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Bulk Delete Two', 'other', 'complete', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000071a03', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Bulk Delete Three', 'other', 'submitted', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000071a04', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Bulk Movable', 'other', 'assigned', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000071a05', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Bulk Sent Back', 'other', 'needs_revision', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000071a06', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Bulk Has A File', 'upload', 'assigned', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000071a07', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', 'Bulk Submitted', 'other', 'submitted', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000071a11', '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000120', 'Bulk Elite Row', 'other', 'assigned', '00000000-0000-0000-0000-000000000002');
update assignments set document_id = '00000000-0000-0000-0000-000000071d01' where id = '00000000-0000-0000-0000-000000071a06';

set role app_user;
do $$
declare n int; who uuid;
begin
  -- Nobody but an Admin of the row's org deletes it.
  foreach who in array array[
    '00000000-0000-0000-0000-000000000006',  -- Bridge Viewer
    '00000000-0000-0000-0000-000000000002',  -- Elite Admin, not Bridge's
    '00000000-0000-0000-0000-000000000005',  -- Athlete login (Elite)
    '00000000-0000-0000-0000-000000000007'   -- in neither org
  ]::uuid[] loop
    perform set_test_user(who);
    delete from assignments where id in ('00000000-0000-0000-0000-000000071a01', '00000000-0000-0000-0000-000000071a02', '00000000-0000-0000-0000-000000071a03');
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL: % deleted % Bridge assignments', who, n; end if;
  end loop;
  -- A Viewer, the Athlete login and Bridge's own Admin do not delete Elite's row.
  foreach who in array array['00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001']::uuid[] loop
    perform set_test_user(who);
    delete from assignments where id = '00000000-0000-0000-0000-000000071a11';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL: % deleted Elite''s assignment', who; end if;
  end loop;
  perform set_test_user(null);
  delete from assignments where id = '00000000-0000-0000-0000-000000071a01';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a signed-out caller deleted an assignment'; end if;
  raise notice 'PASS: a Viewer, another org''s Admin, an Athlete login, a stranger and a signed-out caller delete no assignment';
end $$;
reset role;
do $$
declare n int;
begin
  select count(*) into n from assignments where id in ('00000000-0000-0000-0000-000000071a01', '00000000-0000-0000-0000-000000071a02', '00000000-0000-0000-0000-000000071a03', '00000000-0000-0000-0000-000000071a11');
  if n <> 4 then raise exception 'FAIL: % of the 4 seeded rows survive the refused deletes', n; end if;
end $$;

set role app_user;
do $$
declare n int;
begin
  -- A Bridge Admin deletes Bridge's rows, any status, and only Bridge's.
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  delete from assignments where id in ('00000000-0000-0000-0000-000000071a01', '00000000-0000-0000-0000-000000071a02', '00000000-0000-0000-0000-000000071a03');
  get diagnostics n = row_count;
  if n <> 3 then raise exception 'FAIL: a Bridge Admin deleted % of 3 Bridge assignments (open, complete, submitted)', n; end if;
  delete from assignments where id = '00000000-0000-0000-0000-000000071a11';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a Bridge Admin deleted % of Elite''s assignments', n; end if;
  raise notice 'PASS: an Admin deletes their own org''s assignments in any status and not another org''s';
end $$;

do $$
declare n int; moved uuid;
begin
  -- Reassign: an open row, and a sent-back one with no file, move to
  -- another athlete of the same org.
  perform set_test_user('00000000-0000-0000-0000-000000000001');
  update assignments set athlete_id = '00000000-0000-0000-0000-000000071111' where id in ('00000000-0000-0000-0000-000000071a04', '00000000-0000-0000-0000-000000071a05');
  get diagnostics n = row_count;
  if n <> 2 then raise exception 'FAIL: an Admin moved % of 2 open assignments to another athlete', n; end if;
  select athlete_id into moved from assignments where id = '00000000-0000-0000-0000-000000071a04';
  if moved is distinct from '00000000-0000-0000-0000-000000071111' then raise exception 'FAIL: the moved assignment is on %', moved; end if;

  -- A submitted row does not move.
  begin
    update assignments set athlete_id = '00000000-0000-0000-0000-000000071111' where id = '00000000-0000-0000-0000-000000071a07';
    raise exception 'FAIL: a submitted assignment moved to another athlete';
  exception when check_violation then null;
  end;
  -- A row with a file does not move.
  begin
    update assignments set athlete_id = '00000000-0000-0000-0000-000000071111' where id = '00000000-0000-0000-0000-000000071a06';
    raise exception 'FAIL: an assignment with a linked document moved to another athlete';
  exception when check_violation then null;
  end;
  -- An open row does not move to another org's athlete, or to another org.
  begin
    update assignments set athlete_id = '00000000-0000-0000-0000-000000000120' where id = '00000000-0000-0000-0000-000000071a04';
    raise exception 'FAIL: an assignment moved to another org''s athlete';
  exception when check_violation then null;
  end;
  begin
    update assignments set org_id = '00000000-0000-0000-0000-000000000020' where id = '00000000-0000-0000-0000-000000071a04';
    raise exception 'FAIL: an assignment moved to another org';
  exception when check_violation or insufficient_privilege then null;
  end;
  -- A Viewer and another org's Admin move nothing.
  perform set_test_user('00000000-0000-0000-0000-000000000006');
  update assignments set athlete_id = '00000000-0000-0000-0000-000000000110' where id = '00000000-0000-0000-0000-000000071a04';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a Viewer moved % assignments', n; end if;
  perform set_test_user('00000000-0000-0000-0000-000000000002');
  update assignments set athlete_id = '00000000-0000-0000-0000-000000000110' where id = '00000000-0000-0000-0000-000000071a04';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: another org''s Admin moved % assignments', n; end if;
  raise notice 'PASS: an open row with no file moves to another athlete of its org; submitted, filed, cross-org and unauthorized moves are refused';
end $$;
reset role;
select set_test_user(null);
\echo 'ALL 0071 ASSERTIONS PASSED'
-- ═══ Migration 0073: who a document is about, and what it is ══════════
-- Suggestions are just columns; the one rule with teeth is who may say
-- who a document is about. Admin and staff of the document's own org
-- set it, to an athlete of that same org. A viewer, a family login and
-- another org cannot. Each assertion was planted to fail.
reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000490a1', 'id-owner@i.example'),
  ('00000000-0000-0000-0000-0000000490a2', 'id-staff@i.example'),
  ('00000000-0000-0000-0000-0000000490a3', 'id-viewer@i.example'),
  ('00000000-0000-0000-0000-0000000490a4', 'id-family@i.example'),
  ('00000000-0000-0000-0000-0000000490a5', 'id-other@i.example');
insert into users (id, email, full_name) values
  ('00000000-0000-0000-0000-0000000490a1', 'id-owner@i.example', 'Id Owner'),
  ('00000000-0000-0000-0000-0000000490a2', 'id-staff@i.example', 'Id Staff'),
  ('00000000-0000-0000-0000-0000000490a3', 'id-viewer@i.example', 'Id Viewer'),
  ('00000000-0000-0000-0000-0000000490a4', 'id-family@i.example', 'Id Family'),
  ('00000000-0000-0000-0000-0000000490a5', 'id-other@i.example', 'Id Other')
on conflict (id) do update set full_name = excluded.full_name;
insert into orgs (id, name, slug) values
  ('00000000-0000-0000-0000-000000049010', 'Identity Org', 'identity-org'),
  ('00000000-0000-0000-0000-000000049020', 'Identity Other Org', 'identity-other-org');
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-0000000490a1', '00000000-0000-0000-0000-000000049010', 'owner'),
  ('00000000-0000-0000-0000-0000000490a2', '00000000-0000-0000-0000-000000049010', 'staff'),
  ('00000000-0000-0000-0000-0000000490a3', '00000000-0000-0000-0000-000000049010', 'member'),
  ('00000000-0000-0000-0000-0000000490a4', '00000000-0000-0000-0000-000000049010', 'family'),
  ('00000000-0000-0000-0000-0000000490a5', '00000000-0000-0000-0000-000000049020', 'owner');
insert into athletes (id, org_id, recruit_type, name, sport) values
  ('00000000-0000-0000-0000-000000049110', '00000000-0000-0000-0000-000000049010', 'hs', 'Identity Athlete One', 'baseball'),
  ('00000000-0000-0000-0000-000000049111', '00000000-0000-0000-0000-000000049010', 'hs', 'Identity Athlete Two', 'baseball'),
  ('00000000-0000-0000-0000-000000049210', '00000000-0000-0000-0000-000000049020', 'hs', 'Identity Elsewhere', 'baseball');
insert into athlete_guardians (org_id, athlete_id, user_id, relationship) values
  ('00000000-0000-0000-0000-000000049010', '00000000-0000-0000-0000-000000049110', '00000000-0000-0000-0000-0000000490a4', 'parent');
insert into storage.objects (bucket_id, name) values
  ('documents', '00000000-0000-0000-0000-000000049010/req1/1-who.pdf');
insert into documents (id, org_id, file_name, file_size, media_type, source_role, lifecycle, storage_paths, original_paths,
                       suggested_type, suggested_type_confidence, identity_status, identity_candidates)
values ('00000000-0000-0000-0000-000000049301', '00000000-0000-0000-0000-000000049010', 'Identity_Athlete_One.pdf', 10, 'application/pdf',
        'coordinator', 'uploaded', array['00000000-0000-0000-0000-000000049010/req1/1-who.pdf'], array['00000000-0000-0000-0000-000000049010/req1/1-who.pdf'],
        'transcript', 0.55, 'proposed',
        '[{"athleteId":"00000000-0000-0000-0000-000000049110","name":"Identity Athlete One","score":0.8,"reasons":["Name in the file name"]}]');

create or replace function pg_temp.try_subject(doc uuid, who uuid) returns int
language plpgsql as $$
declare n int;
begin
  update documents set subject_athlete_id = who, identity_status = 'confirmed', identity_confirmed_at = now() where id = doc;
  get diagnostics n = row_count;
  return n;
exception when check_violation then
  return -1;
end $$;

set role app_user;
do $$
declare n int;
begin
  -- 1. Staff confirm an athlete of their own org, and the suggestion
  --    columns change without tripping the frozen-original lock.
  perform set_test_user('00000000-0000-0000-0000-0000000490a2');
  n := pg_temp.try_subject('00000000-0000-0000-0000-000000049301', '00000000-0000-0000-0000-000000049110');
  if n <> 1 then raise exception 'FAIL: staff could not confirm who a document is about (%)', n; end if;
  update documents set suggested_type = 'school_list', suggested_type_confidence = 0.6, suggested_type_reasons = array['File name says "college list"']
    where id = '00000000-0000-0000-0000-000000049301';
  raise notice 'PASS: staff confirm an athlete of their org, and suggestions update past the 0048 lock';

  -- 2. Never an athlete from another org.
  n := pg_temp.try_subject('00000000-0000-0000-0000-000000049301', '00000000-0000-0000-0000-000000049210');
  if n <> -1 then raise exception 'FAIL: a document was pointed at another org''s athlete (%)', n; end if;
  raise notice 'PASS: a document can never be said to be about another org''s athlete';

  -- 3. A viewer cannot say who it is about.
  perform set_test_user('00000000-0000-0000-0000-0000000490a3');
  n := pg_temp.try_subject('00000000-0000-0000-0000-000000049301', '00000000-0000-0000-0000-000000049111');
  if n > 0 then raise exception 'FAIL: a viewer changed who a document is about'; end if;
  raise notice 'PASS: a viewer cannot say who a document is about';

  -- 4. Nor can a family login, even for their own athlete.
  perform set_test_user('00000000-0000-0000-0000-0000000490a4');
  n := pg_temp.try_subject('00000000-0000-0000-0000-000000049301', '00000000-0000-0000-0000-000000049110');
  if n > 0 then raise exception 'FAIL: a family login changed who a document is about'; end if;
  raise notice 'PASS: a family login cannot say who a document is about';

  -- 5. Nor another org's Admin.
  perform set_test_user('00000000-0000-0000-0000-0000000490a5');
  n := pg_temp.try_subject('00000000-0000-0000-0000-000000049301', '00000000-0000-0000-0000-000000049210');
  if n > 0 then raise exception 'FAIL: another org changed who a document is about'; end if;
  raise notice 'PASS: another org cannot say who a document is about';
end $$;

reset role;
do $$
declare who uuid; n int;
begin
  -- 1, read back: the staff confirmation stuck and nobody after changed it.
  select subject_athlete_id into who from documents where id = '00000000-0000-0000-0000-000000049301';
  if who is distinct from '00000000-0000-0000-0000-000000049110' then raise exception 'FAIL: the confirmed athlete is %, not the one staff picked', who; end if;
  -- 6. Candidates are a list, never anything else.
  begin
    update documents set identity_candidates = '{"athleteId":"x"}' where id = '00000000-0000-0000-0000-000000049301';
    raise exception 'FAIL: identity_candidates took a non-list';
  exception when check_violation then null;
  end;
  -- 7. The two new activity actions exist.
  select count(*) into n from pg_enum where enumtypid = 'activity_action'::regtype
    and enumlabel in ('document_identity_confirmed', 'document_identity_cleared');
  if n <> 2 then raise exception 'FAIL: % of 2 identity activity actions exist', n; end if;
  raise notice 'PASS: confirmed identity holds, candidates are always a list, and the log can say it';
end $$;

delete from documents where org_id = '00000000-0000-0000-0000-000000049010';
delete from storage.objects where bucket_id = 'documents' and name like '00000000-0000-0000-0000-000000049010/%';
delete from orgs where id in ('00000000-0000-0000-0000-000000049010', '00000000-0000-0000-0000-000000049020');
delete from users where id::text like '00000000-0000-0000-0000-0000000490a%';
delete from auth.users where id::text like '00000000-0000-0000-0000-0000000490a%';

\echo 'ALL 0073 ASSERTIONS PASSED'
-- ═══════════════════════════════════════════════════════════════════
-- View As (migration 0074)
-- ═══════════════════════════════════════════════════════════════════
-- An Admin evaluates the org's policies as a chosen Athlete login,
-- Viewer or other Admin, read only, for at most 30 minutes, on their own
-- token. The people, by id suffix:
--   e0001 Admin One    owner of Bridge, the one who views
--   e0002 Admin Two    owner of Bridge, a target
--   e0003 Viewer       member of Bridge, a target
--   e0004 Athlete      family in Bridge, linked to athlete 110, a target
--   e0005 Leftover     a staff row in Bridge (0041 moved them all to
--                      owner; this one is the retired role, and reads as
--                      an Admin but cannot start View As)
--   e0006 Both         family in Bridge (linked to athlete 111) and a
--                      Viewer in Elite Squad: a target who is in two orgs
--   e0007 Outsider     owner of Elite Squad and of a second Elite org,
--                      in no Bridge org
--   e0008 Nobody       in no org at all
-- Bridge is the seeded org from the top of this file, so every table the
-- earlier blocks filled has rows for the loops below to compare.
--
-- Planted and reverted (2026-09-28), each failing where named:
--   one write policy left out of the gating loop ......... the catalog
--     check names it (and, for the tables a copied row can reach, the
--     write loop would too);
--   the gate present in a policy's text but defeated
--     ("or true") on an insert, a delete and a storage
--     policy ................................................. the write
--     loop alone, by behaviour;
--   one helper left on auth.uid() ......................... the catalog
--     check; spelled "auth . uid ()" to slip past that, the
--     equivalence loop or the count of nine;
--   the org scope dropped from _any_org_ids, and from
--     _observer_org_ids ..................................... the
--     multi-org block;
--   start_view_as with its owner check dropped ............ the
--     refusals (the table's trigger is a second lock, and a
--     refusal that comes from it fails there too); both dropped
--     lets a Viewer start and fails the same block;
--   a target outside the org ................................ either
--     lock alone still refuses (the function's check, the trigger's);
--     both dropped fails the refusals, and the trigger alone dropped
--     fails the direct insert;
--   the expires_at clause dropped from _view_target ......... the clock
--     block;
--   the view_as_sessions read policy widened to _any_org_ids
--     .......................................................... the
--     reads by the other Admin, the Viewer and the Athlete;
--   create_org's viewing check emptied ...................... the catalog
--     check and the create_org call.
-- Added and planted in the 2026-09-30 adversarial review:
--   the write gate written bare, "not private._viewing()", which runs
--     once per row (a 50,000 row delete: 9 s, against 21 ms wrapped)
--     .......................................................... the
--     catalog check for the wrapped form;
--   a table in public with row level security off ........... the
--     catalog check, since every loop below is taken from RLS tables;
--   start_view_as closing only expired rows, so a session on a
--     removed target holds the Admin's slot ................. the
--     dead-session block.
reset role;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000e0001', 'admin1@viewas.example'),
  ('00000000-0000-0000-0000-0000000e0002', 'admin2@viewas.example'),
  ('00000000-0000-0000-0000-0000000e0003', 'viewer@viewas.example'),
  ('00000000-0000-0000-0000-0000000e0004', 'athlete@viewas.example'),
  ('00000000-0000-0000-0000-0000000e0005', 'leftover@viewas.example'),
  ('00000000-0000-0000-0000-0000000e0006', 'both@viewas.example'),
  ('00000000-0000-0000-0000-0000000e0007', 'outsider@viewas.example'),
  ('00000000-0000-0000-0000-0000000e0008', 'nobody@viewas.example');
insert into users (id, email, full_name) values
  ('00000000-0000-0000-0000-0000000e0001', 'admin1@viewas.example', 'View As Admin One'),
  ('00000000-0000-0000-0000-0000000e0002', 'admin2@viewas.example', 'View As Admin Two'),
  ('00000000-0000-0000-0000-0000000e0003', 'viewer@viewas.example', 'View As Viewer'),
  ('00000000-0000-0000-0000-0000000e0004', 'athlete@viewas.example', 'View As Athlete'),
  ('00000000-0000-0000-0000-0000000e0005', 'leftover@viewas.example', 'View As Leftover'),
  ('00000000-0000-0000-0000-0000000e0006', 'both@viewas.example', 'View As Both'),
  ('00000000-0000-0000-0000-0000000e0007', 'outsider@viewas.example', 'View As Outsider'),
  ('00000000-0000-0000-0000-0000000e0008', 'nobody@viewas.example', 'View As Nobody')
on conflict (id) do update set full_name = excluded.full_name;
insert into orgs (id, name, slug) values
  ('00000000-0000-0000-0000-0000000e0030', 'View As Second Squad', 'view-as-second-squad');
insert into org_members (user_id, org_id, role) values
  ('00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-000000000010', 'owner'),
  ('00000000-0000-0000-0000-0000000e0002', '00000000-0000-0000-0000-000000000010', 'owner'),
  ('00000000-0000-0000-0000-0000000e0003', '00000000-0000-0000-0000-000000000010', 'member'),
  ('00000000-0000-0000-0000-0000000e0004', '00000000-0000-0000-0000-000000000010', 'family'),
  ('00000000-0000-0000-0000-0000000e0005', '00000000-0000-0000-0000-000000000010', 'staff'),
  ('00000000-0000-0000-0000-0000000e0006', '00000000-0000-0000-0000-000000000010', 'family'),
  ('00000000-0000-0000-0000-0000000e0006', '00000000-0000-0000-0000-000000000020', 'member'),
  ('00000000-0000-0000-0000-0000000e0007', '00000000-0000-0000-0000-000000000020', 'owner'),
  ('00000000-0000-0000-0000-0000000e0007', '00000000-0000-0000-0000-0000000e0030', 'owner'),
  ('00000000-0000-0000-0000-0000000e0006', '00000000-0000-0000-0000-0000000e0030', 'member');
insert into athlete_guardians (org_id, athlete_id, user_id, relationship) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-0000000e0004', 'parent'),
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-0000000e0006', 'parent');
-- The athlete-side rows an Athlete login reads, so its loop is not empty.
insert into athlete_messages (org_id, athlete_id, author_id, body) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-0000000e0001', 'Admin note on the thread'),
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000111', '00000000-0000-0000-0000-0000000e0001', 'Second athlete thread');
insert into athlete_message_reads (org_id, athlete_id, user_id) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-0000000e0004'),
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-0000000e0002');
insert into athlete_checkins (org_id, athlete_id, advisor_id, kind, notes) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-0000000e0002', 'call', 'View as check-in');
insert into athlete_notes (org_id, athlete_id, author_id, body) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000110', '00000000-0000-0000-0000-0000000e0001', 'View as staff note');

-- ── The shape, asked of the catalog ──────────────────────────────────
-- Not of the migration's text: a policy made later, in a DO loop or in a
-- file that never heard of View As, is caught here or nowhere.
--
-- 1. Every INSERT, UPDATE and DELETE policy in public and on
--    storage.objects carries the gate. A write policy without it is a
--    door a viewing Admin walks through.
-- 2. No SELECT policy reads auth.uid() but the one that must not follow
--    the switch (view_as_sessions_read). One that does is a read policy
--    still answering for the Admin while the screen says it answers for
--    someone else.
-- 3. No helper in private reads auth.uid() but the four that define the
--    identity. The nine access helpers read _effective_uid().
-- 4. Every function in public that writes or reads as the caller is
--    either View As itself or refuses while viewing (create_org,
--    log_family_message, submit_assignment) or reads the effective
--    identity (member_giving). SECURITY DEFINER bypasses every policy, so
--    only the function's own check stands in front of it.
do $$
declare
  ungated text[];
  reading text[];
  helpers text[];
  fns text[];
  n int;
begin
  select coalesce(array_agg(pol.schemaname || '.' || pol.tablename || '.' || pol.policyname order by pol.tablename, pol.policyname), '{}') into ungated
    from pg_policies pol
    where pol.schemaname in ('public', 'storage')
      and pol.cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
      and coalesce(pol.qual, '') || coalesce(pol.with_check, '') not like '%_viewing()%';
  if array_length(ungated, 1) > 0 then
    raise exception 'FAIL: % write polic(ies) without "not private._viewing()": %', array_length(ungated, 1), array_to_string(ungated, ', ');
  end if;
  select count(*) into n from pg_policies pol where pol.schemaname in ('public', 'storage') and pol.cmd in ('INSERT', 'UPDATE', 'DELETE');
  if n < 80 then raise exception 'FAIL: the catalog check looked at only % write policies', n; end if;

  -- The gate is an initplan, "(select private._viewing())", not a bare
  -- call: a bare STABLE function in a policy runs once per row, and a
  -- 50,000 row delete then took 9 seconds instead of 21 ms.
  select coalesce(array_agg(pol.schemaname || '.' || pol.tablename || '.' || pol.policyname order by pol.tablename, pol.policyname), '{}') into ungated
    from pg_policies pol
    where pol.schemaname in ('public', 'storage')
      and pol.cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
      and coalesce(pol.qual, '') || coalesce(pol.with_check, '') !~* 'select\s+private\._viewing\(\)';
  if array_length(ungated, 1) > 0 then
    raise exception 'FAIL: % write polic(ies) gate on a bare private._viewing() (called once per row), wrap it as (select private._viewing()): %', array_length(ungated, 1), array_to_string(ungated, ', ');
  end if;

  -- Every ordinary table in public has row level security on. A table
  -- without it is written and read by any signed-in role whatever the
  -- policies say, so a viewing Admin would walk through it, and it is in
  -- none of the loops below (they are taken from the tables that have RLS).
  select coalesce(array_agg(c.relname order by c.relname), '{}') into reading
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  if array_length(reading, 1) > 0 then
    raise exception 'FAIL: table(s) in public with row level security off, outside every View As guarantee: %', array_to_string(reading, ', ');
  end if;
  reading := '{}';

  select coalesce(array_agg(pol.tablename || '.' || pol.policyname), '{}') into reading
    from pg_policies pol
    where pol.schemaname in ('public', 'storage')
      and pol.cmd = 'SELECT'
      and coalesce(pol.qual, '') like '%auth.uid()%'
      and pol.policyname <> 'view_as_sessions_read';
  if array_length(reading, 1) > 0 then
    raise exception 'FAIL: read polic(ies) still reading auth.uid() instead of the effective identity: %', array_to_string(reading, ', ');
  end if;

  select coalesce(array_agg(p.proname order by p.proname), '{}') into helpers
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'private' and p.prokind = 'f'
      and p.prosrc like '%auth.uid()%'
      and p.proname not in (
        -- The identity itself, and the one owner lookup that must use the
        -- real caller.
        '_view_target', '_view_org', '_effective_uid', '_owner_org_ids',
        -- Writers that sign a line as the real caller, and whose only
        -- callers are guarded: submit_assignment (checked below) and the
        -- honesty triggers on writes a viewing Admin cannot make.
        'log_assignment_submitted', 'log_family_document_sent', 'documents_ready_by_approver', 'activity_is_honest', 'assignment_is_honest');
  if array_length(helpers, 1) > 0 then
    raise exception 'FAIL: private function(s) still reading auth.uid() directly: %', array_to_string(helpers, ', ');
  end if;
  select count(*) into n from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'private' and p.proname in ('_any_org_ids', '_family_athlete_ids', '_family_org_ids', '_family_staff_ids', '_family_staff_rows', '_member_org_ids', '_observer_org_ids', '_observer_staff_rows', '_staff_org_ids')
      and p.prosrc like '%_effective_uid()%';
  if n <> 9 then raise exception 'FAIL: % of the 9 access helpers read the effective identity', n; end if;

  select coalesce(array_agg(p.proname order by p.proname), '{}') into fns
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.prokind = 'f'
      and p.prosrc like '%auth.uid()%'
      and p.prosrc not like '%_viewing()%'
      and p.prosrc not like '%_effective_uid()%'
      and p.proname not in ('start_view_as', 'end_view_as');
  if array_length(fns, 1) > 0 then
    raise exception 'FAIL: public function(s) that read the caller without refusing or following View As: %', array_to_string(fns, ', ');
  end if;
  -- A function in public that writes rows and does not refuse while
  -- viewing. Trigger functions run on a write that is already refused.
  select coalesce(array_agg(p.proname order by p.proname), '{}') into fns
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.prokind = 'f' and p.prosecdef
      and p.prorettype <> 'trigger'::regtype
      and p.prosrc ~* '(insert\s+into|update\s+public\.|delete\s+from)'
      and p.prosrc not like '%_viewing()%'
      and p.proname not in ('start_view_as', 'end_view_as');
  if array_length(fns, 1) > 0 then
    raise exception 'FAIL: SECURITY DEFINER function(s) that write and do not refuse while viewing: %', array_to_string(fns, ', ');
  end if;
  raise notice 'PASS: every write policy is gated, no read policy or helper reads auth.uid() but the identity itself, and every writing function refuses while viewing';
end $$;

-- The table and its grants: RLS on, one SELECT policy and nothing else,
-- nothing for anon, nothing but select for a signed-in role, the two
-- functions for signed-in callers only, the private writers for nobody.
do $$
declare cmds text[];
begin
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.view_as_sessions'::regclass) then
    raise exception 'FAIL: view_as_sessions has row level security off';
  end if;
  select coalesce(array_agg(distinct p.cmd::text), '{}') into cmds from pg_policies p where p.schemaname = 'public' and p.tablename = 'view_as_sessions';
  if cmds <> array['SELECT'] then raise exception 'FAIL: view_as_sessions policies are %, expected SELECT only', cmds; end if;
  if has_table_privilege('anon', 'public.view_as_sessions', 'select') then raise exception 'FAIL: anon can read view_as_sessions'; end if;
  if has_table_privilege('authenticated', 'public.view_as_sessions', 'insert')
     or has_table_privilege('authenticated', 'public.view_as_sessions', 'update')
     or has_table_privilege('authenticated', 'public.view_as_sessions', 'delete')
     or has_table_privilege('authenticated', 'public.view_as_sessions', 'truncate') then
    raise exception 'FAIL: a signed-in role holds a write grant on view_as_sessions';
  end if;
  if has_function_privilege('anon', 'public.start_view_as(uuid, uuid)', 'execute')
     or has_function_privilege('anon', 'public.start_view_as(uuid)', 'execute')
     or has_function_privilege('anon', 'public.end_view_as()', 'execute') then
    raise exception 'FAIL: anon can execute View As';
  end if;
  if has_function_privilege('public', 'public.start_view_as(uuid, uuid)', 'execute')
     or has_function_privilege('public', 'public.end_view_as()', 'execute') then
    raise exception 'FAIL: View As is still granted to PUBLIC';
  end if;
  if not has_function_privilege('authenticated', 'public.start_view_as(uuid, uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.end_view_as()', 'execute') then
    raise exception 'FAIL: a signed-in caller cannot execute View As';
  end if;
  if has_function_privilege('authenticated', 'private._close_view_as(uuid, boolean)', 'execute')
     or has_function_privilege('anon', 'private._close_view_as(uuid, boolean)', 'execute') then
    raise exception 'FAIL: the private session closer is callable by a client role';
  end if;
  raise notice 'PASS: view_as_sessions is select-only through policy and grant, and View As is for signed-in callers only';
end $$;

-- ── Who may start: an Admin of the org, for a member of that org ─────
-- Refused, each with its own message: a signed-out caller, a Viewer, an
-- Athlete login, a leftover staff row, an owner of another org (for a
-- Bridge person, by either form of the call), someone in no org, self, a
-- target outside the org, a target named as null. Nothing is written by
-- any refusal, and the log line for a refusal does not exist.
set role app_user;
do $$
declare
  bridge uuid := '00000000-0000-0000-0000-000000000010';
  elite uuid := '00000000-0000-0000-0000-000000000020';
  a1 uuid := '00000000-0000-0000-0000-0000000e0001';
  a2 uuid := '00000000-0000-0000-0000-0000000e0002';
  v uuid := '00000000-0000-0000-0000-0000000e0003';
  f uuid := '00000000-0000-0000-0000-0000000e0004';
  callers uuid[] := array[
    '00000000-0000-0000-0000-0000000e0003',  -- a Viewer
    '00000000-0000-0000-0000-0000000e0004',  -- an Athlete login
    '00000000-0000-0000-0000-0000000e0005',  -- a leftover staff row
    '00000000-0000-0000-0000-0000000e0007',  -- an owner of other orgs
    '00000000-0000-0000-0000-0000000e0008']; -- in no org
  who uuid;
  n int;
begin
  -- Signed out.
  perform set_test_user(null);
  begin
    perform start_view_as(bridge, v);
    raise exception 'FAIL: a signed-out caller started View As';
  exception when insufficient_privilege then null;
  end;
  begin
    perform end_view_as();
    raise exception 'FAIL: a signed-out caller ended View As';
  exception when insufficient_privilege then null;
  end;

  -- The function's own owner check has to be what stops these. The
  -- table's trigger would also refuse a non-owner, as a second lock, but
  -- a function that leaned on it would be one edit from a hole, so an
  -- answer from the trigger fails here.
  foreach who in array callers loop
    perform set_test_user(who);
    begin
      perform start_view_as(bridge, a2);
      raise exception 'FAIL: % started View As on Bridge', who;
    exception when insufficient_privilege then null;
              when check_violation then raise exception 'FAIL: % was stopped by the table''s trigger, not by start_view_as itself', who;
    end;
    begin
      perform start_view_as(bridge, v);
      raise exception 'FAIL: % started View As on a Bridge Viewer', who;
    exception when insufficient_privilege then null;
              when check_violation then raise exception 'FAIL: % was stopped by the table''s trigger, not by start_view_as itself', who;
    end;
    begin
      perform start_view_as(f);
      raise exception 'FAIL: % started View As by the one-argument form', who;
    exception when insufficient_privilege then null;
              when check_violation then raise exception 'FAIL: % was stopped by the table''s trigger, not by start_view_as itself', who;
    end;
  end loop;

  perform set_test_user(a1);
  -- Self, by both forms and in Bridge.
  begin
    perform start_view_as(bridge, a1);
    raise exception 'FAIL: an Admin viewed as themself';
  exception when check_violation then null;
  end;
  begin
    perform start_view_as(bridge, null);
    raise exception 'FAIL: a null target was accepted';
  exception when check_violation then null;
  end;
  -- Someone in a different org, and someone who is in no org.
  begin
    perform start_view_as(bridge, '00000000-0000-0000-0000-0000000e0007');
    raise exception 'FAIL: an Admin viewed as an owner of another org (named for Bridge)';
  -- Two locks on this door, each enough alone: the function's own check
  -- (42501) and the table's coherence trigger (23514). Removing either
  -- one leaves the other, so either answer is a refusal; removing both
  -- fails here.
  exception when insufficient_privilege or check_violation then null;
  end;
  begin
    perform start_view_as(bridge, '00000000-0000-0000-0000-0000000e0008');
    raise exception 'FAIL: an Admin viewed as a person in no org';
  exception when insufficient_privilege or check_violation then null;
  end;
  begin
    perform start_view_as(bridge, gen_random_uuid());
    raise exception 'FAIL: an Admin viewed as a person who does not exist';
  exception when insufficient_privilege or check_violation then null;
  end;
  -- An org the caller does not own, for a person who is in it.
  begin
    perform start_view_as(elite, '00000000-0000-0000-0000-0000000e0006');
    raise exception 'FAIL: a Bridge Admin viewed as an Elite Squad Viewer, in Elite Squad';
  exception when insufficient_privilege then null;
  end;
  begin
    perform start_view_as(null, v);
    raise exception 'FAIL: a null org was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform start_view_as('00000000-0000-0000-0000-0000000e0007');
    raise exception 'FAIL: the one-argument form found an org with a person from elsewhere';
  exception when insufficient_privilege then null;
  end;
  perform set_test_user(null);

  reset role;
  select count(*) into n from view_as_sessions;
  if n <> 0 then raise exception 'FAIL: % session row(s) exist after nothing but refusals', n; end if;
  select count(*) into n from activity_log where action in ('view_as_started', 'view_as_ended');
  if n <> 0 then raise exception 'FAIL: % View As line(s) logged after nothing but refusals', n; end if;
  raise notice 'PASS: View As is refused for a signed-out caller, a Viewer, an Athlete login, a leftover staff row, an owner of another org, someone in no org, self and a target outside the org; nothing written';
end $$;
reset role;

-- ── Start and end write their line, and the row says why it ended ────
set role app_user;
do $$
declare
  bridge uuid := '00000000-0000-0000-0000-000000000010';
  a1 uuid := '00000000-0000-0000-0000-0000000e0001';
  v uuid := '00000000-0000-0000-0000-0000000e0003';
  sid uuid; sid2 uuid; n int; s text; r text;
begin
  perform set_test_user(a1);
  sid := start_view_as(bridge, v);
  if sid is null then raise exception 'FAIL: start_view_as returned no session id'; end if;
  -- One live session: a second start is refused, by either form, and so
  -- is starting for someone else while viewing.
  begin
    perform start_view_as(bridge, '00000000-0000-0000-0000-0000000e0002');
    raise exception 'FAIL: a second View As started while one was live';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform start_view_as('00000000-0000-0000-0000-0000000e0004');
    raise exception 'FAIL: a second View As started by the one-argument form while one was live';
  exception when object_not_in_prerequisite_state then null;
  end;
  -- The Admin reads their own session while viewing (the banner needs it).
  select count(*) into n from view_as_sessions where id = sid and viewer_id = a1 and target_id = v and org_id = bridge and ended_at is null and expires_at <= now() + interval '30 minutes' and expires_at > now() + interval '29 minutes';
  if n <> 1 then raise exception 'FAIL: the Admin does not read their own live session while viewing (%)', n; end if;
  perform end_view_as();
  select count(*) into n from view_as_sessions where id = sid and ended_at is not null and end_reason = 'returned';
  if n <> 1 then raise exception 'FAIL: end_view_as did not close the session as returned'; end if;
  -- Ending again, or with nothing live, is not an error and writes nothing.
  perform end_view_as();
  perform end_view_as();
  -- After it ends, a start is allowed again, by the one-argument form too.
  sid2 := start_view_as('00000000-0000-0000-0000-0000000e0004');
  perform end_view_as();
  perform set_test_user(null);

  reset role;
  select summary into s from activity_log where subject_id = sid and action = 'view_as_started';
  if s is distinct from 'Started viewing as a Viewer' then raise exception 'FAIL: the start line reads "%"', s; end if;
  select summary into s from activity_log where subject_id = sid and action = 'view_as_ended';
  if s is distinct from 'Stopped viewing as someone else' then raise exception 'FAIL: the end line reads "%"', s; end if;
  select summary into s from activity_log where subject_id = sid2 and action = 'view_as_started';
  if s is distinct from 'Started viewing as an Athlete' then raise exception 'FAIL: the Athlete start line reads "%"', s; end if;
  select count(*) into n from activity_log where subject_id in (sid, sid2);
  if n <> 4 then raise exception 'FAIL: % line(s) for two sessions, expected 4 (a start and an end each)', n; end if;
  select count(*) into n from activity_log where subject_id in (sid, sid2) and actor_id = a1 and org_id = bridge and subject_type = 'view_as' and athlete_id is null;
  if n <> 4 then raise exception 'FAIL: a View As line is not signed by the real Admin, on the org, about no athlete'; end if;
  -- No name, id or email in a line: the sentences are literals (the
  -- activity log law holds every function that writes the log to that).
  select count(*) into n from activity_log where subject_id in (sid, sid2) and (summary ~* '[0-9a-f]{8}-' or summary like '%@%' or summary like '%View As %');
  if n <> 0 then raise exception 'FAIL: a View As line carries a name, an id or an email'; end if;
  raise notice 'PASS: start and end each write one literal line, signed by the real Admin; a second start is refused while one is live; ending twice is quiet';

  -- Another Admin as a target of the Admin role, for the Admin label.
  set role app_user;
  perform set_test_user(a1);
  sid := start_view_as(bridge, '00000000-0000-0000-0000-0000000e0002');
  perform end_view_as();
  perform set_test_user(null);
  reset role;
  select summary into s from activity_log where subject_id = sid and action = 'view_as_started';
  if s is distinct from 'Started viewing as an Admin' then raise exception 'FAIL: the Admin start line reads "%"', s; end if;
  raise notice 'PASS: a target Admin reads "an Admin" in the line';
end $$;
reset role;

-- ── Who reads view_as_sessions, and who writes it ────────────────────
-- The Admin reads their own rows and nobody else's: not another Admin's
-- of the same org, not a Viewer, not an Athlete login, not another org's
-- owner, not a leftover staff row. Nobody inserts, updates or deletes a
-- row through the API, the starting Admin included.
set role app_user;
do $$
declare
  bridge uuid := '00000000-0000-0000-0000-000000000010';
  who uuid; n int;
  readers uuid[] := array[
    '00000000-0000-0000-0000-0000000e0002', '00000000-0000-0000-0000-0000000e0003',
    '00000000-0000-0000-0000-0000000e0004', '00000000-0000-0000-0000-0000000e0005',
    '00000000-0000-0000-0000-0000000e0006', '00000000-0000-0000-0000-0000000e0007',
    '00000000-0000-0000-0000-0000000e0008'];
  writers uuid[] := array[
    '00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000e0002',
    '00000000-0000-0000-0000-0000000e0003', '00000000-0000-0000-0000-0000000e0004'];
  sid uuid;
begin
  perform set_test_user('00000000-0000-0000-0000-0000000e0001');
  select count(*) into n from view_as_sessions;
  if n <> 3 then raise exception 'FAIL: the Admin reads % of their 3 sessions', n; end if;

  foreach who in array readers loop
    perform set_test_user(who);
    select count(*) into n from view_as_sessions;
    if n <> 0 then raise exception 'FAIL: % read % view_as_sessions row(s) that are not theirs', who, n; end if;
  end loop;

  foreach who in array writers loop
    perform set_test_user(who);
    begin
      insert into view_as_sessions (org_id, viewer_id, target_id, expires_at)
        values (bridge, who, '00000000-0000-0000-0000-0000000e0003', now() + interval '10 minutes');
      raise exception 'FAIL: % inserted a view_as_sessions row directly', who;
    -- The two owners are stopped by the policy (a row that is coherent
    -- in every other way); a Viewer or an Athlete login is stopped first
    -- by the coherence trigger, which runs before the policy check.
    exception when insufficient_privilege then null;
              when check_violation then
      if who in ('00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000e0002') then
        raise exception 'FAIL: an owner''s direct insert was stopped by the trigger, not the policy (%)', who;
      end if;
    end;
  end loop;
  -- An Admin cannot end, extend or delete a row directly either: the
  -- functions are the only way.
  perform set_test_user('00000000-0000-0000-0000-0000000e0001');
  select id into sid from view_as_sessions limit 1;
  update view_as_sessions set expires_at = now() + interval '1 day' where id = sid;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Admin updated a view_as_sessions row directly'; end if;
  delete from view_as_sessions where id = sid;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an Admin deleted a view_as_sessions row directly'; end if;
  perform set_test_user(null);
  select count(*) into n from view_as_sessions;
  if n <> 0 then raise exception 'FAIL: a signed-out caller read view_as_sessions'; end if;
  raise notice 'PASS: only the starting Admin reads their sessions; nobody writes the table directly';
end $$;
reset role;

-- ── The row itself refuses a bad identity, for every writer ──────────
-- As the superuser, so no policy is what stops these: the trigger is.
-- The identity can never be set to someone outside the org, by a
-- non-owner, for more than 30 minutes, or changed after the fact.
do $$
declare
  bridge uuid := '00000000-0000-0000-0000-000000000010';
  sid uuid; stamp timestamptz;
begin
  begin
    insert into view_as_sessions (org_id, viewer_id, target_id, expires_at)
      values (bridge, '00000000-0000-0000-0000-0000000e0003', '00000000-0000-0000-0000-0000000e0002', now() + interval '10 minutes');
    raise exception 'FAIL: a Viewer was recorded as the viewer of a session';
  exception when check_violation then null;
  end;
  begin
    insert into view_as_sessions (org_id, viewer_id, target_id, expires_at)
      values (bridge, '00000000-0000-0000-0000-0000000e0004', '00000000-0000-0000-0000-0000000e0002', now() + interval '10 minutes');
    raise exception 'FAIL: an Athlete login was recorded as the viewer of a session';
  exception when check_violation then null;
  end;
  begin
    insert into view_as_sessions (org_id, viewer_id, target_id, expires_at)
      values (bridge, '00000000-0000-0000-0000-0000000e0005', '00000000-0000-0000-0000-0000000e0002', now() + interval '10 minutes');
    raise exception 'FAIL: a leftover staff row was recorded as the viewer of a session';
  exception when check_violation then null;
  end;
  begin
    insert into view_as_sessions (org_id, viewer_id, target_id, expires_at)
      values (bridge, '00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000e0007', now() + interval '10 minutes');
    raise exception 'FAIL: a target outside the org was recorded';
  exception when check_violation then null;
  end;
  begin
    insert into view_as_sessions (org_id, viewer_id, target_id, expires_at)
      values (bridge, '00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000e0008', now() + interval '10 minutes');
    raise exception 'FAIL: a person in no org was recorded as a target';
  exception when check_violation then null;
  end;
  begin
    insert into view_as_sessions (org_id, viewer_id, target_id, expires_at)
      values ('00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000e0006', now() + interval '10 minutes');
    raise exception 'FAIL: a Bridge Admin was recorded as the viewer of an Elite Squad session';
  exception when check_violation then null;
  end;
  begin
    insert into view_as_sessions (org_id, viewer_id, target_id, expires_at)
      values (bridge, '00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000e0001', now() + interval '10 minutes');
    raise exception 'FAIL: a session naming its own viewer as the target was recorded';
  exception when check_violation then null;
  end;
  begin
    insert into view_as_sessions (org_id, viewer_id, target_id, expires_at)
      values (bridge, '00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000e0003', now() + interval '31 minutes');
    raise exception 'FAIL: a session longer than 30 minutes was recorded';
  exception when check_violation then null;
  end;
  -- The clock is the server's: a start dated into the past or the future
  -- lands now.
  insert into view_as_sessions (org_id, viewer_id, target_id, started_at, expires_at)
    values (bridge, '00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000e0003', '2099-01-01', now() + interval '5 minutes')
    returning id, started_at into sid, stamp;
  if stamp > now() + interval '1 minute' or stamp < now() - interval '1 minute' then raise exception 'FAIL: a session kept the caller''s start time (%)', stamp; end if;
  -- A second live row for the same Admin is refused.
  begin
    insert into view_as_sessions (org_id, viewer_id, target_id, expires_at)
      values (bridge, '00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000e0004', now() + interval '5 minutes');
    raise exception 'FAIL: a second live session was recorded for one Admin';
  exception when unique_violation then null;
  end;
  -- Nothing but ending changes a row: not the target, not the expiry.
  begin
    update view_as_sessions set target_id = '00000000-0000-0000-0000-0000000e0002' where id = sid;
    raise exception 'FAIL: a live session was pointed at someone else';
  exception when check_violation then null;
  end;
  begin
    update view_as_sessions set expires_at = now() + interval '5 hours' where id = sid;
    raise exception 'FAIL: a live session was extended';
  exception when check_violation then null;
  end;
  update view_as_sessions set ended_at = now(), end_reason = 'returned' where id = sid;
  begin
    update view_as_sessions set ended_at = null, end_reason = null where id = sid;
    raise exception 'FAIL: an ended session was reopened';
  exception when check_violation then null;
  end;
  begin
    update view_as_sessions set end_reason = 'expired' where id = sid;
    raise exception 'FAIL: an ended session had its reason rewritten';
  exception when check_violation then null;
  end;
  delete from view_as_sessions where id = sid;
  raise notice 'PASS: the row refuses a Viewer, an Athlete login, a staff row, a target outside the org, self, a long session, a second live one and any change but ending';
end $$;

-- ── Reads while viewing equal what the target reads ──────────────────
-- The proof that matters. For every table with row level security in
-- public and for storage.objects, taken from pg_class so a table added
-- next month is in the loop without anyone editing this file, and for
-- each of the three roles View As can show:
--
--   what the Admin reads while viewing that person
--     ==  what that person reads directly
--
-- compared as a hash of every row's text in order, plus the row count,
-- and for the three member summary functions the same way. Row text is
-- stricter than ids: a column that differs fails too.
--
-- The one table left out is view_as_sessions, and it is out on purpose:
-- it answers for the real caller (an Admin must keep reading their own
-- session to see the banner and press Return), so it differs from the
-- target's by design. It is asserted on its own above.
--
-- The loop would pass if every read came back empty, so it also asserts
-- that most tables held rows for the Admin and Viewer targets, that the
-- Athlete login saw rows in the athlete-side tables, and that viewing
-- someone changed what the Admin read (the Admin's own hash is not the
-- Athlete's).
create function public.zz_view_hash(p_org uuid, p_athletes uuid[]) returns jsonb
  language plpgsql as $$
declare
  t record;
  h text;
  n bigint;
  a uuid;
  out jsonb := '{}';
begin
  for t in
    select ns.nspname || '.' || c.relname as q
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where c.relkind = 'r' and c.relrowsecurity
      and (ns.nspname = 'public' or (ns.nspname = 'storage' and c.relname = 'objects'))
      and c.relname <> 'view_as_sessions'
    order by 1
  loop
    execute format('select md5(coalesce(string_agg(x::text, E''\n'' order by x::text), '''')), count(*) from %s x', t.q) into h, n;
    out := out || jsonb_build_object(t.q, jsonb_build_array(h, n));
  end loop;
  select md5(coalesce(string_agg(r::text, E'\n' order by r::text), '')), count(*) into h, n from member_program(p_org) r;
  out := out || jsonb_build_object('rpc.member_program', jsonb_build_array(h, n));
  select md5(coalesce(string_agg(r::text, E'\n' order by r::text), '')), count(*) into h, n
    from unnest(p_athletes) a2, lateral member_program_schools(p_org, a2) r;
  out := out || jsonb_build_object('rpc.member_program_schools', jsonb_build_array(h, n));
  select md5(coalesce(member_giving(p_org)::text, '')), case when member_giving(p_org) is null then 0 else 1 end into h, n;
  out := out || jsonb_build_object('rpc.member_giving', jsonb_build_array(h, n));
  return out;
end $$;

-- The keys whose hash or count differ between two of the above.
create function public.zz_view_diff(a jsonb, b jsonb) returns text[]
  language sql immutable as $$
  select coalesce(array_agg(k order by k), '{}')
  from (select jsonb_object_keys(a) as k union select jsonb_object_keys(b)) keys
  where (a -> k) is distinct from (b -> k)
$$;
grant execute on function public.zz_view_hash(uuid, uuid[]) to app_user;
grant execute on function public.zz_view_diff(jsonb, jsonb) to app_user;

create table zz_view_results (label text primary key, hashes jsonb not null);
grant select, insert on zz_view_results to app_user;

set role app_user;
do $$
declare
  bridge uuid := '00000000-0000-0000-0000-000000000010';
  a1 uuid := '00000000-0000-0000-0000-0000000e0001';
  athletes uuid[];
  tgt record;
  viewing jsonb;
  direct jsonb;
  diff text[];
  own jsonb;
  nonempty int;
  tables int;
  athlete_side int;
begin
  perform set_test_user(a1);
  select array_agg(id) into athletes from athletes where org_id = bridge;
  own := zz_view_hash(bridge, athletes);
  insert into zz_view_results values ('own', own);
  select count(*) into tables from jsonb_object_keys(own);
  if tables < 40 then raise exception 'FAIL: the loop hashed only % tables and functions', tables; end if;

  for tgt in
    select * from (values
      ('admin',   '00000000-0000-0000-0000-0000000e0002'::uuid),
      ('viewer',  '00000000-0000-0000-0000-0000000e0003'::uuid),
      ('athlete', '00000000-0000-0000-0000-0000000e0004'::uuid)) as v(label, id)
  loop
    perform set_test_user(a1);
    perform start_view_as(bridge, tgt.id);
    viewing := zz_view_hash(bridge, athletes);

    -- The target reads directly while the Admin's session is still live,
    -- so both reads see the same activity log (the start line is in it,
    -- the end line is not yet). A session is the Admin's, not the
    -- target's: it changes nothing for the person being viewed.
    perform set_test_user(tgt.id);
    direct := zz_view_hash(bridge, athletes);
    perform set_test_user(a1);
    perform end_view_as();
    perform set_test_user(null);

    diff := zz_view_diff(viewing, direct);
    if array_length(diff, 1) > 0 then
      raise exception 'FAIL: viewing as the % differs from what they read directly in: %', tgt.label, array_to_string(diff, ', ');
    end if;
    insert into zz_view_results values (tgt.label, direct);

    select count(*) into nonempty from jsonb_each(direct) e where (e.value -> 1)::text::bigint > 0;
    raise notice 'PASS: viewing as the % reads exactly what they read directly, on % tables and functions (% with rows)', tgt.label, tables, nonempty;
  end loop;
end $$;
reset role;

-- Not vacuous: rows on most tables for the Admin and the Viewer, the
-- Athlete login's own athlete-side rows, and a different answer from the
-- Admin's own.
do $$
declare
  own jsonb; adm jsonb; vw jsonb; ath jsonb;
  n_adm int; n_vw int; n_ath int;
begin
  select hashes into own from zz_view_results where label = 'own';
  select hashes into adm from zz_view_results where label = 'admin';
  select hashes into vw from zz_view_results where label = 'viewer';
  select hashes into ath from zz_view_results where label = 'athlete';
  select count(*) into n_adm from jsonb_each(adm) e where (e.value -> 1)::text::bigint > 0;
  select count(*) into n_vw from jsonb_each(vw) e where (e.value -> 1)::text::bigint > 0;
  select count(*) into n_ath from jsonb_each(ath) e where (e.value -> 1)::text::bigint > 0;
  if n_adm < 25 then raise exception 'FAIL: the Admin target read rows on only % tables, the loop is too thin', n_adm; end if;
  if n_vw < 5 then raise exception 'FAIL: the Viewer target read rows on only % tables', n_vw; end if;
  if n_ath < 8 then raise exception 'FAIL: the Athlete target read rows on only % tables', n_ath; end if;
  if (ath -> 'public.athletes' -> 1)::text::bigint <> 1 then raise exception 'FAIL: the Athlete login did not read exactly its one athlete (%)', ath -> 'public.athletes' -> 1; end if;
  if (ath -> 'public.athlete_guardians' -> 1)::text::bigint <> 1 then raise exception 'FAIL: the Athlete login did not read exactly its own guardian link'; end if;
  if (vw -> 'public.athletes' -> 1)::text::bigint <> 0 then raise exception 'FAIL: the Viewer read athlete rows'; end if;
  if (vw -> 'rpc.member_program' -> 1)::text::bigint = 0 then raise exception 'FAIL: the Viewer read no program rows through member_program'; end if;
  if (adm -> 'public.athletes' -> 1)::text::bigint < 2 then raise exception 'FAIL: the Admin target read fewer than 2 athletes'; end if;
  if array_length(zz_view_diff(own, ath), 1) is null then raise exception 'FAIL: the Admin''s own reads equal the Athlete login''s, so nothing showed that viewing switched anything'; end if;
  if array_length(zz_view_diff(adm, vw), 1) is null then raise exception 'FAIL: the Admin target and the Viewer target read the same'; end if;
  raise notice 'PASS: the equivalence loop is not vacuous (Admin target % tables with rows, Viewer target %, Athlete target %)', n_adm, n_vw, n_ath;
end $$;

-- ── While viewing, every write is refused ────────────────────────────
-- For every table with row level security and for storage.objects,
-- again from pg_class: as the Admin, viewing each of the three roles, an
-- INSERT (a real row of the table, copied from a sample taken here as the
-- superuser), an UPDATE of every row the Admin can see and a DELETE of
-- every row the Admin can see. The insert must be refused by the
-- policy (42501), the update and the delete must affect 0 rows. Every
-- statement runs in a block that is rolled back, so nothing the loop
-- reaches survives it.
--
-- The same probe is run once as the target Admin directly, not viewing,
-- as the control: on how many tables does the same statement get
-- through? Without the control the loop could be refused for a reason
-- that has nothing to do with the gate (a table with no rows, a role
-- with no policy). The control has to reach most tables, and the
-- viewing run has to reach none.
create table zz_samples (q text primary key, row_json jsonb not null);
do $$
declare
  t record;
  smp jsonb;
begin
  for t in
    select ns.nspname || '.' || c.relname as q,
           exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id' and a.attnum > 0 and not a.attisdropped) as has_org
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where c.relkind = 'r' and c.relrowsecurity
      and (ns.nspname = 'public' or (ns.nspname = 'storage' and c.relname = 'objects'))
    order by 1
  loop
    if t.has_org then
      execute format('select to_jsonb(x) from %s x order by (x.org_id = %L) desc limit 1', t.q, '00000000-0000-0000-0000-000000000010') into smp;
    else
      execute format('select to_jsonb(x) from %s x limit 1', t.q) into smp;
    end if;
    if smp is not null then insert into zz_samples values (t.q, smp); end if;
  end loop;
end $$;
-- A guardian link is coherence-checked by a trigger that runs before the
-- policy does (the person must be a family member of the athlete's org),
-- and by now the first link the query finds belongs to someone whose
-- membership an earlier block removed. This one is whole.
update zz_samples set row_json = (select to_jsonb(g) from athlete_guardians g where g.user_id = '00000000-0000-0000-0000-0000000e0004')
  where q = 'public.athlete_guardians';
-- A doc_approvers row is coherence-checked by a trigger that runs before the
-- policy does (the person must be an Admin of the row's org); the copied row's
-- person is not one in this seed, so it would be refused for that and prove
-- nothing about the gate. This one is whole: the Bridge owner.
update zz_samples set row_json = jsonb_set(jsonb_set(row_json, '{org_id}', to_jsonb('00000000-0000-0000-0000-000000000010'::text)), '{user_id}', to_jsonb('00000000-0000-0000-0000-0000000e0001'::text))
  where q = 'public.doc_approvers';
grant select on zz_samples to app_user;

create function public.zz_write_probe(p_uid uuid) returns jsonb
  language plpgsql as $$
declare
  t record;
  out jsonb := '{}';
  smp jsonb;
  ins text;
  upd text;
  del text;
  n bigint;
begin
  for t in
    select ns.nspname || '.' || c.relname as q,
           (select a.attname from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' order by a.attnum limit 1) as col,
           -- Generated columns cannot be given a value, so the copy leaves them out.
           (select string_agg(quote_ident(a.attname), ', ' order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = '') as cols
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where c.relkind = 'r' and c.relrowsecurity
      and (ns.nspname = 'public' or (ns.nspname = 'storage' and c.relname = 'objects'))
    order by 1
  loop
    select s.row_json into smp from zz_samples s where s.q = t.q;
    ins := 'no sample'; upd := '?'; del := '?';
    if smp is not null then
      -- A copied row is signed by whoever wrote it. Several insert
      -- policies want the row signed by the caller, so a foreign
      -- signature would be refused for that and prove nothing about the
      -- gate. The signature columns are set to the caller.
      if smp ? 'author_id' then smp := jsonb_set(smp, '{author_id}', to_jsonb(p_uid)); end if;
      if smp ? 'actor_id' then smp := jsonb_set(smp, '{actor_id}', to_jsonb(p_uid)); end if;
      if smp ? 'created_by' then smp := jsonb_set(smp, '{created_by}', to_jsonb(p_uid)); end if;
      if smp ? 'advisor_id' then smp := jsonb_set(smp, '{advisor_id}', 'null'::jsonb); end if;
      if t.q = 'public.athlete_message_reads' then smp := jsonb_set(smp, '{user_id}', to_jsonb(p_uid)); end if;
      begin
        execute format('insert into %s (%s) select %s from jsonb_populate_record(null::%s, $1)', t.q, t.cols, t.cols, t.q) using smp;
        ins := 'reached';
        raise exception using errcode = 'ZZ001', message = 'rolled back on purpose';
      exception
        when sqlstate 'ZZ001' then null;
        when insufficient_privilege then ins := 'refused';
        when others then ins := 'error ' || sqlstate;
      end;
    end if;
    begin
      execute format('update %s set %I = %I', t.q, t.col, t.col);
      get diagnostics n = row_count;
      upd := n::text;
      raise exception using errcode = 'ZZ001', message = 'rolled back on purpose';
    exception
      when sqlstate 'ZZ001' then null;
      when others then upd := 'error ' || sqlstate;
    end;
    begin
      execute format('delete from %s', t.q);
      get diagnostics n = row_count;
      del := n::text;
      raise exception using errcode = 'ZZ001', message = 'rolled back on purpose';
    exception
      when sqlstate 'ZZ001' then null;
      when others then del := 'error ' || sqlstate;
    end;
    out := out || jsonb_build_object(t.q, jsonb_build_array(ins, upd, del));
  end loop;
  return out;
end $$;
grant execute on function public.zz_write_probe(uuid) to app_user;

set role app_user;
do $$
declare
  bridge uuid := '00000000-0000-0000-0000-000000000010';
  a1 uuid := '00000000-0000-0000-0000-0000000e0001';
  a2 uuid := '00000000-0000-0000-0000-0000000e0002';
  tgt record;
  probe jsonb;
  control jsonb;
  r record;
  bad text[];
  reached_ins int; reached_upd int; reached_del int;
  tables int; no_sample text[];
begin
  -- The control: the target Admin, not viewing.
  perform set_test_user(a2);
  control := zz_write_probe(a2);
  select count(*) into reached_ins from jsonb_each(control) e where e.value ->> 0 <> 'refused' and e.value ->> 0 <> 'no sample';
  select count(*) into reached_upd from jsonb_each(control) e where e.value ->> 1 <> '0';
  select count(*) into reached_del from jsonb_each(control) e where e.value ->> 2 <> '0';
  if reached_ins < 20 or reached_upd < 20 or reached_del < 15 then
    raise exception 'FAIL: the control Admin got an insert through on % tables, an update on % and a delete on % (expected at least 20, 20 and 15), so the write loop proves too little', reached_ins, reached_upd, reached_del;
  end if;
  raise notice 'INFO: the control Admin, not viewing, gets an insert through on % tables, an update on % and a delete on %', reached_ins, reached_upd, reached_del;
  raise notice 'INFO: tables where the control insert is itself refused (no client insert policy at all, as the shared directory is written by the service role, or a signature a copied row cannot carry; the catalog check holds the gate on any policy that exists): %',
    (select string_agg(e.key, ', ' order by e.key) from jsonb_each(control) e where e.value ->> 0 = 'refused');

  for tgt in
    select * from (values
      ('admin',   '00000000-0000-0000-0000-0000000e0002'::uuid),
      ('viewer',  '00000000-0000-0000-0000-0000000e0003'::uuid),
      ('athlete', '00000000-0000-0000-0000-0000000e0004'::uuid)) as v(label, id)
  loop
    perform set_test_user(a1);
    perform start_view_as(bridge, tgt.id);
    probe := zz_write_probe(a1);
    perform end_view_as();

    bad := '{}';
    for r in select * from jsonb_each(probe) loop
      if r.value ->> 0 not in ('refused', 'no sample') then bad := bad || (r.key || ' insert: ' || (r.value ->> 0)); end if;
      if r.value ->> 1 <> '0' then bad := bad || (r.key || ' update: ' || (r.value ->> 1)); end if;
      if r.value ->> 2 <> '0' then bad := bad || (r.key || ' delete: ' || (r.value ->> 2)); end if;
    end loop;
    if array_length(bad, 1) > 0 then
      raise exception 'FAIL: viewing as the % let a write through: %', tgt.label, array_to_string(bad, '; ');
    end if;
    select count(*) into tables from jsonb_object_keys(probe);
    select coalesce(array_agg(e.key order by e.key), '{}') into no_sample from jsonb_each(probe) e where e.value ->> 0 = 'no sample';
    raise notice 'PASS: viewing as the %, an insert, an update and a delete on each of % tables were all refused or affected 0 rows (no sample row, insert not probed: %)', tgt.label, tables, coalesce(array_to_string(no_sample, ', '), 'none');
  end loop;
  perform set_test_user(null);
end $$;
reset role;

-- A viewing Admin's storage insert, the one write the documents bucket
-- allows an Admin, in the org's own folder. Refused while viewing (as an
-- Admin and as an Athlete login into its family folder); allowed the
-- moment the session ends, so the refusal is the gate and not the path.
set role app_user;
do $$
declare
  bridge uuid := '00000000-0000-0000-0000-000000000010';
  a1 uuid := '00000000-0000-0000-0000-0000000e0001';
  n int;
begin
  perform set_test_user(a1);
  perform start_view_as(bridge, '00000000-0000-0000-0000-0000000e0002');
  begin
    insert into storage.objects (bucket_id, name, owner) values ('documents', bridge::text || '/viewas-probe/a.pdf', a1);
    raise exception 'FAIL: an Admin viewing another Admin inserted a storage object';
  exception when insufficient_privilege then null;
  end;
  delete from storage.objects where bucket_id = 'documents' and name like bridge::text || '/%';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a viewing Admin deleted % storage object(s)', n; end if;
  perform end_view_as();
  perform start_view_as(bridge, '00000000-0000-0000-0000-0000000e0004');
  begin
    insert into storage.objects (bucket_id, name, owner) values ('documents', bridge::text || '/family/viewas-probe/a.pdf', '00000000-0000-0000-0000-0000000e0004');
    raise exception 'FAIL: an Admin viewing an Athlete login inserted into the family folder';
  exception when insufficient_privilege then null;
  end;
  perform end_view_as();
  -- Control: with no session the same insert succeeds (and is undone).
  begin
    insert into storage.objects (bucket_id, name, owner) values ('documents', bridge::text || '/viewas-probe/a.pdf', a1);
    raise exception using errcode = 'ZZ001', message = 'rolled back on purpose';
  exception when sqlstate 'ZZ001' then null;
    when insufficient_privilege then raise exception 'FAIL: the control storage insert was refused with no session, so the refusal above proves nothing';
  end;
  perform set_test_user(null);
  raise notice 'PASS: the storage insert is refused while viewing and allowed the moment the session ends';
end $$;
reset role;

-- The functions that are not policies, called as the Admin while viewing
-- the person each of them would accept: create_org (an Admin is an
-- owner, so it would pass), log_family_message and submit_assignment (an
-- Athlete login), refused; the same calls with no session are not
-- refused for viewing (they reach their own checks instead).
set role app_user;
do $$
declare
  bridge uuid := '00000000-0000-0000-0000-000000000010';
  a1 uuid := '00000000-0000-0000-0000-0000000e0001';
  msg text; n int;
  after_orgs int;
begin
  perform set_test_user(a1);

  perform start_view_as(bridge, '00000000-0000-0000-0000-0000000e0002');
  begin
    perform create_org('Viewing Made This', 'viewing-made-this');
    raise exception 'FAIL: create_org ran while viewing';
  exception when insufficient_privilege then
    get stacked diagnostics msg = message_text;
    if msg not like '%read only while viewing%' then raise exception 'FAIL: create_org refused for another reason: %', msg; end if;
  end;
  perform end_view_as();

  perform start_view_as(bridge, '00000000-0000-0000-0000-0000000e0004');
  begin
    perform submit_assignment('00000000-0000-0000-0000-0000000a0001', 'submitted while viewing', null, null, null, null);
    raise exception 'FAIL: submit_assignment ran while viewing as an Athlete login';
  exception when insufficient_privilege then
    get stacked diagnostics msg = message_text;
    if msg not like '%read only while viewing%' then raise exception 'FAIL: submit_assignment refused for another reason: %', msg; end if;
  end;
  begin
    perform log_family_message('00000000-0000-0000-0000-000000000110');
    raise exception 'FAIL: log_family_message ran while viewing as an Athlete login';
  exception when insufficient_privilege then
    get stacked diagnostics msg = message_text;
    if msg not like '%read only while viewing%' then raise exception 'FAIL: log_family_message refused for another reason: %', msg; end if;
  end;
  perform end_view_as();
  perform set_test_user(null);

  reset role;
  select count(*) into after_orgs from orgs where slug = 'viewing-made-this';
  if after_orgs <> 0 then raise exception 'FAIL: viewing created an org'; end if;
  select count(*) into n from assignments where id = '00000000-0000-0000-0000-0000000a0001' and status = 'assigned';
  if n <> 1 then raise exception 'FAIL: viewing changed an assignment'; end if;

  -- The refusal is the viewing, not the function's own checks: as the
  -- Athlete login itself the same call gets past the viewing check (it
  -- stops at the next one, the message it has to have written).
  set role app_user;
  perform set_test_user('00000000-0000-0000-0000-0000000e0004');
  begin
    perform log_family_message('00000000-0000-0000-0000-000000000110');
    raise exception 'FAIL: log_family_message logged with no unlogged message';
  exception when insufficient_privilege then
    get stacked diagnostics msg = message_text;
    if msg like '%while viewing%' then raise exception 'FAIL: the Athlete login itself was told it is viewing'; end if;
  end;
  perform set_test_user(null);
  raise notice 'PASS: create_org, submit_assignment and log_family_message refuse while viewing, and only for that reason';
end $$;
reset role;

-- ── Someone in two orgs shows the Admin one of them ──────────────────
-- e0006 is an Athlete login in Bridge and a Viewer in two Elite orgs.
-- Viewing them from Bridge shows what they read in Bridge and nothing of
-- Elite: the Admin owns Bridge, not Elite, and View As does not widen
-- that. Read directly, the same person reads Elite too (the control).
set role app_user;
do $$
declare
  bridge uuid := '00000000-0000-0000-0000-000000000010';
  elite uuid := '00000000-0000-0000-0000-000000000020';
  a1 uuid := '00000000-0000-0000-0000-0000000e0001';
  x uuid := '00000000-0000-0000-0000-0000000e0007';
  m uuid := '00000000-0000-0000-0000-0000000e0006';
  n int; n_direct int; sid uuid;
begin
  -- Direct: the control.
  perform set_test_user(m);
  select count(*) into n_direct from member_program(elite);
  if n_direct = 0 then raise exception 'FAIL: the control person reads no Elite Squad program directly'; end if;
  select count(*) into n_direct from org_members where org_id <> bridge;
  if n_direct = 0 then raise exception 'FAIL: the control person reads no membership outside Bridge directly'; end if;
  select count(*) into n_direct from orgs where id <> bridge;
  if n_direct = 0 then raise exception 'FAIL: the control person reads no org but Bridge directly'; end if;

  perform set_test_user(a1);
  sid := start_view_as(m);
  select count(*) into n from member_program(elite);
  if n <> 0 then raise exception 'FAIL: viewing a person from Bridge read % Elite Squad program row(s)', n; end if;
  select count(*) into n from org_members where org_id <> bridge;
  if n <> 0 then raise exception 'FAIL: viewing a person from Bridge read % membership row(s) outside Bridge', n; end if;
  select count(*) into n from orgs where id <> bridge;
  if n <> 0 then raise exception 'FAIL: viewing a person from Bridge read % org(s) outside Bridge', n; end if;
  select count(*) into n from athletes;
  if n <> 1 then raise exception 'FAIL: viewing an Athlete login read % athletes, expected the 1 they are linked to', n; end if;
  select count(*) into n from athlete_guardians where org_id <> bridge;
  if n <> 0 then raise exception 'FAIL: viewing read guardian links outside Bridge'; end if;
  perform end_view_as();

  -- An owner of two orgs the person is in must say which; naming one works.
  perform set_test_user(x);
  begin
    perform start_view_as(m);
    raise exception 'FAIL: the one-argument form guessed between two shared organizations';
  exception when check_violation then null;
  end;
  sid := start_view_as(elite, m);
  select count(*) into n from org_members where org_id <> elite;
  if n <> 0 then raise exception 'FAIL: viewing in Elite Squad read % membership row(s) outside it', n; end if;
  perform end_view_as();
  perform set_test_user(null);
  raise notice 'PASS: viewing a person in several orgs shows only the org being viewed, and a shared pair of orgs must be named';
end $$;
reset role;

-- ── The clock: 30 minutes, and what happens after ────────────────────
-- A session past its time stops applying by itself (reads and writes are
-- the Admin's own again) whether or not anything closed it. The next
-- start or end closes it, as expired, with its line. The backdating is
-- done as the superuser with the immutability trigger off for the one
-- statement, since nothing else may move a session's clock.
create function public.zz_expire(p_viewer uuid) returns void language plpgsql as $$
begin
  alter table view_as_sessions disable trigger view_as_sessions_coherent;
  update view_as_sessions set started_at = now() - interval '40 minutes', expires_at = now() - interval '10 minutes'
    where viewer_id = p_viewer and ended_at is null;
  alter table view_as_sessions enable trigger view_as_sessions_coherent;
end $$;

do $$
declare
  bridge uuid := '00000000-0000-0000-0000-000000000010';
  a1 uuid := '00000000-0000-0000-0000-0000000e0001';
  f uuid := '00000000-0000-0000-0000-0000000e0004';
  v uuid := '00000000-0000-0000-0000-0000000e0003';
  sid uuid; sid2 uuid; n int; own_athletes int; s text; r text;
begin
  -- The Admin's own count of Bridge athletes.
  select count(*) into own_athletes from athletes where org_id = bridge and deleted_at is null;
  set local role app_user;
  perform set_test_user(a1);
  sid := start_view_as(bridge, f);
  select count(*) into n from athletes;
  if n <> 1 then raise exception 'FAIL: viewing an Athlete login read % athletes before the clock ran out', n; end if;
  reset role;
  perform zz_expire(a1);

  set local role app_user;
  perform set_test_user(a1);
  select count(*) into n from athletes where org_id = bridge and deleted_at is null;
  if n <> own_athletes then raise exception 'FAIL: an expired session still answered for the Athlete login (% athletes, expected the Admin''s own %)', n, own_athletes; end if;
  if private._viewing() then raise exception 'FAIL: _viewing() is true after expiry'; end if;
  -- And the Admin writes as themself again: the gate lifts with the session.
  begin
    insert into athlete_notes (org_id, athlete_id, author_id, body)
      values (bridge, '00000000-0000-0000-0000-000000000110', a1, 'written after the session expired');
    raise exception using errcode = 'ZZ001', message = 'rolled back on purpose';
  exception when sqlstate 'ZZ001' then null;
    when insufficient_privilege then raise exception 'FAIL: an Admin whose session expired is still refused writes';
  end;
  -- The row is still open until the next start or end closes it.
  select count(*) into n from view_as_sessions where id = sid and ended_at is null;
  if n <> 1 then raise exception 'FAIL: the expired row was closed with nobody asking'; end if;

  -- The next start closes it as expired, with its line, and opens a new one.
  sid2 := start_view_as(bridge, v);
  select count(*) into n from view_as_sessions where id = sid and ended_at is not null and end_reason = 'expired';
  if n <> 1 then raise exception 'FAIL: starting again did not close the expired session as expired'; end if;
  select count(*) into n from view_as_sessions where id = sid2 and ended_at is null and expires_at > now() + interval '29 minutes';
  if n <> 1 then raise exception 'FAIL: the new session is not live for 30 minutes'; end if;
  perform end_view_as();
  perform set_test_user(null);
  reset role;
  select count(*) into n from activity_log where subject_id = sid and action = 'view_as_ended' and summary = 'Viewing as someone else ended after 30 minutes';
  if n <> 1 then raise exception 'FAIL: the lazy expiry wrote % end line(s), expected 1', n; end if;

  -- end_view_as on an expired, unclosed session says expired, not returned.
  set local role app_user;
  perform set_test_user(a1);
  sid := start_view_as(bridge, f);
  reset role;
  perform zz_expire(a1);
  set local role app_user;
  perform set_test_user(a1);
  perform end_view_as();
  perform set_test_user(null);
  reset role;
  select end_reason into r from view_as_sessions where id = sid;
  if r is distinct from 'expired' then raise exception 'FAIL: ending an expired session recorded "%"', r; end if;
  select count(*) into n from activity_log where subject_id = sid and action = 'view_as_ended';
  if n <> 1 then raise exception 'FAIL: ending an expired session wrote % line(s)', n; end if;
  raise notice 'PASS: a session stops applying at 30 minutes by itself, the next start or end closes it as expired with its line, and the Admin writes as themself again';
end $$;

-- A session lives only as long as what it stands on: the Admin an owner,
-- the target a member. Demote the Admin, or remove the target, and the
-- effect stops at once; restore either and a still-open session applies
-- again until its own time is up.
do $$
declare
  bridge uuid := '00000000-0000-0000-0000-000000000010';
  a1 uuid := '00000000-0000-0000-0000-0000000e0001';
  v uuid := '00000000-0000-0000-0000-0000000e0003';
  n int; viewing boolean;
begin
  set local role app_user;
  perform set_test_user(a1);
  perform start_view_as(bridge, v);
  select private._viewing() into viewing;
  if not viewing then raise exception 'FAIL: not viewing right after start'; end if;
  reset role;

  update org_members set role = 'member' where user_id = a1 and org_id = bridge;
  set local role app_user;
  perform set_test_user(a1);
  select private._viewing() into viewing;
  if viewing then raise exception 'FAIL: a demoted Admin is still viewing'; end if;
  select count(*) into n from athletes;
  if n <> 0 then raise exception 'FAIL: a demoted Admin read % athletes through a session', n; end if;
  reset role;
  update org_members set role = 'owner' where user_id = a1 and org_id = bridge;

  delete from org_members where user_id = v and org_id = bridge;
  set local role app_user;
  perform set_test_user(a1);
  select private._viewing() into viewing;
  if viewing then raise exception 'FAIL: a removed target is still being viewed'; end if;
  reset role;
  insert into org_members (user_id, org_id, role) values (v, bridge, 'member');

  set local role app_user;
  perform set_test_user(a1);
  perform end_view_as();
  select private._viewing() into viewing;
  if viewing then raise exception 'FAIL: still viewing after Return'; end if;
  perform set_test_user(null);
  reset role;
  raise notice 'PASS: demoting the Admin or removing the target ends the effect at once';
end $$;
reset role;

-- A session whose target has left the org changes nobody's identity, but
-- it is still an open row. It must not hold the Admin's one slot: the
-- banner reads "not viewing", so no Return is on screen to close it, and
-- "already viewing, return first" would be all the Admin was told for the
-- rest of the half hour. The next start closes it, as returned, with its
-- line, and opens the new one.
do $$
declare
  bridge uuid := '00000000-0000-0000-0000-000000000010';
  a1 uuid := '00000000-0000-0000-0000-0000000e0001';
  a2 uuid := '00000000-0000-0000-0000-0000000e0002';
  v uuid := '00000000-0000-0000-0000-0000000e0003';
  dead uuid; fresh uuid; n int; r text;
begin
  set local role app_user;
  perform set_test_user(a1);
  dead := start_view_as(bridge, v);
  reset role;
  delete from org_members where user_id = v and org_id = bridge;

  set local role app_user;
  perform set_test_user(a1);
  begin
    fresh := start_view_as(bridge, a2);
  exception when object_not_in_prerequisite_state then
    raise exception 'FAIL: a session on a removed target still blocks starting another';
  end;
  perform end_view_as();
  perform set_test_user(null);
  reset role;
  insert into org_members (user_id, org_id, role) values (v, bridge, 'member');

  select end_reason into r from view_as_sessions where id = dead;
  if r is distinct from 'returned' then raise exception 'FAIL: the dead session was closed as "%", expected returned', r; end if;
  select count(*) into n from activity_log where subject_id = dead and action = 'view_as_ended' and summary = 'Stopped viewing as someone else';
  if n <> 1 then raise exception 'FAIL: closing the dead session wrote % line(s), expected 1', n; end if;
  select count(*) into n from view_as_sessions where id = fresh and target_id = a2;
  if n <> 1 then raise exception 'FAIL: the new session was not opened on the new target'; end if;
  raise notice 'PASS: a session whose target left the org does not hold the Admin''s slot';
end $$;
reset role;

-- ── Test scaffolding out, and a last look ────────────────────────────
drop function public.zz_view_hash(uuid, uuid[]);
drop function public.zz_view_diff(jsonb, jsonb);
drop function public.zz_write_probe(uuid);
drop function public.zz_expire(uuid);
drop table zz_view_results;
drop table zz_samples;
do $$
declare n int;
begin
  select count(*) into n from view_as_sessions where ended_at is null;
  if n <> 0 then raise exception 'FAIL: % View As session(s) left open by this block', n; end if;
  select count(*) into n from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname = 'public' and p.proname like 'zz\_%';
  if n <> 0 then raise exception 'FAIL: test scaffolding left in public'; end if;
  raise notice 'PASS: no session left open, no scaffolding left behind';
end $$;

\echo 'ALL 0074 ASSERTIONS PASSED'
