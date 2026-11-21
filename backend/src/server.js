import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { promisify } from 'node:util';
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { adminDb, authClient } from './supabase.js';
import { createEmployeeToken, requireAuth, requireAdmin, requireOwner, requireEmployee } from './middleware.js';

const app = express();
app.use(helmet());
const allowedOrigins = (process.env.FRONTEND_ORIGIN || 'http://localhost:4200,http://127.0.0.1:4200')
  .split(',').map(origin => origin.trim()).filter(Boolean);
app.use(cors({ origin: (origin, callback) => callback(null, !origin || allowedOrigins.includes(origin)) }));
app.use(express.json({ limit: '4mb' }));
app.use(morgan('dev'));

const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const scrypt = promisify(scryptCallback);
const expenseCategories = ['Deterjen', 'Listrik', 'Gaji', 'Perawatan Mesin', 'Lain-lain'];
const attendanceStatuses = ['Hadir', 'Terlambat', 'Perlu ditinjau', 'Menunggu verifikasi', 'Sakit', 'Izin', 'Alpa', 'Ditolak'];
const jakartaDate = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const jakartaClock = (date = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
const jakartaDayStart = date => new Date(`${date}T00:00:00+07:00`).toISOString();
const nextJakartaDate = date => {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
};
const toJakartaTimestamp = (date, time) => time ? new Date(`${date}T${String(time).slice(0, 5)}:00+07:00`).toISOString() : null;
const hashPin = async pin => {
  const salt = randomBytes(16).toString('hex');
  const hash = await scrypt(String(pin), salt, 64);
  return `scrypt$${salt}$${Buffer.from(hash).toString('hex')}`;
};
const verifyPin = async (pin, encoded) => {
  const [algorithm, salt, stored] = String(encoded || '').split('$');
  if (algorithm !== 'scrypt' || !salt || !stored) return false;
  const computed = Buffer.from(await scrypt(String(pin), salt, 64));
  const expected = Buffer.from(stored, 'hex');
  return computed.length === expected.length && timingSafeEqual(computed, expected);
};
const haversineMeters = (lat1, lon1, lat2, lon2) => {
  const radians = degrees => degrees * Math.PI / 180;
  const dLat = radians(lat2 - lat1), dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};
const parseImageData = dataUrl => {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!match) return null;
  const buffer = Buffer.from(match[2], 'base64');
  return buffer.length > 0 && buffer.length <= 2.5 * 1024 * 1024 ? { contentType: match[1], buffer } : null;
};
const uploadAttendanceImage = async (employeeId, date, name, dataUrl) => {
  const image = parseImageData(dataUrl);
  if (!image) return { path: null, error: 'Foto/bukti tidak ada atau formatnya tidak didukung (maksimal 2,5 MB).' };
  const path = `${employeeId}/${date}/${name}-${Date.now()}.${image.contentType.split('/')[1]}`;
  const { error } = await adminDb.storage.from('attendance-private').upload(path, image.buffer, { contentType: image.contentType, upsert: false });
  return error ? { path: null, error: 'Foto gagal diunggah ke penyimpanan privat.' } : { path, error: null };
};
const isSupabaseConnectionError = error => /fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN/i.test(`${error?.message || ''} ${error?.cause?.code || ''}`);
const fail = (res, error) => {
  if (isSupabaseConnectionError(error)) {
    return res.status(503).json({ message: 'Backend tidak dapat terhubung ke Supabase. Periksa SUPABASE_URL di backend/.env dan koneksi jaringan server.' });
  }
  console.error('Permintaan database gagal:', {
    code: error?.code,
    message: error?.message,
    details: error?.details,
    hint: error?.hint
  });
  if (error?.code === '42703' || error?.code === 'PGRST204') {
    return res.status(503).json({ message: 'Skema database Supabase belum sinkron. Jalankan migrasi 20261102_add_service_icon.sql, 20261121_owner_finance_attendance.sql, dan 20261122_order_payment_status.sql di SQL Editor Supabase.' });
  }
  if (error?.code === '42P01' || error?.code === 'PGRST205') {
    return res.status(503).json({ message: 'Tabel yang dibutuhkan belum tersedia. Jalankan supabase/schema.sql (jika belum pernah dipasang), lalu migrasi 20261121_owner_finance_attendance.sql.' });
  }
  if (error?.code === '42501') {
    return res.status(503).json({ message: 'Supabase menolak akses database. Pastikan backend menggunakan SUPABASE_SERVICE_ROLE_KEY yang benar.' });
  }
  if (error?.code === '28P01' || error?.code === 'PGRST301') {
    return res.status(503).json({ message: 'Kredensial Supabase backend tidak valid. Periksa SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY pada environment deployment.' });
  }
  return res.status(500).json({ message: 'Permintaan database gagal. Periksa konfigurasi dan log backend.' });
};
const logAttendanceError = (endpoint, error) => console.error(`[${endpoint}] Permintaan Supabase gagal:`, {
  code: error?.code,
  message: error?.message || String(error),
  details: error?.details,
  hint: error?.hint,
  cause: error?.cause
});
const serviceIcons = new Set([
  'fa-shirt', 'fa-jug-detergent', 'fa-box', 'fa-stopwatch',
  'fa-basket-shopping', 'fa-soap', 'fa-water', 'fa-sparkles'
]);

