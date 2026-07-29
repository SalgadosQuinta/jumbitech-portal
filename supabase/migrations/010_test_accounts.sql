-- =============================================================================
-- Migration 010: test account flag.
--
-- Lets JumbiTech keep exercising the platform without polluting live figures.
-- Test accounts are hidden from admin lists by default and excluded from every
-- financial rollup. The flag lives on the profile; timesheets and placements
-- inherit it through the candidate relationship, so nothing else needs marking.
--
-- Existing known test accounts are flagged below (idempotent, matched by email).
-- =============================================================================

alter table public.profiles
    add column if not exists is_test boolean not null default false;

create index if not exists profiles_is_test_idx on public.profiles (is_test);

-- Audit changes to the flag, so nobody can quietly hide a live account.
create or replace function public.audit_test_flag()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.is_test is distinct from old.is_test then
        insert into public.audit_log (actor, action, entity, entity_id, detail)
        values (auth.uid(),
                case when new.is_test then 'user.marked_test' else 'user.marked_live' end,
                'profile', new.id::text, jsonb_build_object('email', new.email));
    end if;
    return new;
end;
$$;

drop trigger if exists trg_audit_test_flag on public.profiles;
create trigger trg_audit_test_flag
    after update on public.profiles
    for each row execute function public.audit_test_flag();

-- Flag the accounts used for testing so far.
update public.profiles
set is_test = true
where email in ('test@jumbitech.com');
