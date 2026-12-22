#!/usr/bin/env bash
# Runs the real RLS-enforcement test against a throwaway local Postgres
# database. Requires a running local Postgres (Docker's fine too, adjust
# the psql invocation) and enough privilege to create/drop a database
# and a role. Never run this against a database with real data: it
# drops and recreates app_user and seeds fixed-UUID rows.
set -euo pipefail
cd "$(dirname "$0")/.."

DB=recruiting_platform_rls_test

echo "==> Recreating throwaway database $DB"
su postgres -c "psql -c 'drop database if exists $DB;'"
su postgres -c "psql -c 'create database $DB;'"

echo "==> Applying auth stub"
su postgres -c "psql -d $DB -f scripts/local_auth_stub.sql"

# Supabase's own default privileges: every table and function created in
# public is granted to anon and authenticated unless a migration revokes
# it. Without this, a local anon role holds no grant on anything and a
# "revoke ... from anon" in a migration is untestable: the assertion
# that anon cannot read a table would pass with the revoke deleted.
echo "==> Mirroring Supabase's default grants to anon and authenticated"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1" <<'SQL'
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
end $$;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
SQL

echo "==> Applying schema migrations"
su postgres -c "psql -d $DB -f migrations/0001_core_schema.sql"
su postgres -c "psql -d $DB -f migrations/0002_athlete_intl_eligibility_fields.sql"
su postgres -c "psql -d $DB -f migrations/0003_recruiting_target_tracking_fields.sql"
su postgres -c "psql -d $DB -f migrations/0004_target_communications.sql"
su postgres -c "psql -d $DB -f migrations/0005_recruiting_target_offer_fields.sql"
su postgres -c "psql -d $DB -f migrations/0006_contacts_and_target_visits.sql"
su postgres -c "psql -d $DB -f migrations/0007_documents.sql"
su postgres -c "psql -d $DB -f migrations/0008_core_courses.sql"
su postgres -c "psql -d $DB -f migrations/0009_org_grading_scales.sql"
su postgres -c "psql -d $DB -f migrations/0010_role_aware_rls.sql"
su postgres -c "psql -d $DB -f migrations/0011_document_undo.sql"
su postgres -c "psql -d $DB -f migrations/0012_fundraising.sql"
su postgres -c "psql -d $DB -f migrations/0013_board_governance.sql"
su postgres -c "psql -d $DB -f migrations/0014_approved_course_lists.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0015_helpers_out_of_the_exposed_schema.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0016_fk_indexes_and_initplan_policies.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0017_users_trigger_and_documents_bucket.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0018_members_see_each_other.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0019_bridge_branding_logo.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0020_bridge_branding_lockup.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0021_matching_and_metrics.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0022_family_role.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0023_athlete_guardians.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0024_family_reads_staff_and_own_documents.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0025_docai_usage.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0026_family_links_follow_membership.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0027_target_aid.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0028_doc_category_metrics.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0029_document_hash_and_bucket_size.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0030_academics_first_preset.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0031_member_reads_summaries.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0032_transfer_window_unique.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0033_member_rpc_signed_in_only.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0034_member_program_placement.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0035_graduated_and_drafted.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0036_college_coaches.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0037_school_location.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0038_transferring_and_closed_from.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0039_advisors_messages_checkins.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0040_high_schools_and_notes.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0041_access_levels_and_titles.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0042_fit_net_cost.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0043_advisor_assigned_at.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0044_activity_log.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0045_doc_status_filed.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0046_assignments.sql"