app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'Sky Laundry API' }));

app.get('/api/maintenance/supabase', asyncRoute(async (req, res) => {
  if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ message: 'Unauthorized' });
  }

  const { error } = await authClient
    .from('services')
    .select('id')
    .eq('is_active', true)
    .limit(1);

  if (error) {
    console.error('Supabase maintenance ping failed:', error.message);
    return res.status(503).json({ message: 'Supabase maintenance check failed.' });
  }

  res.json({ status: 'ok', checked_at: new Date().toISOString() });
}));

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ message: 'Email dan password wajib diisi.' });
  const { data, error } = await authClient.auth.signInWithPassword({ email: String(email).trim().toLowerCase(), password });
  if (error) {
    if (isSupabaseConnectionError(error)) {
      return res.status(503).json({ message: 'Backend tidak dapat terhubung ke Supabase. Periksa SUPABASE_URL di backend/.env dan koneksi jaringan server.' });
    }
    return res.status(401).json({ message: 'Email atau password tidak sesuai.' });
  }
  if (!data.session?.access_token || !data.user?.id) {
    return res.status(502).json({ message: 'Supabase tidak mengembalikan sesi login. Coba lagi beberapa saat.' });
  }
  const { data: profile, error: profileError } = await adminDb
    .from('profiles').select('role,full_name').eq('id', data.user.id).maybeSingle();
  if (profileError) {
    console.error('Gagal memeriksa profil saat login:', profileError.message);
    return res.status(503).json({ message: 'Profil admin tidak dapat diperiksa. Pastikan schema.sql sudah dijalankan dan konfigurasi Supabase backend benar.' });
  }
  if (!['owner', 'admin'].includes(profile?.role)) {
    await authClient.auth.signOut();
    return res.status(403).json({ message: profile ? 'Akun ini tidak memiliki akses dashboard. Hubungi owner untuk mengatur role.' : 'Profil akun belum tersedia. Siapkan profil admin atau owner terlebih dahulu.' });
  }
  res.json({ access_token: data.session.access_token, user: { id: data.user.id, email: data.user.email, ...profile } });
}));
app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: { id: req.user.id, email: req.user.email, ...req.profile } }));

app.get('/api/services', asyncRoute(async (_req, res) => {
  const { data, error } = await adminDb.from('services').select('*').eq('is_active', true).order('price_per_kg');
  if (error) return fail(res, error);
  res.json(data || []);
}));
app.get('/api/admin/services', requireAuth, requireAdmin, asyncRoute(async (_req, res) => {
  const { data, error } = await adminDb.from('services').select('*').order('created_at', { ascending: false });
  if (error) return fail(res, error);
  res.json(data || []);
}));
app.post('/api/admin/services', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const { name, description = '', icon = 'fa-shirt', price_per_kg, estimated_hours = 24, is_active = true } = req.body || {};
  const normalizedName = String(name || '').trim();
  const normalizedDescription = String(description || '').trim();
  const price = Number(price_per_kg);
  const hours = Number(estimated_hours);
  if (!normalizedName || !Number.isFinite(price) || price < 0) return res.status(400).json({ message: 'Nama layanan dan harga valid wajib diisi.' });
  if (!Number.isInteger(hours) || hours < 1) return res.status(400).json({ message: 'Estimasi waktu harus berupa bilangan bulat minimal 1 jam.' });
  if (!serviceIcons.has(icon)) return res.status(400).json({ message: 'Ikon layanan tidak valid.' });
  const { data, error } = await adminDb.from('services').insert({ name: normalizedName, description: normalizedDescription, icon, price_per_kg: price, estimated_hours: hours, is_active: typeof is_active === 'boolean' ? is_active : true }).select().single();
  if (error?.code === '23505') return res.status(409).json({ message: 'Nama layanan sudah digunakan. Gunakan nama yang berbeda.' });
  if (error) return fail(res, error);
  res.status(201).json(data);
}));
app.patch('/api/admin/services/:id', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const allowed = ['name','description','icon','price_per_kg','estimated_hours','is_active'];
  const patch = Object.fromEntries(Object.entries(req.body || {}).filter(([key]) => allowed.includes(key)));
  if (!Object.keys(patch).length) return res.status(400).json({ message: 'Tidak ada perubahan yang dikirim.' });
  if (patch.icon !== undefined && !serviceIcons.has(patch.icon)) return res.status(400).json({ message: 'Ikon layanan tidak valid.' });
  const { data, error } = await adminDb.from('services').update(patch).eq('id', req.params.id).select().single();
  if (error) return fail(res, error);
  res.json(data);
}));
app.delete('/api/admin/services/:id', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const { data, error } = await adminDb.from('services').delete().eq('id', req.params.id).select().maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Layanan tidak ditemukan.' });
  res.json(data);
}));

