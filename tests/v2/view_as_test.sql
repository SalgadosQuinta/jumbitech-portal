-- v2 "View as" tests. Run after the stub, 015, 016, the sample seed and 017,
-- with an ops user 00000000-0000-0000-0000-0000000000a1 in the agency org and a
-- real (non sample) user 00000000-0000-0000-0000-0000000000e1.
\set ON_ERROR_STOP 0
create or replace function pg_temp.as_user(uid text, aal text, view_as text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'aal', aal)::text, false);
  perform set_config('request.headers', case when view_as is null then '{}' else json_build_object('x-jt-view-as', view_as)::text end, false);
end $$;

select user_id as amy from v2_members where email like 'priya.shah%' \gset
select org_id as harb from v2_members where email like 'priya.shah%' \gset
select user_id as con from v2_members where email = 'thabo.nkosi@sample.invalid' \gset
select id as approver_ps from v2_periods p where org_id = :'harb' and status = 'submitted' limit 1 \gset

set role authenticated;

-- ops without view as sees everything and can list sample people
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1','aal2',null);
select case when count(distinct org_id) = 4 then 'PASS: ops sees all 4 sample clients' else 'FAIL: ops view' end from v2_periods;
select case when count(*) = 16 then 'PASS: 16 sample people listed' else 'FAIL: sample people ' || count(*) end from v2_sample_people();

-- ops viewing as the Harbourline approver sees only Harbourline and has no ops powers
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1','aal2',:'amy');
select case when v2_uid() = :'amy'::uuid then 'PASS: effective user is the sample approver' else 'FAIL: v2_uid' end;
select case when count(*) > 0 and count(*) filter (where org_id <> :'harb') = 0 then 'PASS: approver view limited to own client' else 'FAIL: approver leak' end from v2_periods;
select case when not v2_is_ops() then 'PASS: ops powers off while viewing as' else 'FAIL: ops still on' end;
select v2_decide(:'approver_ps', true, '');
select case when status = 'approved' and decided_by = :'amy'::uuid and not on_behalf then 'PASS: approved as the sample approver' else 'FAIL: decide' end from v2_periods where id = :'approver_ps';
select case when (select count(*) from v2_sample_people()) = 16 then 'PASS: switcher list still available to the real ops user' else 'FAIL: list' end;

-- ops viewing as a sample contractor sees own placements and can save and submit
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1','aal2',:'con');
select case when count(*) > 0 and count(*) filter (where contractor_id <> :'con'::uuid) = 0 then 'PASS: contractor view limited to own timesheets' else 'FAIL: contractor leak' end from v2_periods;
select id as pl from v2_placements where contractor_id = :'con'::uuid limit 1 \gset
select v2_save_days(:'pl', '2026-12-14', '2026-12-20', '{"2026-12-14":"full","2026-12-15":"half"}', 'test via view as') as wk \gset
select v2_submit(:'wk');
select case when status = 'submitted' and contractor_id = :'con'::uuid then 'PASS: saved and submitted as the sample contractor' else 'FAIL: contractor submit' end from v2_periods where id = :'wk';
reset role;
select case when count(*) = 1 then 'PASS: audit actor is the real user with acting_as' else 'FAIL: audit' end from v2_audit where action = 'period.approve' and actor = '00000000-0000-0000-0000-0000000000a1' and detail ->> 'acting_as' = :'amy';
set role authenticated;

-- a non ops user sending the header gets nothing extra
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1','aal2',:'amy');
select case when v2_uid() = '00000000-0000-0000-0000-0000000000e1'::uuid and (select count(*) from v2_periods) = 0 then 'PASS: header ignored for non ops user' else 'FAIL: non ops escalation' end;
select case when (select count(*) from v2_sample_people()) = 0 then 'PASS: non ops cannot list sample people' else 'FAIL: list leak' end;

-- ops targeting a real (non sample) account is ignored
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1','aal2','00000000-0000-0000-0000-0000000000e1');
select case when v2_uid() = '00000000-0000-0000-0000-0000000000a1'::uuid then 'PASS: real accounts cannot be viewed as' else 'FAIL: real impersonation' end;

-- without MFA the header does nothing
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1','aal1',:'amy');
select case when v2_uid() = '00000000-0000-0000-0000-0000000000a1'::uuid and (select count(*) from v2_periods) = 0 then 'PASS: no MFA, no view as and no data' else 'FAIL: aal1' end;
reset role;
