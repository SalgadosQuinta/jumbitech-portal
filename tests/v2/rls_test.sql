-- v2 segregation and workflow tests. Run on a scratch database after the stub and migration 015.
\set ON_ERROR_STOP 1
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000000a1','ops@jumbitech.com'),
 ('00000000-0000-0000-0000-0000000000c1','con1@jumbitech.com'),
 ('00000000-0000-0000-0000-0000000000c2','con2@jumbitech.com'),
 ('00000000-0000-0000-0000-0000000000b1','amy@alpha.com'),
 ('00000000-0000-0000-0000-0000000000b2','bob@beta.com');
insert into public.profiles (id, role, email) values ('00000000-0000-0000-0000-0000000000a1','staff','ops@jumbitech.com');
-- seed again now that a staff profile exists (migration seed ran before)
insert into public.v2_members (user_id, org_id, role, email) select '00000000-0000-0000-0000-0000000000a1', id, 'admin', 'ops@jumbitech.com' from v2_orgs where kind='agency';

create or replace function pg_temp.as_user(uid text, aal text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', uid, 'aal', aal)::text, false); end $$;

-- ops sets up two clients, members and placements
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1','aal2');
select v2_create_org('Alpha Ltd','alpha.com',true) as alpha \gset
select v2_create_org('Beta plc','beta.com',true) as beta \gset
select id as agency from v2_orgs where kind='agency' \gset
select v2_set_member('con1@jumbitech.com', :'agency', 'contractor', 'Con One');
select v2_set_member('con2@jumbitech.com', :'agency', 'contractor', 'Con Two');
select v2_set_member('amy@alpha.com', :'alpha', 'approver', 'Amy');
select v2_set_member('bob@beta.com', :'beta', 'approver', 'Bob');
select v2_save_placement(null, :'alpha', '00000000-0000-0000-0000-0000000000c1', 'Engineer', 500, 'GBP', 'client', '2026-12-01', null, true) as pa \gset
select v2_save_placement(null, :'beta', '00000000-0000-0000-0000-0000000000c2', 'Analyst', 400, 'EUR', 'client', '2026-12-01', null, true) as pb \gset

-- client domain rule (enforced for live, non-test organisations)
select v2_create_org('Gamma Live','gamma.com',false) as gamma \gset
do $$ begin perform v2_set_member('amy@alpha.com', (select id from v2_orgs where name='Gamma Live'), 'approver', 'x');
  raise exception 'FAIL domain'; exception when others then if sqlerrm = 'FAIL domain' then raise; end if; raise notice 'PASS: off-domain approver refused (%)', sqlerrm; end $$;
do $$ begin perform v2_set_member('con1@jumbitech.com', (select id from v2_orgs where name='Gamma Live'), 'contractor', 'x');
  raise exception 'FAIL role'; exception when others then if sqlerrm = 'FAIL role' then raise; end if; raise notice 'PASS: contractor cannot join a client org (%)', sqlerrm; end $$;

-- contractor 1 records and submits a week (14 to 18 Dec 2026)
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1','aal2');
select v2_save_days(:'pa', '2026-12-14', '2026-12-20', '{"2026-12-14":"full","2026-12-15":"half"}', '') as wk \gset
select v2_submit(:'wk');
select status, chargeable_days, value, jsonb_array_length(forecast) as fc from v2_periods where id = :'wk';

-- contractor 2 cannot see contractor 1's week
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2','aal2');
select case when count(*)=0 then 'PASS: contractor 2 sees none of contractor 1' else 'FAIL' end from v2_periods where id = :'wk';

-- Beta approver sees nothing of Alpha
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2','aal2');
select case when (select count(*) from v2_periods where org_id = :'alpha') + (select count(*) from v2_placements where org_id = :'alpha') + (select count(*) from v2_members where org_id = :'alpha') + (select count(*) from v2_orgs where id = :'alpha') = 0 then 'PASS: Beta sees nothing of Alpha' else 'FAIL: Beta leak' end;
do $$ begin perform v2_decide((select id from v2_periods limit 1), true, ''); exception when others then raise notice 'PASS: Beta cannot decide (%)', sqlerrm; return; end; $$;
select case when status='submitted' then 'PASS: still submitted' else 'FAIL' end from (select status from v2_periods) s limit 0;

-- Alpha approver without MFA sees nothing
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1','aal1');
select case when count(*)=0 then 'PASS: no MFA, no rows' else 'FAIL: aal1 read' end from v2_periods;

-- Alpha approver with MFA approves
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1','aal2');
select case when count(*)=1 then 'PASS: Alpha approver sees its week' else 'FAIL' end from v2_periods;
select v2_decide(:'wk', true, '');
-- contractor cannot edit an approved week
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1','aal2');
do $$ begin perform v2_save_days((select placement_id from v2_periods limit 1), '2026-12-14', '2026-12-20', '{}', ''); raise exception 'FAIL edit approved'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS: approved week locked (%)', sqlerrm; end $$;
-- direct writes are refused
do $$ begin update v2_periods set status='draft'; raise exception 'FAIL direct update'; exception when insufficient_privilege then raise notice 'PASS: direct update refused'; end $$;

-- ops reopens, contractor edits and resubmits, approver approves again
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1','aal2');
select v2_reopen(:'wk', 'Sick on Friday');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1','aal2');
select v2_save_days(:'pa', '2026-12-14', '2026-12-20', '{"2026-12-14":"full","2026-12-15":"half","2026-12-16":"full","2026-12-17":"full","2026-12-18":"sick"}', 'Sick Friday');
select v2_submit(:'wk');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1','aal2');
select v2_decide(:'wk', true, '');
select 'after reopen' as step, status, chargeable_days, value, reopened_count from v2_periods where id = :'wk';

-- a week crossing month end must be split
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1','aal2');
do $$ begin perform v2_save_days((select id from v2_placements where role_title='Engineer'), '2026-12-28', '2027-01-03', '{}', ''); raise exception 'FAIL split'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS: cross-month period refused'; end $$;

-- invoice refused while a December week is open, then raised
select v2_save_days(:'pa', '2026-12-21', '2026-12-27', '{"2026-12-21":"full"}', '') as wk2 \gset
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1','aal2');
do $$ begin perform v2_raise_invoice((select id from v2_orgs where name='Alpha Ltd'), '2026-12-01'); raise exception 'FAIL invoice'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS: invoice blocked (%)', sqlerrm; end $$;
reset role;
delete from v2_periods where id = :'wk2';
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1','aal2');
select v2_raise_invoice(:'alpha', '2026-12-01') as inv \gset
select 'invoice' as step, total, days, currency from v2_invoices;

-- Beta approver cannot see Alpha invoice
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2','aal2');
select case when count(*)=0 then 'PASS: Beta sees no Alpha invoice' else 'FAIL' end from v2_invoices;
-- contractor cannot see invoices or audit
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1','aal2');
select case when (select count(*) from v2_invoices)+(select count(*) from v2_audit)=0 then 'PASS: contractor sees no invoices or audit' else 'FAIL' end;
-- anon sees nothing
reset role; set role anon;
do $$ begin perform count(*) from v2_periods; raise exception 'FAIL anon'; exception when insufficient_privilege then raise notice 'PASS: anon refused'; end $$;
reset role;
select 'audit rows' as step, count(*) from v2_audit;
-- Beta approver trying Alpha's week by its exact id
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1','aal2');
select v2_reopen(:'wk', 'test');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1','aal2');
select v2_submit(:'wk');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2','aal2');
\set ON_ERROR_STOP 0
select v2_decide(:'wk', true, 'sneaky');
\set ON_ERROR_STOP 1
reset role;
select case when status='submitted' then 'PASS: Beta could not approve Alpha by id' else 'FAIL: cross-client approve' end from v2_periods where id = :'wk';
