import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { adminDb, authClient } from './supabase.js';
import { requireAuth, requireAdmin } from './middleware.js';

const app = express();
app.use(helmet());
const allowedOrigins = (process.env.FRONTEND_ORIGIN || 'http://localhost:4200,http://127.0.0.1:4200')
  .split(',').map(origin => origin.trim()).filter(Boolean);
app.use(cors({ origin: (origin, callback) => callback(null, !origin || allowedOrigins.includes(origin)) }));
app.use(express.json({ limit: '1mb' }));
app.use(morgan('dev'));

const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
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
    return res.status(503).json({ message: 'Skema tabel layanan di Supabase belum lengkap. Jalankan supabase/migrations/20261102_add_service_icon.sql pada SQL Editor Supabase, lalu coba lagi.' });
  }
  if (error?.code === '42P01' || error?.code === 'PGRST205') {
    return res.status(503).json({ message: 'Tabel yang dibutuhkan belum tersedia di Supabase. Jalankan supabase/schema.sql pada SQL Editor Supabase.' });
  }
  if (error?.code === '42501') {
    return res.status(503).json({ message: 'Supabase menolak akses database. Pastikan backend menggunakan SUPABASE_SERVICE_ROLE_KEY yang benar.' });
  }
  if (error?.code === '28P01' || error?.code === 'PGRST301') {
    return res.status(503).json({ message: 'Kredensial Supabase backend tidak valid. Periksa SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY pada environment deployment.' });
  }
  return res.status(500).json({ message: 'Permintaan database gagal. Periksa konfigurasi dan log backend.' });
};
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
  if (profile?.role !== 'admin') {
    await authClient.auth.signOut();
    return res.status(403).json({ message: profile ? 'Akun ini belum memiliki role admin. Atur role menjadi admin atau jalankan npm run create-admin.' : 'Profil akun belum tersedia. Jalankan npm run create-admin untuk menyiapkan akun admin.' });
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
  const payload = { order_code, customer_name: b.customer_name, customer_phone: b.customer_phone || '', service_id: service.id, service_name: service.name, weight_kg: Number(b.weight_kg), total_price: Number(service.price_per_kg) * Number(b.weight_kg), notes: b.notes || '' };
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
app.get('/api/admin/reports', requireAuth, requireAdmin, asyncRoute(async (_req, res) => {
  const { data, error } = await adminDb.from('orders').select('total_price,status,created_at');
  if (error) return fail(res, error);
  const orders = data || [];
  res.json({
    total_orders: orders.length,
    processing_orders: orders.filter(o => ['Diproses','Dicuci','Setrika'].includes(o.status)).length,
    completed_orders: orders.filter(o => ['Selesai','Diambil'].includes(o.status)).length,
    revenue: orders.filter(o => !['Dibatalkan'].includes(o.status)).reduce((sum,o) => sum + Number(o.total_price || 0), 0),
    rows: orders.map(o => ({ total_price: Number(o.total_price || 0), status: o.status, created_at: o.created_at }))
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
