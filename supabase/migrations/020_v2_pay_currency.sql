-- Contractor pay is set independently of the client rate, in its own currency.
-- The client (supplier) rate defaults to US dollars for new placements.
alter table public.v2_placements add column if not exists contractor_currency text;
alter table public.v2_placements alter column currency set default 'USD';

create or replace function public.v2_set_contractor_pay(p_placement uuid, p_rate numeric, p_currency text)
returns void language plpgsql security definer set search_path = public as $$
declare v_org uuid;
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    if p_rate is not null and p_rate < 0 then raise exception 'Pay rate cannot be negative'; end if;
    if p_currency is not null and p_currency !~ '^[A-Z]{3}$' then raise exception 'Currency must be a three letter code'; end if;
    update public.v2_placements set contractor_rate = p_rate, contractor_currency = p_currency
    where id = p_placement returning org_id into v_org;
    if v_org is null then raise exception 'Placement not found'; end if;
    perform public.v2_log(v_org, 'placement.pay_rate', 'placement', p_placement::text,
        jsonb_build_object('rate', p_rate, 'currency', p_currency));
end $$;

-- Payments are recorded in the contractor's pay currency.
create or replace function public.v2_record_payout(p_placement uuid, p_month date, p_amount numeric, p_paid_on date, p_reference text)
returns uuid language plpgsql security definer set search_path = public as $$
declare pl public.v2_placements%rowtype; v_id uuid; v_month date := date_trunc('month', p_month)::date; v_cur text;
begin
    if not public.v2_is_ops() then raise exception 'Not permitted'; end if;
    select * into pl from public.v2_placements where id = p_placement;
    if not found then raise exception 'Placement not found'; end if;
    if p_amount is null or p_amount < 0 then raise exception 'Enter the amount paid'; end if;
    v_cur := coalesce(pl.contractor_currency, pl.currency);
    insert into public.v2_payouts (placement_id, contractor_id, month, currency, amount, paid_on, reference, created_by)
    values (pl.id, pl.contractor_id, v_month, v_cur, p_amount, coalesce(p_paid_on, current_date), coalesce(p_reference, ''), auth.uid())
    on conflict (placement_id, month) do update set amount = excluded.amount, currency = excluded.currency,
        paid_on = excluded.paid_on, reference = excluded.reference, created_by = excluded.created_by
    returning id into v_id;
    perform public.v2_log(pl.org_id, 'payout.record', 'payout', v_id::text,
        jsonb_build_object('month', v_month, 'amount', p_amount, 'currency', v_cur));
    return v_id;
end $$;

revoke execute on function public.v2_set_contractor_pay(uuid, numeric, text) from public, anon;
grant execute on function public.v2_set_contractor_pay(uuid, numeric, text) to authenticated;

-- Sample data: pay currency is the same as the sample client currency.
update public.v2_placements pl set contractor_currency = pl.currency
from public.v2_orgs o where o.id = pl.org_id and o.is_test and pl.contractor_currency is null;

notify pgrst, 'reload schema';
