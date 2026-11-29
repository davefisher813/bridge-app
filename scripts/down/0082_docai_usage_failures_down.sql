alter table docai_usage drop constraint if exists docai_usage_failed_has_reason;
drop index if exists docai_usage_org_outcome_idx;
alter table docai_usage drop column if exists error, drop column if exists outcome;
