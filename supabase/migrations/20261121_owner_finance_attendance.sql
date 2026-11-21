-- Role-based owner dashboard, finance, employees, and attendance.
-- Safe to run more than once.

begin;

alter table public.profiles
  drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check check (role in ('owner', 'admin', 'customer'));

create table if not exists public.pengeluaran (
  id uuid primary key default gen_random_uuid(),
  tanggal date not null default (now() at time zone 'Asia/Jakarta')::date,
  kategori text not null check (kategori in ('Deterjen','Listrik','Gaji','Perawatan Mesin','Lain-lain')),
  keterangan text not null default '',
  jumlah numeric(14,2) not null check (jumlah > 0),
  dibuat_oleh uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.karyawan (
  id uuid primary key default gen_random_uuid(),
  nama text not null,
  jabatan text not null default '',
  no_hp text not null default '',
  pin_hash text not null,
  aktif boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.absensi (
  id uuid primary key default gen_random_uuid(),
  karyawan_id uuid not null references public.karyawan(id) on delete cascade,
  tanggal date not null,
  jam_masuk timestamptz,
  jam_pulang timestamptz,
  foto_masuk_url text,
  foto_pulang_url text,
  latitude numeric(10,7),
  longitude numeric(10,7),
  status text not null check (status in ('Hadir','Terlambat','Perlu ditinjau','Menunggu verifikasi','Sakit','Izin','Alpa','Ditolak')),
  jenis_pengajuan text check (jenis_pengajuan in ('Sakit','Izin')),
  bukti_pengajuan_url text,
  keterangan text not null default '',
  diverifikasi_oleh uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  constraint attendance_employee_day_unique unique (karyawan_id, tanggal)
);

create table if not exists public.shop_settings (
  id smallint primary key default 1 check (id = 1),
  jam_masuk time not null default '07:00',
  jam_pulang time not null default '17:00',
  radius_meter integer not null default 200 check (radius_meter > 0),
  latitude numeric(10,7) not null default -0.260911,
  longitude numeric(10,7) not null default 109.362105,
  jendela_masuk_mulai time not null default '05:00',
  jendela_masuk_selesai time not null default '12:00',
  jendela_pulang_mulai time not null default '12:00',
  jendela_pulang_selesai time not null default '23:00',
  updated_at timestamptz not null default now()
);
insert into public.shop_settings (id) values (1) on conflict (id) do nothing;

create index if not exists pengeluaran_tanggal_idx on public.pengeluaran(tanggal desc);
create index if not exists attendance_tanggal_idx on public.absensi(tanggal desc);
create index if not exists attendance_employee_tanggal_idx on public.absensi(karyawan_id, tanggal desc);

alter table public.pengeluaran enable row level security;
alter table public.karyawan enable row level security;
alter table public.absensi enable row level security;
alter table public.shop_settings enable row level security;

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'owner');
$$;
revoke all on function public.is_owner() from public;
grant execute on function public.is_owner() to authenticated;

drop policy if exists owner_read_pengeluaran on public.pengeluaran;
create policy owner_read_pengeluaran on public.pengeluaran for select to authenticated
  using (public.is_owner());
drop policy if exists owner_write_pengeluaran on public.pengeluaran;
create policy owner_write_pengeluaran on public.pengeluaran for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

drop policy if exists owner_manage_employees on public.karyawan;
create policy owner_manage_employees on public.karyawan for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
drop policy if exists owner_manage_attendance on public.absensi;
create policy owner_manage_attendance on public.absensi for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
drop policy if exists owner_manage_shop_settings on public.shop_settings;
create policy owner_manage_shop_settings on public.shop_settings for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attendance-private', 'attendance-private', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists owner_read_attendance_photos on storage.objects;
create policy owner_read_attendance_photos on storage.objects for select to authenticated
  using (bucket_id = 'attendance-private' and public.is_owner());

notify pgrst, 'reload schema';

commit;
