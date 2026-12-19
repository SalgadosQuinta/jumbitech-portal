-- =============================================================================
-- Migration 017: v2 (staging) "View as" for testing with sample people.
--
-- A real JumbiTech operations or admin user, signed in with MFA, may send the
-- request header x-jt-view-as: <user id>. If the target is a SAMPLE person
-- (an auth.users email ending @sample.invalid), every v2 rule then treats the
-- request as coming from that person: their organisation, their role, their
-- timesheets. Ops powers switch off while viewing as someone else, so the view
-- is genuine. Real accounts can never be impersonated: the header is ignored.
-- Every action is still logged with the real user as actor, plus acting_as.
-- ADDITIVE: re-creates v2 functions and policies only. Live tables untouched.
-- =============================================================================

-- Real caller is v2 ops or admin (never affected by view as).
create or replace function public.v2_real_is_ops()
returns boolean language sql stable security definer set search_path = public as $$
    select public.v2_aal2() and exists (
        select 1 from public.v2_members m join public.v2_orgs o on o.id = m.org_id
        where m.user_id = auth.uid() and m.active and o.kind = 'agency' and m.role in ('ops', 'admin'));
$$;

-- The effective person for every v2 rule.
create or replace function public.v2_uid()
returns uuid language plpgsql stable security definer set search_path = public, auth as $$
declare v_hdr text; v_target uuid;
begin
    begin
        v_hdr := nullif(trim(coalesce(current_setting('request.headers', true), '')::json ->> 'x-jt-view-as'), '');
    exception when others then
        v_hdr := null;
    end;
    if v_hdr is null or v_hdr !~* '^[0-9a-f-]{36}$' then return auth.uid(); end if;
    v_target := v_hdr::uuid;
    if v_target = auth.uid() or not public.v2_real_is_ops() then return auth.uid(); end if;
    if not exists (select 1 from auth.users u where u.id = v_target and lower(u.email) like '%@sample.invalid') then
        return auth.uid();
    end if;
    return v_target;
end $$;


create or replace function public.v2_is_ops()
returns boolean language sql stable security definer set search_path = public as $$
    select public.v2_aal2() and exists (
        select 1 from public.v2_members m join public.v2_orgs o on o.id = m.org_id
        where m.user_id = public.v2_uid() and m.active and o.kind = 'agency' and m.role in ('ops', 'admin'));
$$;

create or replace function public.v2_approver_orgs()
returns setof uuid language sql stable security definer set search_path = public as $$
    select m.org_id from public.v2_members m
    where public.v2_aal2() and m.user_id = public.v2_uid() and m.active and m.role in ('approver', 'client_admin');
$$;

create or replace function public.v2_member_orgs()
returns setof uuid language sql stable security definer set search_path = public as $$
    select m.org_id from public.v2_members m
    where public.v2_aal2() and m.user_id = public.v2_uid() and m.active;
$$;

-- Actor is always the real signed in user; acting_as records the sample person.
create or replace function public.v2_log(p_org uuid, p_action text, p_entity text, p_id text, p_detail jsonb)
returns void language sql security definer set search_path = public as $$
    insert into public.v2_audit (actor, org_id, action, entity, entity_id, detail)
    values (auth.uid(), p_org, p_action, p_entity, p_id,
            coalesce(p_detail, '{}'::jsonb)
            || case when public.v2_uid() is distinct from auth.uid()
                    then jsonb_build_object('acting_as', public.v2_uid()::text) else '{}'::jsonb end);
$$;

drop policy if exists v2_members_read on public.v2_members;
create policy v2_members_read on public.v2_members for select to authenticated
    using (public.v2_is_ops()
           or (public.v2_aal2() and user_id = public.v2_uid())
           or org_id in (select public.v2_approver_orgs()));

drop policy if exists v2_placements_read on public.v2_placements;
create policy v2_placements_read on public.v2_placements for select to authenticated
    using (public.v2_is_ops()
           or (public.v2_aal2() and contractor_id = public.v2_uid())
           or org_id in (select public.v2_approver_orgs()));

drop policy if exists v2_periods_read on public.v2_periods;
create policy v2_periods_read on public.v2_periods for select to authenticated
    using (public.v2_is_ops()
           or (public.v2_aal2() and contractor_id = public.v2_uid())
           or org_id in (select public.v2_approver_orgs()));

