-- B9, 2026-11-29: every call to the AI leaves a record, worked or failed.
--
-- Until now a row was written only when a call came back, so a dead key
-- left the ledger empty and the spending screen read as a quiet month
-- (Oct 23 to 27, 2026, every read failed and the screen showed nothing).
-- From this migration on, a call that fails (a bad key, a refusal, a
-- timeout, the AI not reachable at all) writes a row too, with why it
-- failed in the words the error gave. A failed call the provider did not
-- bill costs 0; one it billed (a refusal) carries its cost.
--
-- Calls before this migration left no failure rows. History is not
-- rewritten: the spending screen says the date from which failures are
-- recorded. Existing rows are calls that worked.

alter table docai_usage
  add column outcome text not null default 'worked' check (outcome in ('worked', 'failed')),
  add column error text;

alter table docai_usage
  add constraint docai_usage_failed_has_reason check (outcome = 'worked' or (error is not null and length(trim(error)) > 0));

create index docai_usage_org_outcome_idx on docai_usage (org_id, outcome, created_at desc);

comment on column docai_usage.outcome is 'worked: the AI answered and the answer was usable as text. failed: the call failed or came back unusable; error says why.';
comment on column docai_usage.error is 'Why a failed call failed, in the words the error gave. Null for a call that worked.';
