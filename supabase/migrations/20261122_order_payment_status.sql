begin;

alter table public.orders
  add column if not exists status_pembayaran text not null default 'Belum Lunas';

update public.orders
set status_pembayaran = 'Belum Lunas'
where status_pembayaran is null;

alter table public.orders
  alter column status_pembayaran set default 'Belum Lunas',
  alter column status_pembayaran set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'orders_status_pembayaran_check'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_status_pembayaran_check
      check (status_pembayaran in ('Belum Lunas', 'Lunas'));
  end if;
end;
$$;

create index if not exists orders_payment_created_idx
  on public.orders(status_pembayaran, created_at desc);

-- Order writes go through Express with requireAdmin (owner/admin) and the
-- service-role key, so existing restrictive client RLS policies stay unchanged.
notify pgrst, 'reload schema';

commit;
