-- Contractor pay: a pay rate per placement (separate from the client day rate),
-- and a record of monthly payments to each contractor.
-- Contractors see their own; JumbiTech ops see all; client approvers see none.

alter table public.v2_placements add column if not exists contractor_rate numeric(10,2);

create table if not exists public.v2_payouts (
    id            uuid primary key default gen_random_uuid(),
    placement_id  uuid not null references public.v2_placements (id) on delete cascade,
    contractor_id uuid not null references auth.users (id) on delete restrict,
    month         date not null,                 -- first day of the month worked
    currency      text not null default 'GBP',
    amount        numeric(12,2) not null check (amount >= 0),
    paid_on       date not null,
    reference     text not null default '',
    created_by    uuid references auth.users (id),
    created_at    timestamptz not null default now(),
    unique (placement_id, month)
);
create index if not exists v2_payouts_contractor_idx on public.v2_payouts (contractor_id);

alter table public.v2_payouts enable row level security;
drop policy if exists v2_payouts_read on public.v2_payouts;
create policy v2_payouts_read on public.v2_payouts for select to authenticated
    using (public.v2_is_ops() or (public.v2_aal2() and contractor_id = public.v2_uid()));
revoke all on public.v2_payouts from anon, authenticated;
grant select on public.v2_payouts to authenticated;

create or replace function public.v2_set_contractor_rate(p_placement uuid, p_rate numeric)
returns void language plpgsql security definer set search_path = public as $$
declare v_org uuid;
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    if p_rate is not null and p_rate < 0 then raise exception 'Pay rate cannot be negative'; end if;
    update public.v2_placements set contractor_rate = p_rate where id = p_placement returning org_id into v_org;
    if v_org is null then raise exception 'Placement not found'; end if;
    perform public.v2_log(v_org, 'placement.pay_rate', 'placement', p_placement::text, jsonb_build_object('rate', p_rate));
end $$;

create or replace function public.v2_record_payout(p_placement uuid, p_month date, p_amount numeric, p_paid_on date, p_reference text)
returns uuid language plpgsql security definer set search_path = public as $$
declare pl public.v2_placements%rowtype; v_id uuid; v_month date := date_trunc('month', p_month)::date;
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    select * into pl from public.v2_placements where id = p_placement;
    if not found then raise exception 'Placement not found'; end if;
    if p_amount is null or p_amount < 0 then raise exception 'Enter the amount paid'; end if;
    insert into public.v2_payouts (placement_id, contractor_id, month, currency, amount, paid_on, reference, created_by)
    values (pl.id, pl.contractor_id, v_month, pl.currency, p_amount, coalesce(p_paid_on, current_date), coalesce(p_reference, ''), auth.uid())
    on conflict (placement_id, month) do update set amount = excluded.amount, paid_on = excluded.paid_on,
        reference = excluded.reference, created_by = excluded.created_by
    returning id into v_id;
    perform public.v2_log(pl.org_id, 'payout.record', 'payout', v_id::text,
        jsonb_build_object('month', v_month, 'amount', p_amount, 'currency', pl.currency));
    return v_id;
end $$;

create or replace function public.v2_delete_payout(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_org uuid;
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    select pl.org_id into v_org from public.v2_payouts p join public.v2_placements pl on pl.id = p.placement_id where p.id = p_id;
    delete from public.v2_payouts where id = p_id;
    if v_org is not null then perform public.v2_log(v_org, 'payout.delete', 'payout', p_id::text, '{}'::jsonb); end if;
end $$;

revoke execute on function public.v2_set_contractor_rate(uuid, numeric), public.v2_record_payout(uuid, date, numeric, date, text),
    public.v2_delete_payout(uuid) from public, anon;
grant execute on function public.v2_set_contractor_rate(uuid, numeric), public.v2_record_payout(uuid, date, numeric, date, text),
    public.v2_delete_payout(uuid) to authenticated;

-- Sample data only (test organisations): a pay rate at about 62% of the client
-- rate, and payments for each fully approved month up to two months ago, paid
-- on the 5th of the following month (last month is left unpaid to show what is due). Removed by v2_purge_sample_data().
update public.v2_placements pl set contractor_rate = round(pl.day_rate * 0.62)
from public.v2_orgs o where o.id = pl.org_id and o.is_test and pl.contractor_rate is null;

insert into public.v2_payouts (placement_id, contractor_id, month, currency, amount, paid_on, reference)
select pl.id, pl.contractor_id, m.month, pl.currency, m.days * pl.contractor_rate,
       (m.month + interval '1 month' + interval '4 days')::date, 'SAMPLE-' || to_char(m.month, 'YYYYMM')
from public.v2_placements pl
join public.v2_orgs o on o.id = pl.org_id and o.is_test
join lateral (
    select date_trunc('month', p.period_start)::date as month, sum(p.chargeable_days) as days
    from public.v2_periods p where p.placement_id = pl.id
    group by 1 having bool_and(p.status = 'approved')
) m on m.month < (date_trunc('month', current_date) - interval '1 month')::date
on conflict (placement_id, month) do nothing;

notify pgrst, 'reload schema';
