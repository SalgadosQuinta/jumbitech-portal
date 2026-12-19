-- =============================================================================
-- Migration 016: v2 (staging). Contractor name on the placement, so a client
-- approver can see who the timesheet belongs to without being able to read the
-- JumbiTech member list. ADDITIVE ONLY.
-- =============================================================================
alter table public.v2_placements add column if not exists contractor_name text not null default '';

create or replace function public.v2_save_placement(p_id uuid, p_org uuid, p_contractor uuid, p_title text,
    p_rate numeric, p_currency text, p_mode text, p_start date, p_end date, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text;
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    if not exists (select 1 from public.v2_orgs where id = p_org and kind = 'client') then
        raise exception 'Placement must belong to a client organisation';
    end if;
    select coalesce(nullif(m.full_name, ''), m.email) into v_name
    from public.v2_members m join public.v2_orgs o on o.id = m.org_id
    where m.user_id = p_contractor and m.role = 'contractor' and o.kind = 'agency';
    if v_name is null then raise exception 'Person is not a JumbiTech contractor'; end if;
    if p_id is null then
        insert into public.v2_placements (org_id, contractor_id, contractor_name, role_title, day_rate, currency, approval_mode, start_date, end_date, active)
        values (p_org, p_contractor, v_name, coalesce(p_title, ''), coalesce(p_rate, 0), upper(coalesce(p_currency, 'GBP')),
                coalesce(p_mode, 'client'), p_start, p_end, coalesce(p_active, true))
        returning id into v_id;
    else
        update public.v2_placements set org_id = p_org, contractor_id = p_contractor, contractor_name = v_name,
            role_title = coalesce(p_title, ''), day_rate = coalesce(p_rate, 0), currency = upper(coalesce(p_currency, 'GBP')),
            approval_mode = coalesce(p_mode, 'client'), start_date = p_start, end_date = p_end, active = coalesce(p_active, true)
        where id = p_id returning id into v_id;
    end if;
    perform public.v2_log(p_org, 'placement.save', 'placement', v_id::text,
        jsonb_build_object('rate', p_rate, 'currency', p_currency, 'mode', p_mode));
    return v_id;
end $$;

notify pgrst, 'reload schema';
