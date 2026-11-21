begin;

create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  waktu timestamptz not null default now(),
  user_id uuid,
  nama_user text not null default '',
  peran text not null default '',
  aksi text not null,
  tabel text not null,
  record_id text not null default '',
  nilai_lama jsonb,
  nilai_baru jsonb,
  keterangan text not null default ''
);
create index if not exists audit_logs_waktu_idx on public.audit_logs(waktu desc);
create index if not exists audit_logs_user_idx on public.audit_logs(user_id,waktu desc);
create index if not exists audit_logs_aksi_idx on public.audit_logs(aksi,waktu desc);
alter table public.audit_logs enable row level security;
revoke all on public.audit_logs from public, anon, authenticated;
grant select on public.audit_logs to authenticated;
drop policy if exists owner_read_audit_logs on public.audit_logs;
create policy owner_read_audit_logs on public.audit_logs for select to authenticated using (public.is_owner());

alter table public.orders add column if not exists metode_pembayaran text;
alter table public.orders add column if not exists dibayar_pada timestamptz;
alter table public.orders add column if not exists diskon numeric(14,2) not null default 0 check (diskon >= 0);
alter table public.orders add column if not exists order_sequence bigint unique;
alter table public.orders add column if not exists alasan_pembatalan text not null default '';
alter table public.orders drop constraint if exists orders_metode_pembayaran_check;
alter table public.orders add constraint orders_metode_pembayaran_check
  check (metode_pembayaran is null or metode_pembayaran in ('Cash','Transfer','EDC','QRIS'));
update public.orders set dibayar_pada=created_at where status_pembayaran='Lunas' and dibayar_pada is null;
create index if not exists orders_paid_at_idx on public.orders(dibayar_pada desc) where status_pembayaran='Lunas';

alter table public.pengeluaran add column if not exists status_persetujuan text not null default 'Disetujui';
alter table public.pengeluaran add column if not exists bukti_url text not null default '';
alter table public.pengeluaran add column if not exists alasan_penolakan text not null default '';
alter table public.pengeluaran drop constraint if exists pengeluaran_status_persetujuan_check;
alter table public.pengeluaran add constraint pengeluaran_status_persetujuan_check
  check (status_persetujuan in ('Menunggu persetujuan','Disetujui','Ditolak'));

alter table public.shop_settings add column if not exists batas_diskon numeric(14,2) not null default 0 check (batas_diskon >= 0);

create table if not exists public.setoran (
  id uuid primary key default gen_random_uuid(),
  tanggal date not null default (now() at time zone 'Asia/Jakarta')::date,
  jumlah numeric(14,2) not null check (jumlah > 0),
  disetor_oleh uuid not null references public.profiles(id),
  nama_penyetor text not null default '',
  status text not null default 'Menunggu konfirmasi' check (status in ('Menunggu konfirmasi','Dikonfirmasi')),
  dikonfirmasi_oleh uuid references public.profiles(id),
  dikonfirmasi_pada timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists setoran_tanggal_idx on public.setoran(tanggal desc);
alter table public.setoran enable row level security;
revoke all on public.setoran from public, anon, authenticated;
drop policy if exists owner_read_setoran on public.setoran;
create policy owner_read_setoran on public.setoran for select to authenticated using (public.is_owner());

create table if not exists public.order_code_counter (
  id boolean primary key default true check (id),
  last_value bigint not null default 0
);
insert into public.order_code_counter(id,last_value) values (true,0) on conflict (id) do nothing;
insert into public.order_code_counter(id,last_value)
select true,coalesce(max(substring(order_code from 5)::bigint),0)
from public.orders where order_code ~ '^SKY-[0-9]+$'
on conflict (id) do update set last_value=greatest(public.order_code_counter.last_value,excluded.last_value);
create table if not exists public.order_code_ledger (
  sequence_number bigint primary key,
  order_code text not null unique,
  order_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists order_code_ledger_created_idx on public.order_code_ledger(created_at);
alter table public.order_code_counter enable row level security;
alter table public.order_code_ledger enable row level security;
revoke all on public.order_code_counter, public.order_code_ledger from public, anon, authenticated;

create or replace function public.create_laundry_order(
  p_customer_name text,
  p_customer_phone text,
  p_service_name text,
  p_weight_kg numeric,
  p_notes text,
  p_discount numeric,
  p_owner_override boolean
) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_service public.services%rowtype;
  v_order public.orders%rowtype;
  v_sequence bigint;
  v_subtotal numeric(14,2);
  v_limit numeric(14,2);
  v_discount numeric(14,2) := greatest(coalesce(p_discount,0),0);
begin
  if nullif(trim(p_customer_name),'') is null or coalesce(p_weight_kg,0) <= 0 then
    raise exception 'Nama pelanggan dan berat pesanan wajib valid.';
  end if;
  select * into v_service from public.services where name=p_service_name and is_active=true;
  if not found then raise exception 'Layanan tidak ditemukan atau tidak aktif.'; end if;
  v_subtotal := round(v_service.price_per_kg * p_weight_kg,2);
  if v_discount > v_subtotal then raise exception 'Diskon tidak boleh melebihi subtotal pesanan.'; end if;
  select batas_diskon into v_limit from public.shop_settings where id=1;
  if not coalesce(p_owner_override,false) and v_discount > coalesce(v_limit,0) then
    raise exception 'Diskon melebihi batas admin. Minta owner menerapkan diskon ini.';
  end if;
  loop
    update public.order_code_counter set last_value=last_value+1 where id=true returning last_value into v_sequence;
    exit when not exists (select 1 from public.orders where order_code='SKY-'||v_sequence);
  end loop;
  insert into public.orders(order_code,customer_name,customer_phone,service_id,service_name,weight_kg,total_price,status_pembayaran,metode_pembayaran,diskon,notes,order_sequence)
  values ('SKY-'||v_sequence,trim(p_customer_name),coalesce(p_customer_phone,''),v_service.id,v_service.name,p_weight_kg,v_subtotal-v_discount,'Belum Lunas',null,v_discount,coalesce(p_notes,''),v_sequence)
  returning * into v_order;
  insert into public.order_code_ledger(sequence_number,order_code,order_id) values(v_sequence,v_order.order_code,v_order.id);
  return v_order;
end;
$$;
revoke all on function public.create_laundry_order(text,text,text,numeric,text,numeric,boolean) from public, anon, authenticated;
grant execute on function public.create_laundry_order(text,text,text,numeric,text,numeric,boolean) to service_role;

create or replace function public.keep_order_code_ledger()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  update public.order_code_ledger set order_id=null where order_id=old.id;
  return old;
end;
$$;
drop trigger if exists orders_keep_code_ledger on public.orders;
create trigger orders_keep_code_ledger before delete on public.orders
for each row execute function public.keep_order_code_ledger();

notify pgrst, 'reload schema';
commit;
