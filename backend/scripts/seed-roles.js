import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL || '';
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const ownerEmail = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
const ownerPassword = process.env.OWNER_PASSWORD || '';
const ownerName = String(process.env.OWNER_NAME || 'Pemilik Sky Laundry').trim();
const adminEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();

function stop(message) {
  console.error(`[seed-roles] ${message}`);
  process.exit(1);
}

if (!url || !key) stop('Isi SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY pada backend/.env.');
if (!ownerEmail.includes('@') || ownerPassword.length < 10) stop('Isi OWNER_EMAIL valid dan OWNER_PASSWORD minimal 10 karakter pada backend/.env.');
if (!adminEmail.includes('@')) stop('Set ADMIN_EMAIL ke email akun admin yang sudah ada.');
if (ownerEmail === adminEmail) stop('OWNER_EMAIL dan ADMIN_EMAIL harus berbeda.');

const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

async function findUser(email) {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) stop(`Tidak dapat membaca pengguna Auth: ${error.message}`);
    const found = (data?.users || []).find(user => user.email?.toLowerCase() === email);
    if (found) return found;
    if ((data?.users || []).length < 200) return null;
  }
}

async function saveRole(user, name, role) {
  const { error } = await db.from('profiles').upsert({ id: user.id, full_name: name, phone: '', role }, { onConflict: 'id' });
  if (error) stop(`Gagal menetapkan role ${role}: ${error.message}. Jalankan migrasi role terlebih dahulu.`);
}

async function main() {
  let owner = await findUser(ownerEmail);
  if (!owner) {
    const { data, error } = await db.auth.admin.createUser({ email: ownerEmail, password: ownerPassword, email_confirm: true, user_metadata: { full_name: ownerName } });
    if (error) stop(`Gagal membuat akun owner: ${error.message}`);
    owner = data.user;
  }
  if (!owner?.id) stop('Supabase tidak mengembalikan ID akun owner.');
  await saveRole(owner, ownerName, 'owner');

  const admin = await findUser(adminEmail);
  if (!admin) stop(`Akun admin ${adminEmail} belum ada di Supabase Auth. Buat akun tersebut terlebih dahulu.`);
  await saveRole(admin, admin.user_metadata?.full_name || 'Administrator', 'admin');

  console.log(`[seed-roles] Owner siap: ${ownerEmail}`);
  console.log(`[seed-roles] Admin dipastikan role=admin: ${adminEmail}`);
  console.log('[seed-roles] Password akun owner yang sudah ada tidak diubah oleh seed ulang.');
}

main().catch(error => stop(error?.message || String(error)));
