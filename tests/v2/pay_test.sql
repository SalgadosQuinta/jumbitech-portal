-- Contractor pay tests (run after 019 on the sample data).
create or replace function pg_temp.as_user(uid text, aal text, view_as text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'aal', aal)::text, false);
  perform set_config('request.headers', case when view_as is null then '{}' else json_build_object('x-jt-view-as', view_as)::text end, false);
end $$;
select user_id as con from v2_members where email = 'thabo.nkosi@sample.invalid' \gset
select user_id as amy from v2_members where email like 'priya.shah%' \gset
select id as pl from v2_placements where contractor_id = :'con' limit 1 \gset
select case when count(*) > 0 then 'PASS: sample payouts seeded (' || count(*) || ')' else 'FAIL: no payouts' end from v2_payouts;
select case when count(*) = 0 then 'PASS: no sample placement without a pay rate' else 'FAIL: missing rates' end from v2_placements pl join v2_orgs o on o.id = pl.org_id where o.is_test and pl.contractor_rate is null;
set role authenticated;
select pg_temp.as_user(:'con','aal2',null);
select case when count(*) > 0 and count(*) filter (where contractor_id <> :'con') = 0 then 'PASS: contractor sees only own payouts' else 'FAIL: contractor payouts' end from v2_payouts;
select pg_temp.as_user(:'con','aal1',null);
select case when count(*) = 0 then 'PASS: no payouts without MFA' else 'FAIL: aal1 leak' end from v2_payouts;
select pg_temp.as_user(:'amy','aal2',null);
select case when count(*) = 0 then 'PASS: approver sees no payouts' else 'FAIL: approver sees payouts' end from v2_payouts;
\set ON_ERROR_STOP 0
select v2_record_payout(:'pl', current_date, 10, current_date, 'x');
\set ON_ERROR_STOP 1
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1','aal2',null);
select case when v2_record_payout(:'pl', current_date, 123.45, current_date, 'TEST') is not null then 'PASS: ops records a payment' else 'FAIL' end;
select case when count(*) = 1 then 'PASS: one record per placement and month after re-recording' else 'FAIL: dup' end from (select v2_record_payout(:'pl', current_date, 200, current_date, 'TEST2')) x, v2_payouts where placement_id = :'pl' and month = date_trunc('month', current_date)::date;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1','aal2',:'con');
\set ON_ERROR_STOP 0
select v2_set_contractor_rate(:'pl', 1);