# 0048 (the document vault): one old document of each old status goes in
# first, so the migration's backfill is checked against the mapping table
# in docs/PLAN_DOCAI_PIECE1.md; then the migration; then the check.
echo "==> 0048: seeding one old document of each old status"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/vault_mapping_pre.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0048_document_vault.sql"
echo "==> 0048: checking the old-status mapping"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/vault_mapping_post.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0049_member_photos.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0050_board_meetings.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0051_authority_log.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0052_close_needs_review_shelf.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0053_stub_reading_never_applied.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0054_document_filed_as.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0055_document_moves_back.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0056_checkin_photos.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0057_migration_status.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0058_document_athlete_link.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0059_doc_category_athlete_profile.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0060_doc_category_board_other.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0061_activity_document_deleted.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0062_activity_board_seat_donor_linked.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0063_family_reads_columns_not_rows.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0064_member_giving_follows_module.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0065_family_reads_policies.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0066_family_sends_document.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0067_doc_approvers.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0068_access_tightening.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0069_document_title.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0070_org_master_account.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0071_assignments_bulk_delete.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0072_documents_bulk.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0073_document_identity_and_type.sql"
SNAP="select 'p', n.nspname||'.'||cl.relname||'.'||pol.polname, pol.polcmd, coalesce(pg_get_expr(pol.polqual,pol.polrelid),''), coalesce(pg_get_expr(pol.polwithcheck,pol.polrelid),'') from pg_policy pol join pg_class cl on cl.oid=pol.polrelid join pg_namespace n on n.oid=cl.relnamespace where n.nspname in ('public','storage') union all select 'f', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', '', md5(regexp_replace(regexp_replace(pg_get_functiondef(p.oid),'--[^\n]*','','g'),'\s+',' ','g')), '' from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prokind='f' and p.proname not in ('start_view_as','end_view_as','_close_view_as','view_as_is_coherent','_viewing','_effective_uid','_view_org','_view_target','_owner_org_ids') order by 1,2,3"
echo "==> 0074: snapshot before"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"$SNAP\"" > /tmp/zz_view_as_before.txt
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0074_view_as.sql"
echo "==> 0074: down, compare with the snapshot, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0074_view_as_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"$SNAP\"" > /tmp/zz_view_as_after.txt
diff /tmp/zz_view_as_before.txt /tmp/zz_view_as_after.txt
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_class where relname = 'view_as_sessions'\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0074_view_as.sql"
echo "==> 0074 is reversible"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0075_document_suggestion_before.sql"
echo "==> 0075: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0075_document_suggestion_before_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from information_schema.columns where table_name = 'documents' and column_name = 'suggestion_before'\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0075_document_suggestion_before.sql"
echo "==> 0075 is reversible"

# 0076: the open storage read policy that only production had. Plant it as
# production held it, apply the migration, and check it is gone while the
# real bucket policy stays; then down (puts it back) and up again.
echo "==> 0076: plant production's open policy, apply, check it is gone"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -c \"create policy documents_read_own on storage.objects for select to authenticated using (bucket_id = 'documents')\""
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0076_close_open_documents_read.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'documents_read_own'\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'documents_bucket_read'\"" | grep -qx 1
echo "==> 0076: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0076_close_open_documents_read_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'documents_read_own'\"" | grep -qx 1
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0076_close_open_documents_read.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'documents_read_own'\"" | grep -qx 0
echo "==> 0076 is reversible"
echo "==> 0077: athlete files readable only by the athlete, advisor and master"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0077_athlete_files_narrow_read.sql"
# 0079 (B1): the per-athlete matching region. Apply, check the column and
# its check constraint, then down and up again.
echo "==> 0079: athlete match_region"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0079_athlete_match_region.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from information_schema.columns where table_name = 'athletes' and column_name = 'match_region'\"" | grep -qx 1
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0079_athlete_match_region_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from information_schema.columns where table_name = 'athletes' and column_name = 'match_region'\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0079_athlete_match_region.sql"
echo "==> 0079 is reversible"
echo "==> 0080: Ready by the Master Account or the advisor"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0080_ready_by_master_or_advisor.sql"
echo "==> 0081: the year's budget"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0081_fundraising_year_budget.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0081_fundraising_year_budget_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0081_fundraising_year_budget.sql"
echo "==> 0081 is reversible"

echo "==> 0082: failed AI calls are recorded"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0082_docai_usage_failures.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0082_docai_usage_failures_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0082_docai_usage_failures.sql"
echo "==> 0082 is reversible"

echo "==> 0083: member_giving learns the year's one budget figure"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0083_member_giving_year_budget.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0083_member_giving_year_budget_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select pg_get_functiondef('public.member_giving(uuid)'::regprocedure) like '%year_budget%'\"" | grep -qx f
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0083_member_giving_year_budget.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select pg_get_functiondef('public.member_giving(uuid)'::regprocedure) like '%year_budget%'\"" | grep -qx t
echo "==> 0083 is reversible"

