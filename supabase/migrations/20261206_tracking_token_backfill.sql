-- Preserve valid tokens and replace legacy UUID/short tokens with 256-bit hex tokens.
alter table public.orders alter column tracking_token drop not null;

update public.orders
set tracking_token = encode(gen_random_bytes(32), 'hex')
where tracking_token is null
   or tracking_token !~ '^[0-9a-f]{64}$';

alter table public.orders
  alter column tracking_token set default encode(gen_random_bytes(32), 'hex'),
  alter column tracking_token set not null;

create unique index if not exists orders_tracking_token_uidx
  on public.orders (tracking_token);