app.get('/api/orders/track/:code', asyncRoute(async (req, res) => {
  const code = String(req.params.code || '').trim();
  const { data, error } = await adminDb.from('orders')
    .select('order_code,customer_name,service_name,weight_kg,total_price,status,created_at')
    .eq('order_code', code).maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Pesanan tidak ditemukan. Periksa kembali kode pesanan.' });
  res.json(data);
}));
app.get('/api/admin/orders', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  let query = adminDb.from('orders').select('*').order('created_at', { ascending: false }).limit(500);
  if (req.query.status && req.query.status !== 'Semua') query = query.eq('status', req.query.status);
  if (req.query.q) query = query.or(`order_code.ilike.%${String(req.query.q).replace(/[(),]/g,'')}%,customer_name.ilike.%${String(req.query.q).replace(/[(),]/g,'')}%`);
  const { data, error } = await query;
  if (error) return fail(res, error);
  res.json(data || []);
}));
app.post('/api/admin/orders', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const b = req.body || {};
  if (!b.customer_name || !b.service_name || !Number(b.weight_kg) || Number(b.weight_kg) <= 0) return res.status(400).json({ message: 'Nama pelanggan, layanan, dan berat wajib valid.' });
  const { data: service } = await adminDb.from('services').select('*').eq('name', b.service_name).maybeSingle();
  if (!service) return res.status(400).json({ message: 'Layanan tidak ditemukan.' });
  const order_code = `SKY-${Date.now().toString().slice(-8)}`;
  const payload = { order_code, customer_name: b.customer_name, customer_phone: b.customer_phone || '', service_id: service.id, service_name: service.name, weight_kg: Number(b.weight_kg), total_price: Number(service.price_per_kg) * Number(b.weight_kg), status_pembayaran: 'Belum Lunas', notes: b.notes || '' };
  const { data, error } = await adminDb.from('orders').insert(payload).select().single();
  if (error) return fail(res, error);
  res.status(201).json(data);
}));
app.patch('/api/admin/orders/:id/status', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const valid = ['Diproses','Dicuci','Setrika','Selesai','Diambil','Dibatalkan'];
  if (!valid.includes(req.body?.status)) return res.status(400).json({ message: 'Status tidak valid.' });
  const { data, error } = await adminDb.from('orders').update({ status: req.body.status, updated_at: new Date().toISOString() }).eq('id', req.params.id).select().single();
  if (error) return fail(res, error);
  res.json(data);
}));
app.patch('/api/admin/orders/:id/payment-status', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const status = req.body?.status_pembayaran;
  if (!['Belum Lunas', 'Lunas'].includes(status)) {
    return res.status(400).json({ message: 'Status pembayaran harus Belum Lunas atau Lunas.' });
  }
  const { data, error } = await adminDb.from('orders')
    .update({ status_pembayaran: status, updated_at: new Date().toISOString() })
    .eq('id', req.params.id)
    .select()
    .maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Pesanan tidak ditemukan.' });
  res.json(data);
}));
app.patch('/api/admin/orders/:id', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const b = req.body || {};
  if (!b.customer_name || !b.service_name || !(Number(b.weight_kg) > 0)) return res.status(400).json({ message: 'Nama pelanggan, layanan, dan berat wajib valid.' });
  const { data: service } = await adminDb.from('services').select('*').eq('name', b.service_name).maybeSingle();
  if (!service) return res.status(400).json({ message: 'Layanan tidak ditemukan.' });
  const patch = {
    customer_name: b.customer_name,
    customer_phone: b.customer_phone || '',
    service_id: service.id,
    service_name: service.name,
    weight_kg: Number(b.weight_kg),
    total_price: Number(service.price_per_kg) * Number(b.weight_kg),
    notes: b.notes ?? undefined,
    updated_at: new Date().toISOString()
  };
  if (patch.notes === undefined) delete patch.notes;
  const { data, error } = await adminDb.from('orders').update(patch).eq('id', req.params.id).select().maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Pesanan tidak ditemukan.' });
  res.json(data);
}));
app.delete('/api/admin/orders/:id', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const { data, error } = await adminDb.from('orders').delete().eq('id', req.params.id).select('id').maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Pesanan tidak ditemukan.' });
  res.json({ deleted: 1 });
}));
app.get('/api/admin/customers', requireAuth, requireAdmin, asyncRoute(async (_req, res) => {
  const { data, error } = await adminDb.from('orders').select('customer_name,customer_phone,created_at').order('created_at', { ascending: false }).limit(1000);
  if (error) return fail(res, error);
  const map = new Map();
  for (const row of data || []) if (!map.has(row.customer_name + row.customer_phone)) map.set(row.customer_name + row.customer_phone, row);
  res.json([...map.values()]);
}));
app.delete('/api/admin/customers', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const name = String(req.query.name || '').trim();
  const phone = String(req.query.phone ?? '').trim();
  if (!name) return res.status(400).json({ message: 'Nama pelanggan wajib diisi.' });
  const { data, error } = await adminDb.from('orders').delete().eq('customer_name', name).eq('customer_phone', phone).select('id');
  if (error) return fail(res, error);
  res.json({ deleted: (data || []).length });
}));

