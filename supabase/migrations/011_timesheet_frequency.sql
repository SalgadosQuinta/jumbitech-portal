-- =============================================================================
-- Migration 011: weekly or monthly timesheets.
--
-- Frequency is a property of the placement. A timesheet's `week_start` becomes
-- the period start: the Monday for weekly, the 1st for monthly. `period_type`
-- records which, so historic sheets stay unambiguous if a placement changes.
--
-- Monthly sheets store days worked per week in `hours` under keys w1..w6,
-- matching the on-screen grid. Weekly sheets keep mon..sun as before, so no
-- existing data needs migrating.
-- Idempotent.
-- =============================================================================

alter table public.placements
    add column if not exists timesheet_frequency text not null default 'weekly'
        check (timesheet_frequency in ('weekly', 'monthly'));

alter table public.timesheets
    add column if not exists period_type text not null default 'weekly'
        check (period_type in ('weekly', 'monthly'));

-- The existing unique (placement_id, week_start) already prevents duplicate
-- periods for both frequencies, since period starts never collide.
