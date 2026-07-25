-- =============================================================================
-- Migration 005: timesheet payment tracking.
--
-- Adds pending/paid status with who and when. Two server-side protections:
--   * a guard trigger so only staff (aal2, via is_staff) can change payment
--     fields, regardless of any client behaviour or future policy mistakes;
--   * an audit trigger writing an append-only entry on every payment change.
-- Idempotent: safe to re-run.
-- =============================================================================

alter table public.timesheets
    add column if not exists payment_status text not null default 'pending'
        check (payment_status in ('pending', 'paid'));
alter table public.timesheets
    add column if not exists paid_at timestamptz;
alter table public.timesheets
    add column if not exists paid_by uuid references public.profiles (id);

create index if not exists timesheets_payment_status_idx on public.timesheets (payment_status);

-- Guard: payment fields are staff-only, enforced in the database.
create or replace function public.guard_timesheet_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if (new.payment_status is distinct from old.payment_status
        or new.paid_at is distinct from old.paid_at
        or new.paid_by is distinct from old.paid_by)
       and not public.is_staff() then
        raise exception 'Only JumbiTech staff can change payment status';
    end if;
    return new;
end;
$$;

drop trigger if exists trg_guard_timesheet_payment on public.timesheets;
create trigger trg_guard_timesheet_payment
    before update on public.timesheets
    for each row execute function public.guard_timesheet_payment();

-- Audit: every payment change recorded server-side.
create or replace function public.audit_timesheet_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.payment_status is distinct from old.payment_status then
        insert into public.audit_log (actor, action, entity, entity_id, detail)
        values (
            auth.uid(),
            'timesheet.payment.' || new.payment_status,
            'timesheet',
            new.id::text,
            jsonb_build_object('week_start', new.week_start, 'candidate_id', new.candidate_id)
        );
    end if;
    return new;
end;
$$;

drop trigger if exists trg_audit_timesheet_payment on public.timesheets;
create trigger trg_audit_timesheet_payment
    after update on public.timesheets
    for each row execute function public.audit_timesheet_payment();