const loadShopSettings = async () => {
  const { data, error } = await adminDb.from('shop_settings').select('*').eq('id', 1).single();
  if (error) throw error;
  return data;
};
const signAttendancePhotos = async rows => Promise.all((rows || []).map(async row => {
  const paths = ['foto_masuk_url', 'foto_pulang_url', 'bukti_pengajuan_url'];
  for (const key of paths) {
    if (!row[key]) continue;
    const { data } = await adminDb.storage.from('attendance-private').createSignedUrl(row[key], 300);
    row[key] = data?.signedUrl || null;
  }
  return row;
}));

// Owner-only finance. Revenue is read from paid orders; expenses live in their own table.
app.get('/api/owner/finance', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const mode = req.query.mode === 'month' ? 'month' : 'day';
  const value = String(req.query.value || jakartaDate());
  const valid = mode === 'month' ? /^\d{4}-\d{2}$/.test(value) : /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (!valid) return res.status(400).json({ message: 'Periode laporan tidak valid.' });
  const startDate = mode === 'month' ? `${value}-01` : value;
  const endDate = mode === 'month' ? nextJakartaDate(`${value}-01`) : nextJakartaDate(value);
  const start = jakartaDayStart(startDate), end = jakartaDayStart(endDate);
  const expenseQuery = adminDb.from('pengeluaran').select('*').gte('tanggal', startDate).lt('tanggal', endDate).order('tanggal', { ascending: false });
  const incomeQuery = adminDb.from('orders').select('id,order_code,customer_name,service_name,total_price,created_at').eq('status_pembayaran', 'Lunas').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false });
  const [{ data: expenses, error: expenseError }, { data: income, error: incomeError }] = await Promise.all([expenseQuery, incomeQuery]);
  if (expenseError) return fail(res, expenseError);
  if (incomeError) return fail(res, incomeError);
  const totalIncome = (income || []).reduce((sum, row) => sum + Number(row.total_price || 0), 0);
  const totalExpense = (expenses || []).reduce((sum, row) => sum + Number(row.jumlah || 0), 0);
  res.json({ mode, value, income: income || [], expenses: expenses || [], total_income: totalIncome, total_expense: totalExpense, net: totalIncome - totalExpense, categories: expenseCategories });
}));
app.post('/api/owner/expenses', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const date = String(body.tanggal || jakartaDate());
  const amount = Number(body.jumlah);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !expenseCategories.includes(body.kategori) || !Number.isFinite(amount) || amount <= 0) return res.status(400).json({ message: 'Tanggal, kategori, dan jumlah pengeluaran wajib valid.' });
  const { data, error } = await adminDb.from('pengeluaran').insert({ tanggal: date, kategori: body.kategori, keterangan: String(body.keterangan || '').trim(), jumlah: amount, dibuat_oleh: req.user.id }).select().single();
  if (error) return fail(res, error);
  res.status(201).json(data);
}));
app.patch('/api/owner/expenses/:id', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const patch = {};
  if (body.tanggal !== undefined) patch.tanggal = String(body.tanggal);
  if (body.kategori !== undefined) patch.kategori = body.kategori;
  if (body.keterangan !== undefined) patch.keterangan = String(body.keterangan || '').trim();
  if (body.jumlah !== undefined) patch.jumlah = Number(body.jumlah);
  if (patch.tanggal !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(patch.tanggal) || patch.kategori !== undefined && !expenseCategories.includes(patch.kategori) || patch.jumlah !== undefined && (!Number.isFinite(patch.jumlah) || patch.jumlah <= 0)) return res.status(400).json({ message: 'Data pengeluaran tidak valid.' });
  if (!Object.keys(patch).length) return res.status(400).json({ message: 'Tidak ada perubahan yang dikirim.' });
  const { data, error } = await adminDb.from('pengeluaran').update(patch).eq('id', req.params.id).select().single();
  if (error) return fail(res, error);
  res.json(data);
}));
app.delete('/api/owner/expenses/:id', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const { error } = await adminDb.from('pengeluaran').delete().eq('id', req.params.id);
  if (error) return fail(res, error);
  res.json({ deleted: true });
}));