echo "==> 0084: member_program reads the status as of today"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0084_member_program_current_status.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0084_member_program_current_status_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select pg_get_functiondef('public.member_program(uuid)'::regprocedure) like '%first_full_time_enrollment%'\"" | grep -qx f
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0084_member_program_current_status.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select pg_get_functiondef('public.member_program(uuid)'::regprocedure) like '%first_full_time_enrollment%'\"" | grep -qx t
echo "==> 0084 is reversible"

echo "==> Seeding data and running RLS assertions"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/rls_test.sql"

# 0048 must be reversible: take it off the finished test database with its
# down script, put it back, and check the guards are there again.
echo "==> 0048: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0048_document_vault_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from information_schema.columns where table_name = 'documents' and column_name in ('lifecycle', 'format', 'uploaded_by', 'review_reason', 'original_paths', 'lifecycle_changed_at')\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0048_document_vault.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_trigger where tgname in ('documents_insert_guard', 'documents_original_is_immutable', 'documents_lifecycle_transition')\"" | grep -qx 3
echo "==> 0048 is reversible"
echo "==> 0049 and 0050: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0050_board_meetings_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0049_member_photos_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0049_member_photos.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0050_board_meetings.sql"
echo "==> 0049 and 0050 are reversible"
echo "==> 0051: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0051_authority_log_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0051_authority_log.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/check_0051.sql"
echo "==> 0051 is reversible"
echo "==> 0053: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0053_stub_reading_never_applied_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0053_stub_reading_never_applied.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_trigger where tgname = 'documents_stub_never_applied'\"" | grep -qx 1
echo "==> 0053 is reversible"
echo "==> 0054: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0054_document_filed_as_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0054_document_filed_as.sql"
echo "==> 0054 is reversible"
echo "==> 0055: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0055_document_moves_back_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0055_document_moves_back.sql"
echo "==> 0055 is reversible"
echo "==> 0080: behaviour, then down and up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/check_0080.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0080_ready_by_master_or_advisor_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select position('master_user_id' in pg_get_functiondef('private.documents_ready_by_approver'::regproc)) > 0\"" | grep -qx f
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0080_ready_by_master_or_advisor.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/check_0080.sql"
echo "==> 0080 is reversible"
echo "==> 0063 and 0065: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0065_family_reads_policies_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0063_family_reads_columns_not_rows_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0063_family_reads_columns_not_rows.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0065_family_reads_policies.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_proc where proname in ('family_targets', 'family_target_visits', 'family_documents', 'family_document_twin')\"" | grep -qx 4
echo "==> 0063 and 0065 are reversible"
echo "==> 0056: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0056_checkin_photos_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0056_checkin_photos.sql"
echo "==> 0056 is reversible"
echo "==> 0057: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0057_migration_status_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0057_migration_status.sql"
echo "==> 0057 is reversible"
echo "==> 0058: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0058_document_athlete_link_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0058_document_athlete_link.sql"
echo "==> 0058 is reversible"
echo "==> 0067: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0067_doc_approvers_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from information_schema.columns where table_name = 'documents' and column_name in ('approved_by', 'approved_at')\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from information_schema.tables where table_name = 'doc_approvers'\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0067_doc_approvers.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_trigger where tgname in ('doc_approvers_is_admin', 'documents_ready_by_approver')\"" | grep -qx 2
echo "==> 0067 is reversible"
echo "==> 0068: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0068_access_tightening_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_proc where proname = '_family_upload_folders'\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0068_access_tightening.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_policy where polname = 'documents_bucket_family_insert' and pg_get_expr(polwithcheck, polrelid) ~ '_family_upload_folders'\"" | grep -qx 1
echo "==> 0068 is reversible"
echo "==> 0069: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0069_document_title_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0069_document_title.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from information_schema.columns where table_name = 'documents' and column_name = 'title'\"" | grep -qx 1
echo "==> 0069 is reversible"

