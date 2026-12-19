-- =============================================================================
-- v2 STAGING SAMPLE DATA. Run in the SQL editor (as postgres). Safe to re-run:
-- it removes earlier sample data first via v2_purge_sample_data().
--
-- 4 sample clients, 10 engagements (placements), weekly timesheets from
-- September 2026 to the current week, monthly invoices for completed months.
-- Every sample organisation is is_test = true and every sample person has an
-- address at sample.invalid (a reserved domain: no email can ever be sent).
-- Sample people have no password, so nobody can sign in as them.
--
-- Remove everything before go live:  select public.v2_purge_sample_data();
-- =============================================================================

create or replace function public.v2_purge_sample_data()
returns text language plpgsql security definer set search_path = public, auth as $$
declare v_orgs int; v_users int;
begin
    -- Everything belonging to test organisations.
    delete from public.v2_audit where org_id in (select id from public.v2_orgs where is_test);
    delete from public.v2_periods where org_id in (select id from public.v2_orgs where is_test);
    delete from public.v2_invoices where org_id in (select id from public.v2_orgs where is_test);
    delete from public.v2_placements where org_id in (select id from public.v2_orgs where is_test);
    delete from public.v2_members where org_id in (select id from public.v2_orgs where is_test);
    delete from public.v2_orgs where is_test;
    get diagnostics v_orgs = row_count;
    -- Sample people (reserved sample.invalid domain only), in v2, the live profile table and auth.
    delete from public.v2_members where email like '%@sample.invalid';
    delete from public.profiles where email like '%@sample.invalid';
    delete from auth.users where email like '%@sample.invalid';
    get diagnostics v_users = row_count;
    return format('Removed %s test organisations and %s sample people', v_orgs, v_users);
end $$;
revoke execute on function public.v2_purge_sample_data() from public, anon, authenticated;

select public.v2_purge_sample_data();

do $$
declare
    v_agency uuid := (select id from public.v2_orgs where kind = 'agency' limit 1);
    v_today date := current_date;
    v_clients jsonb := '[
      {"name":"Northbridge Capital (sample)","domain":"northbridge.sample","approvers":["Helen Carter","James Whitfield"]},
      {"name":"Harbourline Insurance (sample)","domain":"harbourline.sample","approvers":["Priya Shah"]},
      {"name":"Meridian Health (sample)","domain":"meridian.sample","approvers":["Tom Ellison","Grace Okafor"]},
      {"name":"Albion Logistics (sample)","domain":"albion.sample","approvers":["Mark Delaney"]}
    ]';
    -- client index, contractor, role, rate, currency, approval mode, start date
    v_eng jsonb := '[
      [0,"Wanjiru Kamau","Cloud Engineer",340,"GBP","client","2026-09-01"],
      [0,"Thabo Nkosi","Cybersecurity Engineer",340,"GBP","client","2026-09-01"],
      [0,"Brian Otieno","DevOps and Platform Engineer",360,"GBP","jumbitech","2026-10-05"],
      [1,"Lerato Mokoena","Security Operations Analyst",320,"EUR","client","2026-09-14"],
      [1,"Kevin Mwangi","Data Engineer",330,"EUR","client","2026-10-01"],
      [2,"Amahle Dlamini","IT Project Manager",350,"GBP","client","2026-09-01"],
      [2,"Daniel Kiprop","Infrastructure Engineer",320,"GBP","client","2026-09-21"],
      [2,"Nomvula Zulu","Business Analyst",310,"GBP","auto","2026-11-02"],
      [3,"Peter Njoroge","Network Engineer",300,"USD","client","2026-09-07"],
      [3,"Sipho Ndlovu","Microsoft 365 Engineer",280,"USD","client","2026-10-12"]
    ]';
    c jsonb; e jsonb; i int; v_org uuid; v_orgs uuid[] := '{}'; v_uid uuid; v_name text; v_email text;
    v_pl uuid; v_ws date; v_ps date; v_pe date; v_days jsonb; d date; v_status text; v_fc jsonb; v_seed int;
    v_rate numeric; v_mode text; v_approver uuid; v_note text; v_behalf boolean; v_month date; r record; v_inv uuid;
