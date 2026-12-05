-- Order items, public tracking tokens, customer records and owner-approved deletes.
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  nama text not null,
  no_hp text not null default '',
  no_hp_normalized text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.services add column if not exists pricing_type text not null default 'kg';
alter table public.services add column if not exists price_per_unit numeric(12,2) not null default 0;
alter table public.services drop constraint if exists services_pricing_type_check;
alter table public.services add constraint services_pricing_type_check check (pricing_type in ('kg','unit'));
alter table public.services add constraint services_price_per_unit_check check (price_per_unit >= 0);

insert into public.customers(nama,no_hp,no_hp_normalized)
select distinct on (coalesce(nullif(n.phone_key,''), 'name:'||lower(trim(o.customer_name))))
  trim(o.customer_name), coalesce(o.customer_phone,''), nullif(n.phone_key,'')
from public.orders o
cross join lateral (select case
  when regexp_replace(coalesce(o.customer_phone,''),'\D','','g') like '0%' then '62'||substr(regexp_replace(o.customer_phone,'\D','','g'),2)
  when regexp_replace(coalesce(o.customer_phone,''),'\D','','g') like '8%' then '62'||regexp_replace(o.customer_phone,'\D','','g')
  else regexp_replace(coalesce(o.customer_phone,''),'\D','','g') end as phone_key) n
where trim(coalesce(o.customer_name,'')) <> ''
order by coalesce(nullif(n.phone_key,''), 'name:'||lower(trim(o.customer_name))), o.created_at desc
on conflict (no_hp_normalized) do nothing;

alter table public.orders drop constraint if exists orders_customer_id_fkey;
alter table public.orders alter column customer_id type uuid using null::uuid;
alter table public.orders add constraint orders_customer_id_fkey foreign key (customer_id) references public.customers(id) on delete set null;
update public.orders o set customer_id=c.id
from public.customers c
where (c.no_hp_normalized is not null and c.no_hp_normalized = case
  when regexp_replace(coalesce(o.customer_phone,''),'\D','','g') like '0%' then '62'||substr(regexp_replace(o.customer_phone,'\D','','g'),2)
  when regexp_replace(coalesce(o.customer_phone,''),'\D','','g') like '8%' then '62'||regexp_replace(o.customer_phone,'\D','','g')
  else regexp_replace(coalesce(o.customer_phone,''),'\D','','g') end)
or (c.no_hp_normalized is null and c.no_hp = coalesce(o.customer_phone,'') and lower(c.nama)=lower(o.customer_name));

alter table public.orders add column if not exists tracking_token text not null default encode(gen_random_bytes(24),'hex');
alter table public.orders add column if not exists pricing_type text not null default 'kg';
alter table public.orders drop constraint if exists orders_weight_kg_check;
alter table public.orders alter column weight_kg drop not null;
alter table public.orders add constraint orders_weight_kg_check check (weight_kg is null or weight_kg > 0);
alter table public.orders drop constraint if exists orders_pricing_type_check;
alter table public.orders add constraint orders_pricing_type_check check (pricing_type in ('kg','unit'));
create unique index if not exists orders_tracking_token_uidx on public.orders(tracking_token);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  nama_item text not null,
  jumlah integer not null check (jumlah > 0),
  catatan text not null default '',
  harga_satuan numeric(12,2),
  created_at timestamptz not null default now()
);
create index if not exists order_items_order_idx on public.order_items(order_id);

create table if not exists public.delete_requests (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('order','customer','service','expense','attendance')),
  target_id text not null,
  target_label text not null,
  alasan text not null,
  snapshot jsonb not null default '{}'::jsonb,
  status text not null default 'Menunggu persetujuan' check (status in ('Menunggu persetujuan','Disetujui','Ditolak')),
  diminta_oleh uuid not null references public.profiles(id),
  diminta_nama text not null default '',
  diputuskan_oleh uuid references public.profiles(id),
  alasan_penolakan text not null default '',
  dibuat_pada timestamptz not null default now(),
  diputuskan_pada timestamptz
);
create unique index if not exists delete_requests_pending_target_uidx
  on public.delete_requests(entity_type,target_id) where status='Menunggu persetujuan';
create index if not exists delete_requests_status_idx on public.delete_requests(status,dibuat_pada desc);

alter table public.customers enable row level security;
alter table public.order_items enable row level security;
alter table public.delete_requests enable row level security;
revoke all on public.customers,public.order_items,public.delete_requests from public,anon,authenticated;
grant all on public.customers,public.order_items,public.delete_requests to service_role;
drop policy if exists owner_read_delete_requests on public.delete_requests;
create policy owner_read_delete_requests on public.delete_requests for select to authenticated using (public.is_owner());