app.get('/api/owner/employees', requireAuth, requireOwner, asyncRoute(async (_req, res) => {
  const { data, error } = await adminDb.from('karyawan').select('id,nama,jabatan,no_hp,aktif,created_at').order('nama');
  if (error) return fail(res, error);
  res.json(data || []);
}));
app.get('/api/owner/employees/:id/attendance-count', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const { count, error } = await adminDb.from('absensi').select('id', { count: 'exact', head: true }).eq('karyawan_id', req.params.id);
  if (error) return fail(res, error);
  res.json({ count: count || 0 });
}));
app.post('/api/owner/employees', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const pin = String(body.pin || '');
  if (!String(body.nama || '').trim() || !/^\d{4,8}$/.test(pin)) return res.status(400).json({ message: 'Nama wajib diisi dan PIN harus 4â€“8 digit.' });
  const { data, error } = await adminDb.from('karyawan').insert({ nama: String(body.nama).trim(), jabatan: String(body.jabatan || '').trim(), no_hp: String(body.no_hp || '').trim(), aktif: body.aktif !== false, pin_hash: await hashPin(pin) }).select('id,nama,jabatan,no_hp,aktif,created_at').single();
  if (error) return fail(res, error);
  res.status(201).json(data);
}));
app.patch('/api/owner/employees/:id', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const body = req.body || {}, patch = {};
  if (body.nama !== undefined) patch.nama = String(body.nama).trim();
  if (body.jabatan !== undefined) patch.jabatan = String(body.jabatan).trim();
  if (body.no_hp !== undefined) patch.no_hp = String(body.no_hp).trim();
  if (body.aktif !== undefined) patch.aktif = Boolean(body.aktif);
  if (body.pin !== undefined && body.pin !== '') {
    if (!/^\d{4,8}$/.test(String(body.pin))) return res.status(400).json({ message: 'PIN harus 4â€“8 digit.' });
    patch.pin_hash = await hashPin(body.pin);
  }
  if (!Object.keys(patch).length) return res.status(400).json({ message: 'Tidak ada perubahan yang dikirim.' });
  const { data, error } = await adminDb.from('karyawan').update(patch).eq('id', req.params.id).select('id,nama,jabatan,no_hp,aktif,created_at').single();
  if (error) return fail(res, error);
  res.json(data);
}));
app.delete('/api/owner/employees/:id', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const { data: employee, error: employeeReadError } = await adminDb.from('karyawan').select('id').eq('id', req.params.id).maybeSingle();
  if (employeeReadError) return fail(res, employeeReadError);
  if (!employee) return res.status(404).json({ message: 'Karyawan tidak ditemukan.' });
  const { data: attendanceRows, error: attendanceReadError } = await adminDb.from('absensi').select('foto_masuk_url,foto_pulang_url,bukti_pengajuan_url').eq('karyawan_id', req.params.id);
  if (attendanceReadError) return fail(res, attendanceReadError);
  const paths = [...new Set((attendanceRows || []).flatMap(row => [row.foto_masuk_url, row.foto_pulang_url, row.bukti_pengajuan_url]).filter(Boolean))];
  if (paths.length) {
    const { error: storageError } = await adminDb.storage.from('attendance-private').remove(paths);
    if (storageError) return fail(res, storageError);
  }
  const { data, error } = await adminDb.from('karyawan').delete().eq('id', req.params.id).select('id').maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Karyawan tidak ditemukan.' });
  res.json({ deleted: true, attendanceDeleted: (attendanceRows || []).length });
}));

app.get('/api/owner/settings', requireAuth, requireOwner, asyncRoute(async (_req, res) => res.json(await loadShopSettings())));
app.patch('/api/owner/settings', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const allowed = ['jam_masuk','jam_pulang','radius_meter','latitude','longitude','jendela_masuk_mulai','jendela_masuk_selesai','jendela_pulang_mulai','jendela_pulang_selesai'];
  const patch = Object.fromEntries(Object.entries(req.body || {}).filter(([key]) => allowed.includes(key)));
  for (const key of ['jam_masuk','jam_pulang','jendela_masuk_mulai','jendela_masuk_selesai','jendela_pulang_mulai','jendela_pulang_selesai']) if (patch[key] !== undefined && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(String(patch[key]))) return res.status(400).json({ message: `Format jam ${key} tidak valid.` });
  if (patch.radius_meter !== undefined && (!Number.isInteger(Number(patch.radius_meter)) || Number(patch.radius_meter) < 1)) return res.status(400).json({ message: 'Radius harus berupa bilangan bulat positif.' });
  for (const key of ['latitude','longitude']) if (patch[key] !== undefined && !Number.isFinite(Number(patch[key]))) return res.status(400).json({ message: `Koordinat ${key} tidak valid.` });
  patch.updated_at = new Date().toISOString();
  const { data, error } = await adminDb.from('shop_settings').update(patch).eq('id', 1).select().single();
  if (error) return fail(res, error);
  res.json(data);
}));

