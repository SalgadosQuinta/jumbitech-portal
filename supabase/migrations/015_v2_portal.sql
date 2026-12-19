-- =============================================================================
-- Migration 015: JumbiTech Portal v2 (staging). ADDITIVE ONLY.
--
-- New tables prefixed v2_ sit beside the live tables and never touch them.
-- The live portal keeps running unchanged until switch over.
--
-- Model
--  * Every person belongs to one or more organisations (v2_members). JumbiTech
--    is the agency organisation; each end client is its own organisation.
--  * Every placement, timesheet period and invoice carries its client org_id, so
--    row level security can confine a client to its own data.
--  * Timesheets are weekly periods. A week crossing month end is split into two
--    periods at the boundary, so each monthly invoice holds only its own days.
--  * All writes go through SECURITY DEFINER functions that check role, MFA and
--    state. There are no direct insert/update policies on the v2 tables.
--  * MFA (aal2) is required for every read and write. No exemptions in v2.
-- =============================================================================

-- ---------------------------------------------------------------- tables
create table if not exists public.v2_orgs (
    id            uuid primary key default gen_random_uuid(),
    name          text not null,
    kind          text not null check (kind in ('agency', 'client')),
    email_domain  text not null default '',
    is_test       boolean not null default false,
    created_at    timestamptz not null default now()
);

create table if not exists public.v2_members (
    user_id     uuid not null references auth.users (id) on delete cascade,
    org_id      uuid not null references public.v2_orgs (id) on delete cascade,
    role        text not null check (role in ('contractor', 'approver', 'client_admin', 'ops', 'admin')),
    full_name   text not null default '',
    email       text not null default '',
    active      boolean not null default true,
    created_at  timestamptz not null default now(),
    primary key (user_id, org_id)
);

create table if not exists public.v2_placements (
    id             uuid primary key default gen_random_uuid(),
    org_id         uuid not null references public.v2_orgs (id) on delete restrict,
    contractor_id  uuid not null references auth.users (id) on delete restrict,
    role_title     text not null default '',
    day_rate       numeric(10,2) not null default 0,
    currency       text not null default 'GBP',
    approval_mode  text not null default 'client' check (approval_mode in ('client', 'jumbitech', 'auto')),
    start_date     date not null,
    end_date       date,
    active         boolean not null default true,
    created_at     timestamptz not null default now()
);

create table if not exists public.v2_invoices (
    id          uuid primary key default gen_random_uuid(),
    org_id      uuid not null references public.v2_orgs (id) on delete restrict,
    month       date not null,                     -- first day of the month
    currency    text not null,
    total       numeric(12,2) not null default 0,
    days        numeric(8,2) not null default 0,
    status      text not null default 'issued' check (status in ('issued', 'void')),
    created_by  uuid references auth.users (id),
    created_at  timestamptz not null default now(),
    unique (org_id, month, currency)
);

create table if not exists public.v2_periods (
    id                uuid primary key default gen_random_uuid(),
    placement_id      uuid not null references public.v2_placements (id) on delete cascade,
    org_id            uuid not null references public.v2_orgs (id) on delete restrict,
    contractor_id     uuid not null references auth.users (id) on delete restrict,
    period_start      date not null,
    period_end        date not null,
    days              jsonb not null default '{}'::jsonb,   -- { "2026-12-14": "full" | "half" | "leave" | "sick" | "holiday" | "off" }
    forecast          jsonb not null default '[]'::jsonb,   -- dates filled as forecast on submit
    notes             text not null default '',
    status            text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'queried')),
    chargeable_days   numeric(6,2) not null default 0,
    value             numeric(12,2) not null default 0,
    submitted_at      timestamptz,
    decided_by        uuid references auth.users (id),
    decided_at        timestamptz,
    decision_note     text not null default '',
    on_behalf         boolean not null default false,
    reopened_count    int not null default 0,
    invoice_id        uuid references public.v2_invoices (id) on delete set null,
    updated_at        timestamptz not null default now(),
    unique (placement_id, period_start),
    check (period_end >= period_start)
);

create table if not exists public.v2_audit (
    id          bigint generated always as identity primary key,
    at          timestamptz not null default now(),
    actor       uuid,
    org_id      uuid,
    action      text not null,
    entity      text not null,
    entity_id   text not null default '',
    detail      jsonb not null default '{}'::jsonb
);

