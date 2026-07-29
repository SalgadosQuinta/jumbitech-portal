-- =============================================================================
-- Migration 012: test flag for clients, and a guard preventing staff accounts
-- from being marked as test.
--
-- Staff accounts drive the admin console. Hiding one would make the person
-- running the platform invisible in their own lists, so it is blocked in the
-- database rather than only in the interface.
-- Idempotent.
-- =============================================================================

alter table public.clients
    add column if not exists is_test boolean not null default false;

create or replace function public.guard_staff_not_test()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.is_test and new.role = 'staff' then
        raise exception 'Staff accounts cannot be marked as test accounts';
    end if;
    return new;
end;
$$;

drop trigger if exists trg_guard_staff_not_test on public.profiles;
create trigger trg_guard_staff_not_test
    before insert or update on public.profiles
    for each row execute function public.guard_staff_not_test();

-- Clear any existing staff test flags so the guard cannot be tripped later.
update public.profiles set is_test = false where role = 'staff' and is_test;

-- Audit client test-flag changes, mirroring the profile trigger.
create or replace function public.audit_client_test_flag()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.is_test is distinct from old.is_test then
        insert into public.audit_log (actor, action, entity, entity_id, detail)
        values (auth.uid(),
                case when new.is_test then 'client.marked_test' else 'client.marked_live' end,
                'client', new.id::text, jsonb_build_object('name', new.name));
    end if;
    return new;
end;
$$;

drop trigger if exists trg_audit_client_test_flag on public.clients;
create trigger trg_audit_client_test_flag
    after update on public.clients
    for each row execute function public.audit_client_test_flag();
