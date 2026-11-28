-- Restores the 0067 body of private.documents_ready_by_approver().

create or replace function private.documents_ready_by_approver() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_uid uuid := auth.uid();
  v_area text;
  v_approver uuid;
begin
  if new.lifecycle is distinct from old.lifecycle then
    if new.lifecycle = 'ready' then
      v_area := private.doc_approval_area(coalesce(new.category::text, new.requested_category::text));
      -- The service role (no signed-in caller) is the server's own
      -- path and is not gated here; the app checks before it writes.
      if v_area is not null and v_uid is not null then
        select a.user_id into v_approver
        from public.doc_approvers a
        join public.org_members m on m.user_id = a.user_id and m.org_id = a.org_id and m.role in ('owner', 'staff')
        where a.org_id = new.org_id and a.area = v_area;
        if v_approver is not null and v_approver <> v_uid then
          raise exception 'documents: only the % approver can mark this document Ready', v_area
            using errcode = 'insufficient_privilege';
        end if;
      end if;
      new.approved_by := (select u.id from public.users u where u.id = v_uid);
      new.approved_at := now();
    elsif new.lifecycle in ('needs_review', 'processing', 'uploaded') then
      new.approved_by := null;
      new.approved_at := null;
    end if;
  elsif new.approved_by is distinct from old.approved_by or new.approved_at is distinct from old.approved_at then
    -- Who approved is a record of a move, never edited on its own.
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
  end if;
  return new;
end $$;
