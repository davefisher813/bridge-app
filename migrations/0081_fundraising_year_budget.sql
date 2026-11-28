-- 0081 (B4, 2026-11-28): the year's budget, one figure.
--
-- fundraising_budget (0012) holds a budget per gift category. The one
-- yearly figure on record is the board-approved 2026 operating budget,
-- $32,750 (Bridge Financials Snapshot, Mar 13, 2026), which belongs to no
-- category, so it gets its own row: one per org and year, with where the
-- figure came from. Fundraising shows it as the year's budget; a year with
-- no row shows the budget as not set, in plain words.
--
-- Org-scoped, RLS like every money table: the org's Admins read and
-- write; writes refuse while viewing (0074). Down:
-- scripts/down/0081_fundraising_year_budget_down.sql.

create table fundraising_year_budget (
  org_id       uuid not null references orgs(id) on delete cascade,
  fiscal_year  integer not null check (fiscal_year between 2000 and 2100),
  amount       numeric(12,2) not null check (amount >= 0),
  source_note  text,
  set_by       uuid references users(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (org_id, fiscal_year)
);

create index fundraising_year_budget_set_by_idx on fundraising_year_budget (set_by);

alter table fundraising_year_budget enable row level security;

create policy fundraising_year_budget_read on fundraising_year_budget for select
  using (org_id in (select private._staff_org_ids()));
create policy fundraising_year_budget_insert on fundraising_year_budget for insert
  with check (org_id in (select private._staff_org_ids()) and not (select private._viewing()));
create policy fundraising_year_budget_update on fundraising_year_budget for update
  using (org_id in (select private._staff_org_ids()) and not (select private._viewing()))
  with check (org_id in (select private._staff_org_ids()) and not (select private._viewing()));
create policy fundraising_year_budget_delete on fundraising_year_budget for delete
  using (org_id in (select private._staff_org_ids()) and not (select private._viewing()));

comment on table fundraising_year_budget is
  'The year''s budget as one figure, with its source. B4, 2026-11-28.';
