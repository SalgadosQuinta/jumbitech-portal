-- =============================================================================
-- Migration 009: proof of payment attachments.
--
-- Files live in a private 'payment-proofs' bucket, served only via short-lived
-- signed URLs. Staff upload and view; a candidate may view proof for their own
-- timesheet (path convention: <candidate_uid>/<timesheet_id>-<n>.<ext>).
-- Idempotent.
-- =============================================================================

alter table public.timesheets
    add column if not exists payment_proofs jsonb not null default '[]'::jsonb;
alter table public.timesheets
    add column if not exists payment_reference text not null default '';

insert into storage.buckets (id, name, public)
values ('payment-proofs', 'payment-proofs', false)
on conflict (id) do nothing;

drop policy if exists "proofs: staff all" on storage.objects;
create policy "proofs: staff all" on storage.objects
    for all using (bucket_id = 'payment-proofs' and public.is_staff())
    with check (bucket_id = 'payment-proofs' and public.is_staff());

drop policy if exists "proofs: candidate read own" on storage.objects;
create policy "proofs: candidate read own" on storage.objects
    for select using (
        bucket_id = 'payment-proofs'
        and (storage.foldername(name))[1] = auth.uid()::text
        and public.mfa_ok()
    );
