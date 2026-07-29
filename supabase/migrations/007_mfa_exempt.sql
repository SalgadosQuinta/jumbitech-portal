-- =============================================================================
-- Migration 007: per-user MFA exemption (deliberate, audited exception).
--
-- SECURITY NOTE: an exempt user's data becomes reachable with a password alone.
-- This is a deliberate operational override, not a default. It is staff-set,
-- audited, and surfaced in the admin interface so exempt accounts are visible.
--
-- Policies previously required is_aal2(). They now require
-- is_aal2() OR the caller being exempt, via a single helper so the rule lives
-- in one auditable place.
-- =============================================================================

alter table public.profiles
    add column if not exists mfa_exempt boolean not null default false;

-- Replaces is_aal2() at the policy layer: MFA satisfied, or explicitly exempt.
create or replace function public.mfa_ok()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
        or exists (select 1 from public.profiles where id = auth.uid() and mfa_exempt);
$$;

-- is_staff must honour the same rule (staff can be exempted too).
create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'staff')
       and (coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
            or exists (select 1 from public.profiles p where p.id = auth.uid() and p.mfa_exempt));
$$;

-- Point is_aal2() at the same logic so every existing policy picks this up
-- without rewriting 15 policies (and risking missing one).
create or replace function public.is_aal2()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select public.mfa_ok();
$$;

-- Audit every exemption change, server-side.
create or replace function public.audit_mfa_exempt()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.mfa_exempt is distinct from old.mfa_exempt then
        insert into public.audit_log (actor, action, entity, entity_id, detail)
        values (auth.uid(),
                case when new.mfa_exempt then 'user.mfa_exempt.on' else 'user.mfa_exempt.off' end,
                'profile', new.id::text, jsonb_build_object('email', new.email));
    end if;
    return new;
end;
$$;

drop trigger if exists trg_audit_mfa_exempt on public.profiles;
create trigger trg_audit_mfa_exempt
    after update on public.profiles
    for each row execute function public.audit_mfa_exempt();
