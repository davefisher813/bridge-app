-- 0080 (B3, 2026-11-28): who marks a document Ready, in the database.
--
-- Dave's ruling (B0 pick 7, "Allow me to completely control"): the org's
-- Master Account and the athlete's advisor mark a document Ready, and the
-- Master Account approves any document and takes back any approval. An
-- area approver named in Organization Settings (doc_approvers, 0067) may
-- also approve that area. Nobody else marks Ready, and only the Master
-- Account or the person who approved takes an approval back. An org with
-- no Master Account named keeps 0067's rule. The app refuses first with a
-- sentence (src/lib/documents/approvers.ts readyRefusal); this is the
-- backstop. The service role (no signed-in caller) is the server's own
-- path and is not gated, as before.
--
-- Replaces private.documents_ready_by_approver() only; the trigger, the
-- stamps and everything else from 0067 stay. Down:
-- scripts/down/0080_ready_by_master_or_advisor_down.sql restores the 0067
-- body.

create or replace function private.documents_ready_by_approver() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_uid uuid := auth.uid();
  v_area text;
  v_approver uuid;
  v_master uuid;
  v_allowed boolean;
begin
  if new.lifecycle is distinct from old.lifecycle then
    if v_uid is not null then
      select o.master_user_id into v_master from public.orgs o where o.id = new.org_id;
    end if;
    if new.lifecycle = 'ready' then
      v_area := private.doc_approval_area(coalesce(new.category::text, new.requested_category::text));
      if v_uid is not null and v_area is not null then
        select a.user_id into v_approver
        from public.doc_approvers a
        join public.org_members m on m.user_id = a.user_id and m.org_id = a.org_id and m.role in ('owner', 'staff')
        where a.org_id = new.org_id and a.area = v_area;
      end if;
      if v_uid is not null and v_master is not null then
        v_allowed := v_uid = v_master
          or (v_approver is not null and v_approver = v_uid)
          or exists (
            select 1 from public.athletes t
            where t.org_id = new.org_id
              and t.id in (new.athlete_id, new.linked_athlete_id, new.subject_athlete_id)
              and t.advisor_id = v_uid
          );
        if not v_allowed then
          raise exception 'documents: only the Master Account or this athlete''s advisor marks a document Ready'
            using errcode = 'insufficient_privilege';
        end if;
      elsif v_uid is not null and v_approver is not null and v_approver <> v_uid then
        raise exception 'documents: only the % approver can mark this document Ready', v_area
          using errcode = 'insufficient_privilege';
      end if;
      new.approved_by := (select u.id from public.users u where u.id = v_uid);
      new.approved_at := now();
    elsif new.lifecycle in ('needs_review', 'processing', 'uploaded') then
      if old.lifecycle = 'ready' and v_uid is not null and v_master is not null
         and v_uid <> v_master and v_uid is distinct from old.approved_by then
        raise exception 'documents: only the Master Account, or the person who approved it, takes an approval back'
          using errcode = 'insufficient_privilege';
      end if;
      new.approved_by := null;
      new.approved_at := null;
    end if;
  elsif new.approved_by is distinct from old.approved_by or new.approved_at is distinct from old.approved_at then
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
  end if;
  return new;
end $$;