begin
    if v_agency is null then raise exception 'Run migration 015 first'; end if;

    -- Clients and their approvers.
    for i in 0 .. jsonb_array_length(v_clients) - 1 loop
        c := v_clients -> i;
        insert into public.v2_orgs (name, kind, email_domain, is_test)
        values (c ->> 'name', 'client', c ->> 'domain', true) returning id into v_org;
        v_orgs := v_orgs || v_org;
        for v_name in select jsonb_array_elements_text(c -> 'approvers') loop
            v_uid := gen_random_uuid();
            v_email := lower(replace(v_name, ' ', '.')) || '.' || split_part(c ->> 'domain', '.', 1) || '@sample.invalid';
            insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
            values (v_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_email,
                    '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', v_name), now() - interval '100 days', now());
            update public.profiles set is_test = true, full_name = v_name where id = v_uid;
            insert into public.v2_members (user_id, org_id, role, full_name, email, created_at)
            values (v_uid, v_org, case when v_name in ('Helen Carter', 'Tom Ellison') then 'client_admin' else 'approver' end,
                    v_name, v_email, now() - interval '100 days');
        end loop;
    end loop;

    -- Contractors and engagements, then weekly timesheets.
    for i in 0 .. jsonb_array_length(v_eng) - 1 loop
        e := v_eng -> i;
        v_org := v_orgs[(e ->> 0)::int + 1];
        v_name := e ->> 1;
        v_rate := (e ->> 3)::numeric;
        v_mode := e ->> 5;
        v_uid := gen_random_uuid();
        v_email := lower(replace(v_name, ' ', '.')) || '@sample.invalid';
        insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
        values (v_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_email,
                '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', v_name), now() - interval '110 days', now());
        update public.profiles set is_test = true, full_name = v_name where id = v_uid;
        insert into public.v2_members (user_id, org_id, role, full_name, email, created_at)
        values (v_uid, v_agency, 'contractor', v_name, v_email, now() - interval '110 days');
        insert into public.v2_placements (org_id, contractor_id, contractor_name, role_title, day_rate, currency, approval_mode, start_date, active, created_at)
        values (v_org, v_uid, v_name, e ->> 2, v_rate, e ->> 4, v_mode, (e ->> 6)::date, true, (e ->> 6)::date - 7)
        returning id into v_pl;
        select user_id into v_approver from public.v2_members where org_id = v_org order by role desc limit 1;

        v_ws := date_trunc('week', (e ->> 6)::date)::date;
        while v_ws <= date_trunc('week', v_today)::date loop
            -- one or two periods per week (split at month end)
            for v_ps, v_pe in
                select s, least(v_ws + 6, (date_trunc('month', s) + interval '1 month - 1 day')::date)
                from unnest(array[v_ws, (date_trunc('month', v_ws) + interval '1 month')::date]) s
                where s between v_ws and v_ws + 6 and s >= v_ws
            loop
                continue when v_pe < (e ->> 6)::date;
                v_ps := greatest(v_ps, v_ps); -- keep period start as calendar boundary
                v_days := '{}'::jsonb; v_fc := '[]'::jsonb;
                for d in select g::date from generate_series(v_ps, v_pe, interval '1 day') g loop
                    continue when extract(isodow from d) > 5;
                    if d < (e ->> 6)::date then v_days := v_days || jsonb_build_object(d::text, 'off'); continue; end if;
                    v_seed := abs(hashtext(v_name || d::text)) % 100;
                    v_days := v_days || jsonb_build_object(d::text,
                        case when d in ('2026-12-25', '2026-12-28') then 'holiday'
                             when v_seed < 4 then 'leave' when v_seed < 6 then 'sick' when v_seed < 10 then 'half' else 'full' end);
                    if d >= v_today then v_fc := v_fc || to_jsonb(d::text); end if;
                end loop;
                continue when v_days = '{}'::jsonb;

                -- status by age
                v_note := ''; v_behalf := false;
                if v_pe < v_today - 13 then v_status := 'approved';
                elsif v_pe < v_today - 6 then
                    v_status := case when i in (1, 6) then 'queried' when i = 4 then 'submitted' else 'approved' end;
                elsif v_ps <= v_today then
                    v_status := case when i in (0, 3, 5, 8) then 'submitted' when v_mode = 'auto' then 'approved' else 'draft' end;
                else
                    continue;
                end if;
                if v_status = 'queried' then v_note := 'Please check Wednesday, our records show a half day.'; end if;
                if v_status = 'approved' and v_mode = 'jumbitech' then v_note := 'Approved by JumbiTech'; end if;
                if v_status = 'approved' and i = 8 and v_ps between '2026-10-05' and '2026-10-11' then
                    v_behalf := true; v_note := 'Client approver on leave; confirmed by email.';
                end if;

                insert into public.v2_periods (placement_id, org_id, contractor_id, period_start, period_end, days, forecast, status,
                    chargeable_days, value, submitted_at, decided_by, decided_at, decision_note, on_behalf, reopened_count, updated_at, notes)
                values (v_pl, v_org, v_uid, v_ps, v_pe, v_days, case when v_status = 'submitted' then v_fc else '[]'::jsonb end, v_status,
                    public.v2_chargeable(v_days), public.v2_chargeable(v_days) * v_rate,
                    case when v_status <> 'draft' then (public.v2_last_working_day(v_ps, v_pe) - 1)::timestamptz + interval '16 hours' end,
                    case when v_status in ('approved', 'queried') and v_mode = 'client' then v_approver end,
                    case when v_status in ('approved', 'queried') then (public.v2_last_working_day(v_ps, v_pe) + 3)::timestamptz + interval '10 hours' end,
                    v_note, v_behalf, case when i = 2 and v_ps between '2026-11-09' and '2026-11-15' then 1 else 0 end,
                    now(), case when i = 5 and v_status = 'submitted' then 'Friday forecast, will confirm.' else '' end)
                on conflict (placement_id, period_start) do nothing;
            end loop;
            v_ws := v_ws + 7;
        end loop;
    end loop;

    -- Invoices for every completed month where all weeks are approved.
    for r in select p.org_id, date_trunc('month', p.period_start)::date as m, pl.currency,
                    sum(p.value) as total, sum(p.chargeable_days) as days, bool_and(p.status = 'approved') as all_ok
             from public.v2_periods p join public.v2_placements pl on pl.id = p.placement_id
             where p.org_id = any (v_orgs) and date_trunc('month', p.period_start) < date_trunc('month', v_today)
             group by 1, 2, 3 loop
        continue when not r.all_ok;
        insert into public.v2_invoices (org_id, month, currency, total, days, status, created_at)
        values (r.org_id, r.m, r.currency, r.total, r.days, 'issued', (r.m + interval '1 month 3 days'))
        returning id into v_inv;
        update public.v2_periods p set invoice_id = v_inv from public.v2_placements pl
        where pl.id = p.placement_id and p.org_id = r.org_id and pl.currency = r.currency
          and date_trunc('month', p.period_start) = r.m;
    end loop;

    -- A little activity history.
    insert into public.v2_audit (at, actor, org_id, action, entity, entity_id, detail)
    select coalesce(p.decided_at, p.submitted_at), p.decided_by, p.org_id,
           case p.status when 'approved' then 'period.approve' when 'queried' then 'period.query' else 'period.submit' end,
           'period', p.id::text, jsonb_build_object('sample', true, 'on_behalf', p.on_behalf)
    from public.v2_periods p where p.org_id = any (v_orgs) and p.status <> 'draft';
    insert into public.v2_audit (at, org_id, action, entity, entity_id, detail)
    select i.created_at, i.org_id, 'invoice.raise', 'invoice', i.id::text, jsonb_build_object('sample', true, 'total', i.total, 'currency', i.currency)
    from public.v2_invoices i where i.org_id = any (v_orgs);
end $$;

select o.name,
       (select count(*) from public.v2_placements p where p.org_id = o.id) as engagements,
       (select count(*) from public.v2_periods p where p.org_id = o.id) as timesheets,
       (select count(*) from public.v2_invoices i where i.org_id = o.id) as invoices
from public.v2_orgs o where o.is_test order by o.name;
