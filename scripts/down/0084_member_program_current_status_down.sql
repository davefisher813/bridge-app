-- Undo 0084: member_program() as 0038 left it, reading athletes.status
-- without the enrollment date.

create or replace function public.member_program(p_org uuid)
  returns table (
    athlete_id uuid,
    name text,
    sport text,
    "position" text,
    grad_year int,
    recruit_type text,
    stage text,
    offers int,
    committed_school text,
    draft_round int,
    draft_year int
  )
  language sql stable security definer
  set search_path = public
  as $$
    select
      a.id,
      a.name,
      a.sport,
      a.position,
      nullif(a.detail->>'gradYear', '')::int,
      a.recruit_type::text,
      case
        when a.status in ('Drafted', 'Graduated', 'Enrolled') then a.status
        when a.status <> 'Transferring' and (a.status = 'Committed' or exists (select 1 from recruiting_targets t where t.athlete_id = a.id and t.status = 'Committed')) then 'Committed'
        when exists (select 1 from recruiting_targets t where t.athlete_id = a.id and t.status = 'Offer') then 'Offers'
        when exists (select 1 from recruiting_targets t where t.athlete_id = a.id and t.status <> 'Not Interested') then 'Targeting'
        else 'No Targets'
      end,
      (select count(*) from recruiting_targets t where t.athlete_id = a.id and t.status = 'Offer')::int,
      case
        when a.status = 'Drafted' then nullif(btrim(a.draft_team), '')
        else coalesce(
          case when a.status <> 'Transferring' then
            (select s.name from recruiting_targets t join schools s on s.id = t.school_id where t.athlete_id = a.id and t.status = 'Committed' order by t.created_at desc limit 1)
          end,
          case when a.status in ('Enrolled', 'Graduated') and a.detail->>'kind' = 'transfer' then nullif(btrim(a.detail->>'currentSchool'), '') end
        )
      end,
      case when a.status = 'Drafted' then a.draft_round end,
      case when a.status = 'Drafted' then a.draft_year end
    from athletes a
    where a.org_id = p_org
      and a.deleted_at is null
      and (p_org in (select private._member_org_ids()) or p_org in (select private._observer_org_ids()))
    order by a.name
  $$;

revoke execute on function public.member_program(uuid) from public, anon;
grant execute on function public.member_program(uuid) to authenticated;
