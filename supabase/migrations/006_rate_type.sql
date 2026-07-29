-- =============================================================================
-- Migration 006: placement rate type.
-- 'daily' placements record full/half days on timesheets; 'hourly' record hours.
-- Idempotent.
-- =============================================================================
alter table public.placements
    add column if not exists rate_type text not null default 'daily'
        check (rate_type in ('daily', 'hourly'));
