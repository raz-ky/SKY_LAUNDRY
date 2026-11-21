create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  phone text not null default '',
  role text not null default 'customer' check (role in ('admin','customer')),
  created_at timestamptz not null default now()
);

create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text not null default '',
  icon text not null default 'fa-shirt',
  price_per_kg numeric(12,2) not null check (price_per_kg >= 0),
  estimated_hours integer not null default 24,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.services add column if not exists icon text not null default 'fa-shirt';

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_code text not null unique,
  customer_id uuid references public.profiles(id) on delete set null,
  customer_name text not null,
  customer_phone text not null default '',
  service_id uuid references public.services(id) on delete set null,
  service_name text not null,
  weight_kg numeric(8,2) not null check (weight_kg > 0),
  total_price numeric(12,2) not null check (total_price >= 0),
  status text not null default 'Diproses'
    check (status in ('Diproses','Dicuci','Setrika','Selesai','Diambil','Dibatalkan')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists orders_code_idx on public.orders(order_code);
create index if not exists orders_created_idx on public.orders(created_at desc);
create index if not exists orders_status_idx on public.orders(status);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''),
          coalesce(new.raw_user_meta_data->>'phone',''))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

insert into public.services (name, description, price_per_kg, estimated_hours)
values
 ('Cuci Kering','Cocok untuk pakaian sehari-hari.',7000,24),
 ('Cuci Setrika','Pakaian bersih dan rapi.',10000,24),
 ('Setrika Saja','Untuk pakaian yang sudah dicuci.',5000,12),
 ('Laundry Express','Layanan cepat dengan estimasi 3 jam.',15000,3)
on conflict (name) do nothing;

alter table public.profiles enable row level security;
alter table public.services enable row level security;
alter table public.orders enable row level security;

-- The Express API uses the service-role key after verifying the user's access token.
-- Keep direct client access restrictive. Public users can read active services only.
drop policy if exists "Anyone can read active services" on public.services;
create policy "Anyone can read active services" on public.services
for select using (is_active = true);

-- Do not expose orders/profiles directly to anonymous browser clients.
-- API uses server-side service role and enforces admin/customer authorization.