app.post('/api/attendance/login', asyncRoute(async (req, res) => {
  if (!process.env.ATTENDANCE_TOKEN_SECRET) return res.status(503).json({ message: 'Login absensi belum dikonfigurasi oleh pengelola.' });
  const name = String(req.body?.nama || '').trim().toLocaleLowerCase('id-ID');
  const pin = String(req.body?.pin || '');
  if (!name || !/^\d{4,8}$/.test(pin)) return res.status(400).json({ message: 'Masukkan nama dan PIN 4â€“8 digit.' });
  const { data, error } = await adminDb.from('karyawan').select('id,nama,jabatan,aktif,pin_hash').ilike('nama', name).eq('aktif', true);
  if (error) return fail(res, error);
  let employee = null;
  for (const candidate of data || []) if (await verifyPin(pin, candidate.pin_hash)) { employee = candidate; break; }
  if (!employee) return res.status(401).json({ message: 'Nama atau PIN salah.' });
  res.json({ token: createEmployeeToken(employee), employee: { id: employee.id, nama: employee.nama, jabatan: employee.jabatan } });
}));
app.get('/api/attendance/today', requireEmployee, asyncRoute(async (req, res) => {
  try {
    const { data, error } = await adminDb.from('absensi').select('*').eq('karyawan_id', req.employee.id).eq('tanggal', jakartaDate()).maybeSingle();
    if (error) {
      logAttendanceError('GET /api/attendance/today', error);
      return fail(res, error);
    }
    return res.status(200).json(data || null);
  } catch (error) {
    logAttendanceError('GET /api/attendance/today', error);
    return fail(res, error);
  }
}));
const checkAttendanceEvent = async (req, slot) => {
  const date = jakartaDate(), now = new Date(), photoField = slot === 'masuk' ? 'foto_masuk_url' : 'foto_pulang_url';
  const photo = await uploadAttendanceImage(req.employee.id, date, slot, req.body?.foto);
  const settings = await loadShopSettings();
  const latitude = Number(req.body?.latitude), longitude = Number(req.body?.longitude);
  const hasLocation = Number.isFinite(latitude) && Number.isFinite(longitude);
  const distance = hasLocation ? haversineMeters(latitude, longitude, Number(settings.latitude), Number(settings.longitude)) : Infinity;
  const start = settings[`jendela_${slot}_mulai`].slice(0, 5), end = settings[`jendela_${slot}_selesai`].slice(0, 5), current = jakartaClock(now);
  const inWindow = current >= start && current <= end;
  const failed = Boolean(photo.error) || !hasLocation || distance > Number(settings.radius_meter) || !inWindow;
  return { date, now: now.toISOString(), photoField, photo, latitude: hasLocation ? latitude : null, longitude: hasLocation ? longitude : null, status: failed ? 'Perlu ditinjau' : slot === 'masuk' && current > String(settings.jam_masuk).slice(0, 5) ? 'Terlambat' : 'Hadir', message: photo.error || (!hasLocation ? 'Lokasi GPS tidak tersedia.' : distance > Number(settings.radius_meter) ? 'Lokasi berada di luar radius toko.' : !inWindow ? 'Waktu absen di luar jendela yang diizinkan.' : '') };
};
app.post('/api/attendance/clock-in', requireEmployee, asyncRoute(async (req, res) => {
  try {
    const result = await checkAttendanceEvent(req, 'masuk');
    const { data, error } = await adminDb.from('absensi').insert({ karyawan_id: req.employee.id, tanggal: result.date, jam_masuk: result.now, [result.photoField]: result.photo.path, latitude: result.latitude, longitude: result.longitude, status: result.status, keterangan: result.message }).select().single();
    if (error?.code === '23505') return res.status(409).json({ message: 'Absen masuk hari ini sudah tercatat.' });
    if (error) {
      logAttendanceError('POST /api/attendance/clock-in', error);
      return fail(res, error);
    }
    return res.status(201).json({ ...data, verification_message: result.message });
  } catch (error) {
    logAttendanceError('POST /api/attendance/clock-in', error);
    return fail(res, error);
  }
}));
app.post('/api/attendance/clock-out', requireEmployee, asyncRoute(async (req, res) => {
  const date = jakartaDate();
  const { data: current, error: readError } = await adminDb.from('absensi').select('id,jam_pulang,status').eq('karyawan_id', req.employee.id).eq('tanggal', date).maybeSingle();
  if (readError) return fail(res, readError);
  if (!current?.id) return res.status(409).json({ message: 'Absen masuk belum tercatat hari ini.' });
  if (current.jam_pulang) return res.status(409).json({ message: 'Absen pulang hari ini sudah tercatat.' });
  const result = await checkAttendanceEvent(req, 'pulang');
  const { data, error } = await adminDb.from('absensi').update({ jam_pulang: result.now, foto_pulang_url: result.photo.path, latitude: result.latitude, longitude: result.longitude, status: result.status === 'Perlu ditinjau' ? result.status : current.status, keterangan: result.message || undefined }).eq('id', current.id).is('jam_pulang', null).select().single();
  if (error?.code === 'PGRST116') return res.status(409).json({ message: 'Absen pulang hari ini sudah tercatat.' });
  if (error) return fail(res, error);
  res.json({ ...data, verification_message: result.message });
}));
app.post('/api/attendance/request', requireEmployee, asyncRoute(async (req, res) => {
  const type = req.body?.jenis_pengajuan;
  if (!['Sakit','Izin'].includes(type)) return res.status(400).json({ message: 'Pilih pengajuan Sakit atau Izin.' });
  const date = jakartaDate();
  const proof = await uploadAttendanceImage(req.employee.id, date, 'pengajuan', req.body?.bukti);
  if (proof.error) return res.status(400).json({ message: proof.error });
  const { data, error } = await adminDb.from('absensi').insert({ karyawan_id: req.employee.id, tanggal: date, status: 'Menunggu verifikasi', jenis_pengajuan: type, bukti_pengajuan_url: proof.path, keterangan: String(req.body?.keterangan || '').trim() }).select().single();
  if (error?.code === '23505') return res.status(409).json({ message: 'Absensi hari ini sudah ada atau masih menunggu keputusan owner.' });
  if (error) return fail(res, error);
  res.status(201).json(data);
}));

