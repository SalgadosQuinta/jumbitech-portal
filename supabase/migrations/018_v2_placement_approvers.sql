-- Who approves a contractor's timesheets, shown beside the Submit button.
-- Contractors cannot read other members directly, so this returns names only,
-- and only for the caller's own placements (or any placement for ops).
create or replace function public.v2_placement_approvers(p_placement uuid)
returns table (full_name text, org_name text)
language plpgsql stable security definer set search_path = public as $$
declare
    pl public.v2_placements%rowtype;
begin
    select * into pl from public.v2_placements where id = p_placement;
    if not found then return; end if;
    if not (public.v2_is_ops() or (public.v2_aal2() and pl.contractor_id = public.v2_uid())) then
        raise exception 'Not permitted';
    end if;
    if pl.approval_mode = 'client' then
        return query
            select m.full_name, o.name
            from public.v2_members m join public.v2_orgs o on o.id = m.org_id
            where m.org_id = pl.org_id and m.active and m.role in ('approver', 'client_admin')
            order by (m.role = 'approver') desc, m.full_name;
    elsif pl.approval_mode = 'jumbitech' then
        return query select 'JumbiTech'::text, 'JumbiTech'::text;
    end if;
end;
$$;

revoke all on function public.v2_placement_approvers(uuid) from public, anon;
grant execute on function public.v2_placement_approvers(uuid) to authenticated;

notify pgrst, 'reload schema';
