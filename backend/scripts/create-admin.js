import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD || '';
const fullName = (process.env.ADMIN_NAME || 'Administrator').trim();

function die(message) {
  console.error(`[create-admin] ${message}`);
  process.exit(1);
}

// Nilai .env sering ter-tempel dengan tanda kurung siku, kutip, atau link Markdown
// (mis. dari dokumen). Bersihkan dulu sebelum dipakai.
function cleanValue(raw) {
  return String(raw || '')
    .trim()
    .replace(/\]\([^)]*\)\s*$/, '')   // ekor link Markdown: ](https://...)
    .replace(/^[\[("'`]+/, '')         // kurung/kutip pembuka
    .replace(/[\])"'`]+$/, '')         // kurung/kutip penutup
    .replace(/\/+$/, '');              // slash tambahan di akhir
}

const rawUrl = process.env.SUPABASE_URL || '';
const rawKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabaseUrl = cleanValue(rawUrl);
const serviceRoleKey = cleanValue(rawKey);

if (!supabaseUrl || !serviceRoleKey) die('SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY belum diisi di backend/.env');
if (/YOUR_|GANTI_|XXX/i.test(supabaseUrl) || /YOUR_|GANTI_/i.test(serviceRoleKey)) {
  die('backend/.env masih berisi placeholder. Isi nilai asli dari Supabase Dashboard → Project Settings → API.');
}

let parsedUrl;
try {
  parsedUrl = new URL(supabaseUrl);
} catch {
  die(`SUPABASE_URL tidak valid: "${rawUrl}". Harus berupa URL polos seperti https://abcdefgh.supabase.co (tanpa tanda [ ] ( ) atau teks lain).`);
}
if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
  die(`Protokol SUPABASE_URL tidak dikenal: ${parsedUrl.protocol}// Gunakan https://`);
}

if (!email.includes('@')) die('Setel ADMIN_EMAIL di backend/.env dengan email admin yang valid.');
if (password.length < 8) die('ADMIN_PASSWORD minimal 8 karakter.');

let db;
try {
  db = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
} catch (error) {
  die(`Konfigurasi Supabase tidak valid: ${error?.message || error}`);
}

async function findExistingUser(target) {
  let page = 1;
  for (;;) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) die(`Gagal membaca daftar pengguna Supabase: ${error.message}`);
    const users = data?.users || [];
    const match = users.find(u => (u.email || '').toLowerCase() === target);
    if (match) return match;
    if (users.length < 200) return null;
    page += 1;
  }
}

async function main() {
  let user;
  const { data: created, error: createError } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName }
  });

  if (createError) {
    if (!/exist|already/i.test(createError.message || '')) die(`Gagal membuat pengguna Supabase: ${createError.message}`);
    console.log(`[create-admin] Pengguna ${email} sudah ada, memastikan role admin dan password...`);
    user = await findExistingUser(email);
    if (!user) die(`Pengguna ${email} tidak ditemukan di Supabase Auth.`);
    const { error: updateError } = await db.auth.admin.updateUserById(user.id, { password, email_confirm: true });
    if (updateError) die(`Gagal memperbarui password pengguna: ${updateError.message}`);
  } else {
    user = created?.user;
    if (!user?.id) die('Supabase tidak mengembalikan data pengguna yang dibuat.');
    console.log(`[create-admin] Pengguna dibuat: ${user.email}`);
  }

  const { error: profileError } = await db
    .from('profiles')
    .upsert({ id: user.id, full_name: fullName, phone: '', role: 'admin' }, { onConflict: 'id' });
  if (profileError) die(`Gagal menyetel role admin di tabel profiles: ${profileError.message}. Jalankan supabase/schema.sql di SQL Editor Supabase.`);

  console.log(`[create-admin] Selesai. Admin siap: ${email} (role=admin).`);
  console.log('[create-admin] Masuk lewat "Panel Admin" di http://localhost:4200.');
}

main().catch(error => {
  die(`Gagal terhubung ke ${parsedUrl.host}: ${error?.message || error}. Periksa SUPABASE_URL dan kunci API di backend/.env serta koneksi internet Anda.`);
});