app.get('/api/owner/attendance', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const date = String(req.query.date || jakartaDate()), month = String(req.query.month || date.slice(0, 7));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ message: 'Tanggal absensi tidak valid.' });
  // `tanggal` is a PostgreSQL DATE (local calendar day), not a timestamp.
  // Compute the actual last calendar day of the selected month. The
  // nextJakartaDate helper advances by one day, so it is not suitable here.
  const start = `${month}-01`;
  const [selectedYear, selectedMonth] = month.split('-').map(Number);
  const end = new Date(Date.UTC(selectedYear, selectedMonth, 0)).toISOString().slice(0, 10);
  console.info('[owner attendance] Monthly query range:', {
    table: 'absensi', dateField: 'tanggal', month, startInclusive: start, endInclusive: end
  });
  const [{ data: daily, error: dailyError }, { data: monthly, error: monthError }, { data: employees, error: employeeError }] = await Promise.all([
    adminDb.from('absensi').select('*,karyawan(nama,jabatan,no_hp)').eq('tanggal', date).order('created_at'),
    adminDb.from('absensi').select('karyawan_id,status,tanggal').gte('tanggal', start).lte('tanggal', end),
    adminDb.from('karyawan').select('id,nama,jabatan,aktif').eq('aktif', true).order('nama')
  ]);
  if (dailyError) {
    console.error('[owner attendance] Daily query failed:', { table: 'absensi', date, error: dailyError });
    return fail(res, dailyError);
  }
  if (monthError) {
    console.error('[owner attendance] Monthly query failed:', { table: 'absensi', month, dateField: 'tanggal', startInclusive: start, endInclusive: end, error: monthError });
    return fail(res, monthError);
  }
  if (employeeError) {
    console.error('[owner attendance] Employee query failed:', { table: 'karyawan', activeOnly: true, error: employeeError });
    return fail(res, employeeError);
  }
  if (!monthly?.length && daily?.length) {
    console.error('[owner attendance] Monthly query returned no rows while daily query found attendance:', {
      table: 'absensi', month, dateField: 'tanggal', startInclusive: start, endInclusive: end,
      dailyRows: daily.map(row => ({ id: row.id, karyawan_id: row.karyawan_id, tanggal: row.tanggal, status: row.status }))
    });
  }
  const rowsByEmployee = new Map();
  for (const row of monthly || []) {
    const employeeId = String(row.karyawan_id);
    const counts = rowsByEmployee.get(employeeId) || { Hadir: 0, Terlambat: 0, Izin: 0, Sakit: 0, Alpa: 0 };
    const status = String(row.status || '').trim().toLocaleLowerCase('id-ID');
    if (status === 'hadir') counts.Hadir++;
    else if (status === 'terlambat') counts.Terlambat++;
    else if (status === 'izin') counts.Izin++;
    else if (status === 'sakit') counts.Sakit++;
    else if (status === 'alpa') counts.Alpa++;
    rowsByEmployee.set(employeeId, counts);
  }
  const summary = (employees || []).map(employee => {
    return { ...employee, ...(rowsByEmployee.get(String(employee.id)) || { Hadir: 0, Terlambat: 0, Izin: 0, Sakit: 0, Alpa: 0 }) };
  });
  res.json({ daily: await signAttendancePhotos(daily), monthly: summary });
}));
app.patch('/api/owner/attendance/:id/review', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  try {
    const { data: row, error: readError } = await adminDb.from('absensi').select('*').eq('id', req.params.id).single();
    if (readError) {
      logAttendanceError('PATCH /api/owner/attendance/:id/review (read)', readError);
      return fail(res, readError);
    }
    const decision = req.body?.decision;
    if (!['approve','reject'].includes(decision)) return res.status(400).json({ message: 'Keputusan harus approve atau reject.' });
    let status = 'Ditolak';
    if (decision === 'approve') {
      if (row.status === 'Menunggu verifikasi') status = row.jenis_pengajuan;
      else {
        const settings = await loadShopSettings();
        status = row.jam_masuk && jakartaClock(new Date(row.jam_masuk)) > String(settings.jam_masuk).slice(0, 5) ? 'Terlambat' : 'Hadir';
      }
    }
    if (!attendanceStatuses.includes(status)) return res.status(400).json({ message: 'Pengajuan ini tidak dapat disetujui tanpa status yang valid.' });
    const { data, error } = await adminDb.from('absensi').update({ status, diverifikasi_oleh: req.user.id }).eq('id', row.id).select().single();
    if (error) {
      logAttendanceError('PATCH /api/owner/attendance/:id/review (update)', error);
      return fail(res, error);
    }
    res.json((await signAttendancePhotos([data]))[0]);
  } catch (error) {
    logAttendanceError('PATCH /api/owner/attendance/:id/review', error);
    return fail(res, error);
  }
}));
app.post('/api/owner/attendance/manual', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const body = req.body || {};
  if (!body.karyawan_id || !/^\d{4}-\d{2}-\d{2}$/.test(String(body.tanggal)) || !attendanceStatuses.includes(body.status)) return res.status(400).json({ message: 'Karyawan, tanggal, dan status wajib valid.' });
  const { data, error } = await adminDb.from('absensi').upsert({ karyawan_id: body.karyawan_id, tanggal: body.tanggal, status: body.status, jam_masuk: toJakartaTimestamp(body.tanggal, body.jam_masuk), jam_pulang: toJakartaTimestamp(body.tanggal, body.jam_pulang), keterangan: String(body.keterangan || '').trim(), diverifikasi_oleh: req.user.id }, { onConflict: 'karyawan_id,tanggal' }).select().single();
  if (error) return fail(res, error);
  res.status(201).json(data);
}));
app.patch('/api/owner/attendance/:id', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const body = req.body || {}, patch = {};
  for (const key of ['status','jam_masuk','jam_pulang','keterangan']) if (body[key] !== undefined) patch[key] = body[key];
  if (patch.status !== undefined && !attendanceStatuses.includes(patch.status)) return res.status(400).json({ message: 'Status absensi tidak valid.' });
  patch.diverifikasi_oleh = req.user.id;
  const { data, error } = await adminDb.from('absensi').update(patch).eq('id', req.params.id).select().single();
  if (error) return fail(res, error);
  res.json(data);
}));
app.delete('/api/owner/attendance/:id', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const { data: row, error: readError } = await adminDb.from('absensi').select('id,foto_masuk_url,foto_pulang_url,bukti_pengajuan_url').eq('id', req.params.id).maybeSingle();
  if (readError) return fail(res, readError);
  if (!row) return res.status(404).json({ message: 'Catatan absensi tidak ditemukan.' });
  const paths = [...new Set([row.foto_masuk_url, row.foto_pulang_url, row.bukti_pengajuan_url].filter(Boolean))];
  if (paths.length) {
    const { error: storageError } = await adminDb.storage.from('attendance-private').remove(paths);
    if (storageError) return fail(res, storageError);
  }
  const { data, error } = await adminDb.from('absensi').delete().eq('id', row.id).select('id').maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Catatan absensi tidak ditemukan.' });
  res.json({ deleted: true });
}));
app.post('/api/maintenance/attendance', asyncRoute(async (req, res) => {
  if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ message: 'Unauthorized' });
  const settings = await loadShopSettings();
  if (jakartaClock() < String(settings.jam_pulang).slice(0, 5)) return res.status(409).json({ message: 'Hari kerja belum berakhir.' });
  const date = jakartaDate();
  const { data: employees, error: employeesError } = await adminDb.from('karyawan').select('id').eq('aktif', true);
  if (employeesError) return fail(res, employeesError);
  const { error } = await adminDb.from('absensi').upsert((employees || []).map(employee => ({ karyawan_id: employee.id, tanggal: date, status: 'Alpa', keterangan: 'Otomatis: tidak ada absen atau pengajuan sampai akhir hari.' })), { onConflict: 'karyawan_id,tanggal', ignoreDuplicates: true });
  if (error) return fail(res, error);
  res.json({ status: 'ok', date, checked: (employees || []).length });
}));