create or replace function public.v2_remove_member(p_user uuid, p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    if p_user = public.v2_uid() then raise exception 'You cannot remove yourself'; end if;
    update public.v2_members set active = false where user_id = p_user and org_id = p_org;
    perform public.v2_log(p_org, 'member.deactivate', 'member', p_user::text, '{}'::jsonb);
end $$;

create or replace function public.v2_save_days(p_placement uuid, p_start date, p_end date, p_days jsonb, p_notes text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_pl public.v2_placements; v_p public.v2_periods; k text; v text;
begin
    if not public.v2_aal2() then raise exception 'Authenticator required'; end if;
    select * into v_pl from public.v2_placements where id = p_placement;
    if v_pl.id is null or v_pl.contractor_id <> public.v2_uid() then raise exception 'Not your placement'; end if;
    if p_end < p_start or p_end - p_start > 6
       or date_trunc('month', p_start) <> date_trunc('month', p_end)
       or date_trunc('week', p_start) <> date_trunc('week', p_end) then
        raise exception 'Invalid period';
    end if;
    for k, v in select key, value #>> '{}' from jsonb_each(coalesce(p_days, '{}'::jsonb)) loop
        if k::date < p_start or k::date > p_end then raise exception 'Day % outside the period', k; end if;
        if v not in ('full', 'half', 'leave', 'sick', 'holiday', 'off') then raise exception 'Unknown day type %', v; end if;
    end loop;
    select * into v_p from public.v2_periods where placement_id = p_placement and period_start = p_start;
    if v_p.id is not null and v_p.status not in ('draft', 'queried') then
        raise exception 'This week is % and cannot be edited', v_p.status;
    end if;
    insert into public.v2_periods (placement_id, org_id, contractor_id, period_start, period_end, days, notes,
        chargeable_days, value)
    values (p_placement, v_pl.org_id, v_pl.contractor_id, p_start, p_end, coalesce(p_days, '{}'::jsonb),
        coalesce(p_notes, ''), public.v2_chargeable(p_days), public.v2_chargeable(p_days) * v_pl.day_rate)
    on conflict (placement_id, period_start) do update set days = excluded.days, notes = excluded.notes,
        chargeable_days = excluded.chargeable_days, value = excluded.value, updated_at = now()
    returning * into v_p;
    return v_p.id;
end $$;

create or replace function public.v2_submit(p_period uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_p public.v2_periods; v_pl public.v2_placements; v_days jsonb; v_fc jsonb := '[]'::jsonb; d date;
begin
    if not public.v2_aal2() then raise exception 'Authenticator required'; end if;
    select * into v_p from public.v2_periods where id = p_period for update;
    if v_p.id is null or v_p.contractor_id <> public.v2_uid() then raise exception 'Not your timesheet'; end if;
    if v_p.status not in ('draft', 'queried') then raise exception 'Already %', v_p.status; end if;
    if current_date < public.v2_last_working_day(v_p.period_start, v_p.period_end) - 1 then
        raise exception 'Submission opens on %', public.v2_last_working_day(v_p.period_start, v_p.period_end) - 1;
    end if;
    select * into v_pl from public.v2_placements where id = v_p.placement_id;
    v_days := v_p.days;
    for d in select g::date from generate_series(v_p.period_start, v_p.period_end, interval '1 day') g loop
        if extract(isodow from d) < 6 and not (v_days ? d::text) then
            v_days := v_days || jsonb_build_object(d::text, 'full');
            if d >= current_date then v_fc := v_fc || to_jsonb(d::text); end if;
        end if;
    end loop;
    update public.v2_periods set days = v_days, forecast = v_fc, submitted_at = now(),
        chargeable_days = public.v2_chargeable(v_days), value = public.v2_chargeable(v_days) * v_pl.day_rate,
        status = case when v_pl.approval_mode = 'auto' then 'approved' else 'submitted' end,
        decided_at = case when v_pl.approval_mode = 'auto' then now() else null end,
        decision_note = case when v_pl.approval_mode = 'auto' then 'Approved automatically' else '' end,
        updated_at = now()
    where id = p_period;
    perform public.v2_log(v_p.org_id, 'period.submit', 'period', p_period::text,
        jsonb_build_object('forecast_days', jsonb_array_length(v_fc)));
end $$;

create or replace function public.v2_decide(p_period uuid, p_approve boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare v_p public.v2_periods; v_pl public.v2_placements; v_is_client boolean; v_is_ops boolean; v_behalf boolean := false;
begin
    if not public.v2_aal2() then raise exception 'Authenticator required'; end if;
    select * into v_p from public.v2_periods where id = p_period for update;
    if v_p.id is null then raise exception 'Unknown timesheet'; end if;
    if v_p.status <> 'submitted' then raise exception 'Only submitted timesheets can be decided'; end if;
    select * into v_pl from public.v2_placements where id = v_p.placement_id;
    v_is_client := v_p.org_id in (select public.v2_approver_orgs());
    v_is_ops := public.v2_is_ops();
    if v_pl.approval_mode = 'client' then
        if not v_is_client then
            if not v_is_ops then raise exception 'Not permitted'; end if;
            if coalesce(trim(p_note), '') = '' then raise exception 'A reason is required to decide on the client''s behalf'; end if;
            v_behalf := true;
        end if;
    elsif not v_is_ops then
        raise exception 'JumbiTech approves this placement';
    end if;
    if not p_approve and coalesce(trim(p_note), '') = '' then raise exception 'Say what needs changing'; end if;
    update public.v2_periods set status = case when p_approve then 'approved' else 'queried' end,
        decided_by = public.v2_uid(), decided_at = now(), decision_note = coalesce(p_note, ''), on_behalf = v_behalf,
        updated_at = now()
    where id = p_period;
    perform public.v2_log(v_p.org_id, case when p_approve then 'period.approve' else 'period.query' end,
        'period', p_period::text, jsonb_build_object('on_behalf', v_behalf, 'note', p_note));
end $$;

create or replace function public.v2_reopen(p_period uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_p public.v2_periods;
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
    select * into v_p from public.v2_periods where id = p_period for update;
    if v_p.status <> 'approved' then raise exception 'Only approved weeks can be reopened'; end if;
    update public.v2_periods set status = 'queried', decision_note = 'Reopened: ' || p_reason, decided_by = public.v2_uid(),
        decided_at = now(), reopened_count = reopened_count + 1, updated_at = now()
    where id = p_period;
    perform public.v2_log(v_p.org_id, 'period.reopen', 'period', p_period::text,
        jsonb_build_object('reason', p_reason, 'was_invoiced', v_p.invoice_id is not null));
end $$;

create or replace function public.v2_raise_invoice(p_org uuid, p_month date)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_month date := date_trunc('month', p_month)::date; v_open int; v_id uuid; r record;
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    select count(*) into v_open from public.v2_periods
    where org_id = p_org and date_trunc('month', period_start) = v_month and status <> 'approved';
    if v_open > 0 then raise exception '% week(s) in this month are not approved yet', v_open; end if;
    for r in select pl.currency, sum(p.value) as total, sum(p.chargeable_days) as days
             from public.v2_periods p join public.v2_placements pl on pl.id = p.placement_id
             where p.org_id = p_org and date_trunc('month', p.period_start) = v_month and p.invoice_id is null
             group by pl.currency loop
        insert into public.v2_invoices (org_id, month, currency, total, days, created_by)
        values (p_org, v_month, r.currency, r.total, r.days, public.v2_uid())
        on conflict (org_id, month, currency) do update set total = public.v2_invoices.total + excluded.total,
            days = public.v2_invoices.days + excluded.days
        returning id into v_id;
        update public.v2_periods p set invoice_id = v_id
        from public.v2_placements pl
        where pl.id = p.placement_id and p.org_id = p_org and pl.currency = r.currency
          and date_trunc('month', p.period_start) = v_month and p.invoice_id is null;
        perform public.v2_log(p_org, 'invoice.raise', 'invoice', v_id::text,
            jsonb_build_object('month', v_month, 'total', r.total, 'currency', r.currency));
    end loop;
    if v_id is null then raise exception 'Nothing to invoice for this month'; end if;
    return v_id;
end $$;

-- Sample people the real ops user can view as.
create or replace function public.v2_sample_people()
returns table (user_id uuid, full_name text, email text, role text, org_id uuid, org_name text, org_kind text)
language sql stable security definer set search_path = public, auth as $$
    select m.user_id, m.full_name, m.email, m.role, o.id, o.name, o.kind
    from public.v2_members m
    join public.v2_orgs o on o.id = m.org_id
    join auth.users u on u.id = m.user_id
    where public.v2_real_is_ops() and m.active and lower(u.email) like '%@sample.invalid'
    order by o.kind, o.name, m.role, m.full_name;
$$;

revoke execute on function public.v2_sample_people(), public.v2_real_is_ops(), public.v2_uid() from public, anon;
grant execute on function public.v2_sample_people(), public.v2_real_is_ops(), public.v2_uid() to authenticated;
revoke execute on function public.v2_log(uuid, text, text, text, jsonb) from public, anon, authenticated;

notify pgrst, 'reload schema';