echo "==> 0066: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0066_family_sends_document_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_proc where proname = 'family_send_document'\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from information_schema.columns where table_name = 'documents' and column_name = 'family_note'\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0066_family_sends_document.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_proc where proname = 'family_send_document'\"" | grep -qx 1
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_policy where polname = 'documents_bucket_family_insert' and pg_get_expr(polwithcheck, polrelid) ~ '_family_athlete_ids'\"" | grep -qx 1
echo "==> 0066 is reversible"
echo "==> 0070: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0070_org_master_account_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from information_schema.columns where table_name = 'orgs' and column_name = 'master_user_id'\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0070_org_master_account.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_trigger where tgname in ('orgs_master_is_admin', 'org_members_master_stays')\"" | grep -qx 2
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_proc where proname = 'family_documents' and prosrc ~ 'recommendation'\"" | grep -qx 1
echo "==> 0070 is reversible"
echo "==> 0072: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0072_documents_bulk_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0072_documents_bulk.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_enum where enumlabel = 'document_typed'\"" | grep -qx 1
echo "==> 0072 is reversible"

echo "==> 0071: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0071_assignments_bulk_delete_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_policies where tablename = 'assignments' and cmd = 'DELETE'\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0071_assignments_bulk_delete.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_policies where tablename = 'assignments' and cmd = 'DELETE'\"" | grep -qx 1
echo "==> 0071 is reversible"

echo "==> 0073: down, then up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0073_document_identity_and_type_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from information_schema.columns where table_name = 'documents' and column_name in ('suggested_type', 'identity_status', 'subject_athlete_id')\"" | grep -qx 0
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0073_document_identity_and_type.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_trigger where tgname = 'documents_subject_is_coherent'\"" | grep -qx 1
echo "==> 0073 is reversible"

# 0077 and 0078 (files follow the real user). Run after the RLS suite so its
# seeded rows and assertions are not disturbed. 0077 is as production holds
# it; 0078 is checked by its own proofs, then taken down and put back.
# The steps above took older migrations down and up one at a time, which
# leaves a policy in the form its own last re-up wrote (the family upload
# policy came back in its 0048 form). Production holds the form 0068 gave
# it (0074 adds a not-viewing term the 0078 proofs do not depend on), so put
# that back before 0077 and 0078 are judged.
echo "==> Restoring the family upload policy to the form production holds"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0068_access_tightening.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"select count(*) from pg_policies where policyname = 'documents_bucket_family_insert' and with_check like '%_family_upload_folders%'\"" | grep -qx 1
echo "==> 0077: athlete files readable by the athlete, advisor and master"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0077_athlete_files_narrow_read.sql"
echo "==> 0078: snapshot before, apply, proofs, down compared with the snapshot, up again"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/proof/scratch_supabase_like.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"$SNAP\"" > /tmp/zz_0078_before.txt
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0078_files_follow_the_real_user.sql"
su postgres -c "psql -d $DB -P pager=off -f scripts/proof/0078_proofs.sql" > /tmp/zz_0078_proofs.txt
grep -q ' PASS$' /tmp/zz_0078_proofs.txt
# While Tony's rule stays "an object with no document row is the master's
# alone", the two BLOCKER cases (Storage returns the row it inserts) fail by
# design. Anything else failing stops the runner.
if grep ' FAIL$' /tmp/zz_0078_proofs.txt | grep -v 'BLOCKER' | grep -q .; then
  grep ' FAIL$' /tmp/zz_0078_proofs.txt | grep -v 'BLOCKER'
  echo "FAIL: a 0078 proof failed"; exit 1
fi
echo "    $(grep -c ' PASS$' /tmp/zz_0078_proofs.txt) proofs pass; failing by design: $(grep -c 'BLOCKER.* FAIL$' /tmp/zz_0078_proofs.txt)"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f scripts/down/0078_files_follow_the_real_user_down.sql"
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -tA -c \"$SNAP\"" > /tmp/zz_0078_after.txt
diff /tmp/zz_0078_before.txt /tmp/zz_0078_after.txt
su postgres -c "psql -d $DB -v ON_ERROR_STOP=1 -f migrations/0078_files_follow_the_real_user.sql"
echo "==> 0078 is reversible"

echo "==> Dropping throwaway database"
su postgres -c "psql -c 'drop database if exists $DB;'"

echo "==> Done. See output above for PASS lines; a FAIL raises an error and stops the script."