app.get('/api/admin/reports', requireAuth, requireOwner, asyncRoute(async (_req, res) => {
  const { data, error } = await adminDb.from('orders').select('total_price,status,status_pembayaran,created_at');
  if (error) return fail(res, error);
  const orders = data || [];
  res.json({
    total_orders: orders.length,
    processing_orders: orders.filter(o => ['Diproses','Dicuci','Setrika'].includes(o.status)).length,
    completed_orders: orders.filter(o => ['Selesai','Diambil'].includes(o.status)).length,
    revenue: orders.filter(o => o.status_pembayaran === 'Lunas').reduce((sum,o) => sum + Number(o.total_price || 0), 0),
    rows: orders.map(o => ({ total_price: Number(o.total_price || 0), status: o.status, status_pembayaran: o.status_pembayaran, created_at: o.created_at }))
  });
}));

app.use((err, _req, res, _next) => {
  console.error(err);
  if (isSupabaseConnectionError(err)) {
    return res.status(503).json({ message: 'Backend tidak dapat terhubung ke Supabase. Periksa SUPABASE_URL di backend/.env dan koneksi jaringan server.' });
  }
  res.status(500).json({ message: 'Terjadi kesalahan pada server.' });
});
const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Sky Laundry API running at http://localhost:${port}`));