create or replace function public.create_laundry_order(
  p_customer_name text,p_customer_phone text,p_customer_id uuid,p_service_name text,
  p_weight_kg numeric,p_notes text,p_discount numeric,p_owner_override boolean,p_items jsonb
) returns public.orders
language plpgsql security definer set search_path=public as $$
declare
  v_service public.services%rowtype;
  v_order public.orders%rowtype;
  v_customer public.customers%rowtype;
  v_sequence bigint;
  v_subtotal numeric(14,2);
  v_limit numeric(14,2);
  v_discount numeric(14,2):=greatest(coalesce(p_discount,0),0);
  v_phone text:=regexp_replace(coalesce(p_customer_phone,''),'\D','','g');
  v_normalized text;
  v_item jsonb;
begin
  if nullif(trim(p_customer_name),'') is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then
    raise exception 'Nama pelanggan dan rincian pakaian wajib diisi.';
  end if;
  v_normalized:=case when v_phone like '0%' then '62'||substr(v_phone,2) when v_phone like '8%' then '62'||v_phone else v_phone end;
  if p_customer_id is not null then
    select * into v_customer from public.customers where id=p_customer_id;
    if not found then raise exception 'Pelanggan tidak ditemukan.'; end if;
  elsif v_normalized<>'' then
    insert into public.customers(nama,no_hp,no_hp_normalized) values(trim(p_customer_name),coalesce(p_customer_phone,''),v_normalized)
    on conflict(no_hp_normalized) do update set nama=excluded.nama,no_hp=excluded.no_hp,updated_at=now()
    returning * into v_customer;
  else
    insert into public.customers(nama,no_hp) values(trim(p_customer_name),coalesce(p_customer_phone,'')) returning * into v_customer;
  end if;
  select * into v_service from public.services where name=p_service_name and is_active=true;
  if not found then raise exception 'Layanan tidak ditemukan atau tidak aktif.'; end if;
  if v_service.pricing_type='kg' then
    if coalesce(p_weight_kg,0)<=0 then raise exception 'Berat pesanan kiloan wajib lebih dari nol.'; end if;
    v_subtotal:=round(v_service.price_per_kg*p_weight_kg,2);
  else
    if exists(select 1 from jsonb_array_elements(p_items) as x(value) where coalesce((x.value->>'jumlah')::integer,0)<=0 or nullif(trim(x.value->>'nama_item'),'') is null) then
      raise exception 'Nama item dan jumlah pcs wajib valid.';
    end if;
    v_subtotal:=round(v_service.price_per_unit*(select sum((x.value->>'jumlah')::integer) from jsonb_array_elements(p_items) as x(value)),2);
    p_weight_kg:=null;
  end if;
  if v_discount>v_subtotal then raise exception 'Diskon tidak boleh melebihi subtotal pesanan.'; end if;
  select batas_diskon into v_limit from public.shop_settings where id=1;
  if not coalesce(p_owner_override,false) and v_discount>coalesce(v_limit,0) then raise exception 'Diskon melebihi batas admin. Minta owner menerapkan diskon ini.'; end if;
  loop
    update public.order_code_counter set last_value=last_value+1 where id=true returning last_value into v_sequence;
    exit when not exists(select 1 from public.orders where order_code='SKY-'||v_sequence);
  end loop;
  insert into public.orders(order_code,customer_id,customer_name,customer_phone,service_id,service_name,pricing_type,weight_kg,total_price,status_pembayaran,metode_pembayaran,diskon,notes,order_sequence)
  values('SKY-'||v_sequence,v_customer.id,v_customer.nama,v_customer.no_hp,v_service.id,v_service.name,v_service.pricing_type,p_weight_kg,v_subtotal-v_discount,'Belum Lunas',null,v_discount,coalesce(p_notes,''),v_sequence)
  returning * into v_order;
  insert into public.order_code_ledger(sequence_number,order_code,order_id) values(v_sequence,v_order.order_code,v_order.id);
  for v_item in select value from jsonb_array_elements(p_items) loop
    if nullif(trim(v_item->>'nama_item'),'') is null or coalesce((v_item->>'jumlah')::integer,0)<=0 then raise exception 'Nama item dan jumlah pcs wajib valid.'; end if;
    insert into public.order_items(order_id,nama_item,jumlah,catatan,harga_satuan)
    values(v_order.id,trim(v_item->>'nama_item'),(v_item->>'jumlah')::integer,coalesce(v_item->>'catatan',''),case when v_service.pricing_type='unit' then v_service.price_per_unit else null end);
  end loop;
  return v_order;
end;
$$;
revoke all on function public.create_laundry_order(text,text,text,numeric,text,numeric,boolean) from service_role;
revoke all on function public.create_laundry_order(text,text,uuid,text,numeric,text,numeric,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.create_laundry_order(text,text,uuid,text,numeric,text,numeric,boolean,jsonb) to service_role;
