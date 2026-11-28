-- 0080 is in place: on an org with a Master Account, only the Master
-- Account or the athlete's advisor marks a document Ready, and only the
-- Master Account or whoever approved takes it back. Runs as the
-- superuser on the finished test database; auth.uid() follows
-- set_test_user. Everything it makes is removed at the end.
do $$
declare
  v_org uuid := '00000000-0000-0000-0000-000000000020';
  v_ath uuid := '00000000-0000-0000-0000-000000000120';
  v_master uuid := '00000000-0000-0000-0000-000000000002';
  v_other uuid := '00000000-0000-0000-0000-000000000003';
  v_doc uuid := '00000000-0000-0000-0000-0000000080d1';
  v_by uuid;
begin
  update orgs set master_user_id = v_master where id = v_org;
  update athletes set advisor_id = null where id = v_ath;
  perform set_test_user(null);
  insert into documents (id, org_id, athlete_id, file_name, file_size, media_type, source_role, status)
    values (v_doc, v_org, v_ath, 'check-0080.pdf', 10, 'application/pdf', 'coordinator', 'pending');
  update documents set lifecycle = 'needs_review' where id = v_doc and lifecycle <> 'needs_review';

  -- Another Admin, not the advisor: refused.
  perform set_test_user(v_other);
  begin
    update documents set lifecycle = 'ready' where id = v_doc;
    raise exception 'FAIL: 0080 let an Admin who is not the advisor mark Ready';
  exception when insufficient_privilege then null;
  end;

  -- The advisor: allowed, and stamped.
  update athletes set advisor_id = v_other where id = v_ath;
  update documents set lifecycle = 'ready' where id = v_doc;
  select approved_by into v_by from documents where id = v_doc;
  if v_by is distinct from v_other then raise exception 'FAIL: 0080 did not stamp the advisor as approver'; end if;

  -- The approver takes it back; then the Master Account approves.
  update documents set lifecycle = 'needs_review' where id = v_doc;
  perform set_test_user(v_master);
  update documents set lifecycle = 'ready' where id = v_doc;

  -- The advisor, not the approver this time, may not take it back.
  perform set_test_user(v_other);
  begin
    update documents set lifecycle = 'needs_review' where id = v_doc;
    raise exception 'FAIL: 0080 let someone other than the Master Account or the approver take an approval back';
  exception when insufficient_privilege then null;
  end;

  -- The Master Account takes back any approval.
  perform set_test_user(v_master);
  update documents set lifecycle = 'needs_review' where id = v_doc;

  perform set_test_user(null);
  delete from documents where id = v_doc;
  update athletes set advisor_id = null where id = v_ath;
  update orgs set master_user_id = null where id = v_org;
  raise notice 'ALL 0080 ASSERTIONS PASSED';
end $$;
