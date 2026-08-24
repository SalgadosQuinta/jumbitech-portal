-- =============================================================================
-- Migration 014: per-day approval.
--
-- Staff (or an approving client) can accept individual days rather than the
-- whole sheet. `day_approvals` maps the same keys used by `hours`
-- (dates for monthly, mon..sun for weekly) to 'approved' or 'rejected'.
--
-- Sheet-level `status` remains the authority for payment: a sheet is payable
-- only once approved. Per-day marks record which days were accepted, so a
-- partially queried sheet can be settled for the agreed portion.
--
-- Only staff, or the approving client for that placement, may write these.
-- Enforced by trigger for the same reason payment fields are: it must hold
-- regardless of what any client application does.
-- Idempotent.
-- =============================================================================

alter table public.timesheets
    add column if not exists day_approvals jsonb not null default '{}'::jsonb;

create or replace function public.guard_day_approvals()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.day_approvals is distinct from old.day_approvals and not public.is_staff() then
        if not exists (
            select 1 from public.placements p
            where p.id = new.placement_id
              and p.client_id = public.current_client_id()
              and p.approval_mode = 'client'
        ) then
            raise exception 'Only JumbiTech staff or the approving client can approve days';
        end if;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_guard_day_approvals on public.timesheets;
create trigger trg_guard_day_approvals
    before update on public.timesheets
    for each row execute function public.guard_day_approvals();
