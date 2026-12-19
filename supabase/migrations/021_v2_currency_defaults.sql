-- Usual case: client (supplier) rate in pounds, contractor pay in US dollars.
alter table public.v2_placements alter column currency set default 'GBP';
alter table public.v2_placements alter column contractor_currency set default 'USD';