create index if not exists v2_members_org_idx on public.v2_members (org_id);
create index if not exists v2_placements_org_idx on public.v2_placements (org_id);
create index if not exists v2_placements_contractor_idx on public.v2_placements (contractor_id);
create index if not exists v2_periods_org_idx on public.v2_periods (org_id, status);
create index if not exists v2_periods_contractor_idx on public.v2_periods (contractor_id);
create index if not exists v2_audit_org_idx on public.v2_audit (org_id, at desc);

-- ---------------------------------------------------------------- helpers
create or replace function public.v2_aal2()
returns boolean language sql stable as $$
    select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;

-- JumbiTech operations or admin, with MFA.
create or replace function public.v2_is_ops()
returns boolean language sql stable security definer set search_path = public as $$
    select public.v2_aal2() and exists (
        select 1 from public.v2_members m join public.v2_orgs o on o.id = m.org_id
        where m.user_id = auth.uid() and m.active and o.kind = 'agency' and m.role in ('ops', 'admin'));
$$;

-- Client orgs where the caller approves (approver or client_admin), with MFA.
create or replace function public.v2_approver_orgs()
returns setof uuid language sql stable security definer set search_path = public as $$
    select m.org_id from public.v2_members m
    where public.v2_aal2() and m.user_id = auth.uid() and m.active and m.role in ('approver', 'client_admin');
$$;

create or replace function public.v2_member_orgs()
returns setof uuid language sql stable security definer set search_path = public as $$
    select m.org_id from public.v2_members m
    where public.v2_aal2() and m.user_id = auth.uid() and m.active;
$$;

create or replace function public.v2_log(p_org uuid, p_action text, p_entity text, p_id text, p_detail jsonb)
returns void language sql security definer set search_path = public as $$
    insert into public.v2_audit (actor, org_id, action, entity, entity_id, detail)
    values (auth.uid(), p_org, p_action, p_entity, p_id, coalesce(p_detail, '{}'::jsonb));
$$;

-- Last working day (Mon to Fri) of a period, never before its start.
create or replace function public.v2_last_working_day(p_start date, p_end date)
returns date language sql immutable as $$
    select coalesce(max(d)::date, p_end)
    from generate_series(p_start, p_end, interval '1 day') d
    where extract(isodow from d) < 6;
$$;

-- ---------------------------------------------------------------- RLS
alter table public.v2_orgs       enable row level security;
alter table public.v2_members    enable row level security;
alter table public.v2_placements enable row level security;
alter table public.v2_periods    enable row level security;
alter table public.v2_invoices   enable row level security;
alter table public.v2_audit      enable row level security;

drop policy if exists v2_orgs_read on public.v2_orgs;
create policy v2_orgs_read on public.v2_orgs for select to authenticated
    using (public.v2_is_ops() or id in (select public.v2_member_orgs()));

drop policy if exists v2_members_read on public.v2_members;
create policy v2_members_read on public.v2_members for select to authenticated
    using (public.v2_is_ops()
           or (public.v2_aal2() and user_id = auth.uid())
           or org_id in (select public.v2_approver_orgs()));

drop policy if exists v2_placements_read on public.v2_placements;
create policy v2_placements_read on public.v2_placements for select to authenticated
    using (public.v2_is_ops()
           or (public.v2_aal2() and contractor_id = auth.uid())
           or org_id in (select public.v2_approver_orgs()));

drop policy if exists v2_periods_read on public.v2_periods;
create policy v2_periods_read on public.v2_periods for select to authenticated
    using (public.v2_is_ops()
           or (public.v2_aal2() and contractor_id = auth.uid())
           or org_id in (select public.v2_approver_orgs()));

drop policy if exists v2_invoices_read on public.v2_invoices;
create policy v2_invoices_read on public.v2_invoices for select to authenticated
    using (public.v2_is_ops() or org_id in (select public.v2_approver_orgs()));

drop policy if exists v2_audit_read on public.v2_audit;
create policy v2_audit_read on public.v2_audit for select to authenticated
    using (public.v2_is_ops() or org_id in (select public.v2_approver_orgs()));

-- Reads only through the policies above; writes only through the functions below.
revoke all on public.v2_orgs, public.v2_members, public.v2_placements,
    public.v2_periods, public.v2_invoices, public.v2_audit from anon, authenticated;
grant select on public.v2_orgs, public.v2_members, public.v2_placements,
    public.v2_periods, public.v2_invoices, public.v2_audit to authenticated;

