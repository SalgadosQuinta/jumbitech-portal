-- =============================================================================
-- Migration 013: day types on timesheets.
--
-- Records why a day was not worked, so blank days are explained rather than
-- ambiguous. Keyed by date (monthly) or day key (weekly), matching `hours`.
--
--   worked_full | worked_half : chargeable, hours already carried in `hours`
--   public_holiday | annual_leave | sick | not_scheduled | other : nil hours
--
-- Chargeable value continues to come from `hours`, so day types never affect
-- money. They exist for clarity and for the client's records.
-- Idempotent.
-- =============================================================================

alter table public.timesheets
    add column if not exists day_types jsonb not null default '{}'::jsonb;
