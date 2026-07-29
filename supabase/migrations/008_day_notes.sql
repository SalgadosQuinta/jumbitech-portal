-- =============================================================================
-- Migration 008: per-day notes on timesheets.
-- Stored as a jsonb map keyed the same way as hours, e.g. {"mon": "On site"}.
-- The existing week-level `notes` field is retained for general comments.
-- Idempotent.
-- =============================================================================
alter table public.timesheets
    add column if not exists day_notes jsonb not null default '{}'::jsonb;