-- ---------------------------------------------------------------- ops functions
create or replace function public.v2_create_org(p_name text, p_domain text, p_is_test boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    if coalesce(trim(p_name), '') = '' then raise exception 'Name required'; end if;
    insert into public.v2_orgs (name, kind, email_domain, is_test)
    values (trim(p_name), 'client', lower(trim(coalesce(p_domain, ''))), coalesce(p_is_test, false))
    returning id into v_id;
    perform public.v2_log(v_id, 'org.create', 'org', v_id::text, jsonb_build_object('name', p_name));
    return v_id;
end $$;

-- Add (or update) a member by the email of an existing account.
create or replace function public.v2_set_member(p_email text, p_org uuid, p_role text, p_full_name text)
returns uuid language plpgsql security definer set search_path = public, auth as $$
declare v_user uuid; v_org public.v2_orgs; v_email text := lower(trim(p_email));
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    select * into v_org from public.v2_orgs where id = p_org;
    if v_org.id is null then raise exception 'Unknown organisation'; end if;
    if v_org.kind = 'client' and p_role not in ('approver', 'client_admin') then
        raise exception 'Client organisations hold approvers and client administrators only';
    end if;
    if v_org.kind = 'agency' and p_role not in ('contractor', 'ops', 'admin') then
        raise exception 'JumbiTech holds contractors, operations and administrators only';
    end if;
    if v_org.kind = 'client' and v_org.email_domain <> '' and split_part(v_email, '@', 2) <> v_org.email_domain
       and not v_org.is_test then
        raise exception 'Email must be on the client domain %', v_org.email_domain;
    end if;
    select id into v_user from auth.users where lower(email) = v_email;
    if v_user is null then raise exception 'No account for %: invite the person first', v_email; end if;
    insert into public.v2_members (user_id, org_id, role, full_name, email)
    values (v_user, p_org, p_role, coalesce(p_full_name, ''), v_email)
    on conflict (user_id, org_id) do update set role = excluded.role, full_name = excluded.full_name, active = true;
    perform public.v2_log(p_org, 'member.set', 'member', v_user::text, jsonb_build_object('email', v_email, 'role', p_role));
    return v_user;
end $$;

create or replace function public.v2_remove_member(p_user uuid, p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    if p_user = auth.uid() then raise exception 'You cannot remove yourself'; end if;
    update public.v2_members set active = false where user_id = p_user and org_id = p_org;
    perform public.v2_log(p_org, 'member.deactivate', 'member', p_user::text, '{}'::jsonb);
end $$;

create or replace function public.v2_save_placement(p_id uuid, p_org uuid, p_contractor uuid, p_title text,
    p_rate numeric, p_currency text, p_mode text, p_start date, p_end date, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    if not exists (select 1 from public.v2_orgs where id = p_org and kind = 'client') then
        raise exception 'Placement must belong to a client organisation';
    end if;
    if not exists (select 1 from public.v2_members m join public.v2_orgs o on o.id = m.org_id
                   where m.user_id = p_contractor and m.role = 'contractor' and o.kind = 'agency') then
        raise exception 'Person is not a JumbiTech contractor';
    end if;
    if p_id is null then
        insert into public.v2_placements (org_id, contractor_id, role_title, day_rate, currency, approval_mode, start_date, end_date, active)
        values (p_org, p_contractor, coalesce(p_title, ''), coalesce(p_rate, 0), upper(coalesce(p_currency, 'GBP')),
                coalesce(p_mode, 'client'), p_start, p_end, coalesce(p_active, true))
        returning id into v_id;
    else
        update public.v2_placements set org_id = p_org, contractor_id = p_contractor, role_title = coalesce(p_title, ''),
            day_rate = coalesce(p_rate, 0), currency = upper(coalesce(p_currency, 'GBP')), approval_mode = coalesce(p_mode, 'client'),
            start_date = p_start, end_date = p_end, active = coalesce(p_active, true)
        where id = p_id returning id into v_id;
    end if;
    perform public.v2_log(p_org, 'placement.save', 'placement', v_id::text,
        jsonb_build_object('rate', p_rate, 'currency', p_currency, 'mode', p_mode));
    return v_id;
end $$;

-- ---------------------------------------------------------------- timesheet functions
-- Value of a set of days at a placement's rate.
create or replace function public.v2_chargeable(p_days jsonb)
returns numeric language sql immutable as $$
    select coalesce(sum(case value #>> '{}' when 'full' then 1 when 'half' then 0.5 else 0 end), 0)
    from jsonb_each(coalesce(p_days, '{}'::jsonb));
$$;

-- Contractor saves days for a period (creates the period if needed).
create or replace function public.v2_save_days(p_placement uuid, p_start date, p_end date, p_days jsonb, p_notes text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_pl public.v2_placements; v_p public.v2_periods; k text; v text;
begin
    if not public.v2_aal2() then raise exception 'Authenticator required'; end if;
    select * into v_pl from public.v2_placements where id = p_placement;
    if v_pl.id is null or v_pl.contractor_id <> auth.uid() then raise exception 'Not your placement'; end if;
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

-- Contractor submits. Opens the day before the period's last working day.
-- Working days not yet entered are filled as full days and marked forecast.
create or replace function public.v2_submit(p_period uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_p public.v2_periods; v_pl public.v2_placements; v_days jsonb; v_fc jsonb := '[]'::jsonb; d date;
begin
    if not public.v2_aal2() then raise exception 'Authenticator required'; end if;
    select * into v_p from public.v2_periods where id = p_period for update;
    if v_p.id is null or v_p.contractor_id <> auth.uid() then raise exception 'Not your timesheet'; end if;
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

-- Approve or query. Client approvers for client-mode placements; ops for
-- JumbiTech-mode placements, or on a client's behalf with a reason.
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
        decided_by = auth.uid(), decided_at = now(), decision_note = coalesce(p_note, ''), on_behalf = v_behalf,
        updated_at = now()
    where id = p_period;
    perform public.v2_log(v_p.org_id, case when p_approve then 'period.approve' else 'period.query' end,
        'period', p_period::text, jsonb_build_object('on_behalf', v_behalf, 'note', p_note));
end $$;

-- Reopen an approved week (ops only, reason required).
create or replace function public.v2_reopen(p_period uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_p public.v2_periods;
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
    select * into v_p from public.v2_periods where id = p_period for update;
    if v_p.status <> 'approved' then raise exception 'Only approved weeks can be reopened'; end if;
    update public.v2_periods set status = 'queried', decision_note = 'Reopened: ' || p_reason, decided_by = auth.uid(),
        decided_at = now(), reopened_count = reopened_count + 1, updated_at = now()
    where id = p_period;
    perform public.v2_log(v_p.org_id, 'period.reopen', 'period', p_period::text,
        jsonb_build_object('reason', p_reason, 'was_invoiced', v_p.invoice_id is not null));
end $$;

-- Raise the monthly invoice for a client: every period of that month must be approved.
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
        values (p_org, v_month, r.currency, r.total, r.days, auth.uid())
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

revoke execute on function public.v2_create_org(text, text, boolean), public.v2_set_member(text, uuid, text, text),
    public.v2_remove_member(uuid, uuid),
    public.v2_save_placement(uuid, uuid, uuid, text, numeric, text, text, date, date, boolean),
    public.v2_save_days(uuid, date, date, jsonb, text), public.v2_submit(uuid), public.v2_decide(uuid, boolean, text),
    public.v2_reopen(uuid, text), public.v2_raise_invoice(uuid, date), public.v2_log(uuid, text, text, text, jsonb)
    from public, anon;
grant execute on function public.v2_create_org(text, text, boolean), public.v2_set_member(text, uuid, text, text),
    public.v2_remove_member(uuid, uuid),
    public.v2_save_placement(uuid, uuid, uuid, text, numeric, text, text, date, date, boolean),
    public.v2_save_days(uuid, date, date, jsonb, text), public.v2_submit(uuid), public.v2_decide(uuid, boolean, text),
    public.v2_reopen(uuid, text), public.v2_raise_invoice(uuid, date)
    to authenticated;
revoke execute on function public.v2_log(uuid, text, text, text, jsonb) from authenticated;

-- ---------------------------------------------------------------- seed
-- The JumbiTech agency organisation, with the live staff as v2 administrators.
insert into public.v2_orgs (name, kind)
select 'JumbiTech', 'agency'
where not exists (select 1 from public.v2_orgs where kind = 'agency');

insert into public.v2_members (user_id, org_id, role, full_name, email)
select p.id, o.id, 'admin', p.full_name, p.email
from public.profiles p cross join (select id from public.v2_orgs where kind = 'agency' limit 1) o
where p.role = 'staff'
on conflict (user_id, org_id) do nothing;

notify pgrst, 'reload schema';
