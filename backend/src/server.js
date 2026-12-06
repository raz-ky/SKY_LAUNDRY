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
const paymentMethods = ['Cash', 'Transfer', 'EDC', 'QRIS'];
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
const uploadExpenseProof = async (userId, date, dataUrl) => {
  if (!dataUrl) return { path: null, error: null };
  const image = parseImageData(dataUrl);
  if (!image) return { path: null, error: 'Foto bukti tidak valid atau melebihi 2,5 MB.' };
  const path = `expenses/${userId}/${date}/${Date.now()}.${image.contentType.split('/')[1]}`;
  const { error } = await adminDb.storage.from('attendance-private').upload(path, image.buffer, { contentType: image.contentType, upsert: false });
  return error ? { path: null, error: 'Foto bukti gagal diunggah.' } : { path, error: null };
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
  if (error?.code === '42703' || error?.code === 'PGRST204' || error?.code === 'PGRST202') {
    return res.status(503).json({ message: 'Skema database Supabase belum sinkron. Jalankan migrasi sampai 20261123_financial_controls.sql di SQL Editor Supabase.' });
  }
  if (error?.code === '42P01' || error?.code === 'PGRST205') {
    return res.status(503).json({ message: 'Tabel yang dibutuhkan belum tersedia. Jalankan supabase/schema.sql (jika belum pernah dipasang), lalu semua migrasi secara berurutan sampai 20261123_financial_controls.sql.' });
  }
  if (error?.code === '42501') {
    return res.status(503).json({ message: 'Supabase menolak akses database. Pastikan backend menggunakan SUPABASE_SERVICE_ROLE_KEY yang benar.' });
  }
  if (error?.code === '28P01' || error?.code === 'PGRST301') {
    return res.status(503).json({ message: 'Kredensial Supabase backend tidak valid. Periksa SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY pada environment deployment.' });
  }
  return res.status(500).json({ message: 'Permintaan database gagal. Periksa konfigurasi dan log backend.' });
};
const writeAudit = async (req, action, table, recordId, oldValue, newValue, note = '') => {
  const { error } = await adminDb.from('audit_logs').insert({
    user_id: req.user.id,
    nama_user: String(req.profile?.full_name || req.user.email || ''),
    peran: String(req.profile?.role || ''),
    aksi: action,
    tabel: table,
    record_id: String(recordId || ''),
    nilai_lama: oldValue ?? null,
    nilai_baru: newValue ?? null,
    keterangan: String(note || [newValue?.keterangan, newValue?.nama, newValue?.customer_name, newValue?.order_code, newValue?.kategori].filter(Boolean).join(' · ') || action)
  });
  return error;
};
const auditOrFail = async (req, res, ...args) => {
  const error = await writeAudit(req, ...args);
  return error ? fail(res, error) : null;
};
const getOrder = async id => {
  const { data, error } = await adminDb.from('orders').select('*').eq('id', id).maybeSingle();
  return { data, error };
};
const normalizePhone = value => {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.startsWith('0') ? `62${digits.slice(1)}` : digits.startsWith('8') ? `62${digits}` : digits;
};
const normalizeOrderItems = items => {
  if (!Array.isArray(items) || !items.length) return null;
  const normalized = items.map(item => ({
    nama_item: String(item?.nama_item || '').trim(),
    jumlah: Number(item?.jumlah),
    catatan: String(item?.catatan || '').trim()
  }));
  return normalized.every(item => item.nama_item && Number.isInteger(item.jumlah) && item.jumlah > 0) ? normalized : null;
};
const readDeleteTarget = async (type, id) => {
  const table = ({ order: 'orders', customer: 'customers', service: 'services', expense: 'pengeluaran', attendance: 'absensi' })[type];
  if (!table) return { data: null, error: { message: 'Jenis data tidak didukung.' } };
  const select = type === 'attendance' ? '*,karyawan(nama)' : '*';
  return adminDb.from(table).select(select).eq('id', id).maybeSingle();
};
const performDeletion = async (req, type, id, reason) => {
  const { data: oldValue, error: readError } = await readDeleteTarget(type, id);
  if (readError) return { error: readError };
  if (!oldValue) return { missing: true };
  const table = ({ order: 'orders', customer: 'customers', service: 'services', expense: 'pengeluaran', attendance: 'absensi' })[type];
  if (type === 'order' && oldValue.status_pembayaran === 'Lunas' && !reason) return { message: 'Alasan penghapusan order Lunas wajib diisi.' };
  if (type === 'customer') {
    const { data: orders, error } = await adminDb.from('orders').select('*').eq('customer_id', id);
    if (error) return { error };
    if ((orders || []).some(row => row.status_pembayaran === 'Lunas')) return { message: 'Pelanggan memiliki order Lunas. Selesaikan penghapusan order satu per satu lebih dahulu.' };
    const { error: orderDeleteError } = await adminDb.from('orders').delete().eq('customer_id', id);
    if (orderDeleteError) return { error: orderDeleteError };
    for (const order of orders || []) {
      const auditError = await writeAudit(req, 'Hapus order via pelanggan', 'orders', order.id, order, null, 'Penghapusan data pelanggan');
      if (auditError) return { error: auditError };
    }
  }
  if (type === 'attendance') {
    const paths = [...new Set([oldValue.foto_masuk_url, oldValue.foto_pulang_url, oldValue.bukti_pengajuan_url].filter(Boolean))];
    if (paths.length) {
      const { error } = await adminDb.storage.from('attendance-private').remove(paths);
      if (error) return { error };
    }
  }
  if (type === 'expense' && oldValue.bukti_url) {
    const { error } = await adminDb.storage.from('attendance-private').remove([oldValue.bukti_url]);
    if (error) return { error };
  }
  const { error: deleteError } = await adminDb.from(table).delete().eq('id', id);
  if (deleteError) return { error: deleteError };
  const action = ({ order: 'Hapus order', customer: 'Hapus pelanggan', service: 'Hapus layanan/harga', expense: 'Hapus pengeluaran', attendance: 'Hapus absensi' })[type];
  const description = type === 'attendance' ? `${oldValue.karyawan?.nama || 'Karyawan'} · ${oldValue.tanggal}` : reason;
  const auditError = await writeAudit(req, action, table, id, oldValue, null, description);
  return auditError ? { error: auditError } : { deleted: true, oldValue };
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
  res.json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token, user: { id: data.user.id, email: data.user.email, ...profile } });
}));
app.post('/api/auth/refresh', asyncRoute(async (req, res) => {
  const refreshToken = String(req.body?.refresh_token || '');
  if (!refreshToken) return res.status(400).json({ message: 'Refresh token tidak tersedia.' });
  const { data, error } = await authClient.auth.refreshSession({ refresh_token: refreshToken });
  if (error || !data.session?.access_token || !data.user?.id) return res.status(401).json({ message: 'Sesi login berakhir. Silakan login kembali.' });
  const { data: profile, error: profileError } = await adminDb.from('profiles').select('role,full_name').eq('id', data.user.id).maybeSingle();
  if (profileError) return fail(res, profileError);
  if (!['owner', 'admin'].includes(profile?.role)) return res.status(403).json({ message: 'Akun ini tidak memiliki akses dashboard.' });
  res.json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token, user: { id: data.user.id, email: data.user.email, ...profile } });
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
app.post('/api/admin/services', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const { name, description = '', icon = 'fa-shirt', price_per_kg, price_per_unit = 0, pricing_type='kg', estimated_hours = 24, is_active = true } = req.body || {};
  const normalizedName = String(name || '').trim();
  const normalizedDescription = String(description || '').trim();
  const price = Number(price_per_kg);
  const hours = Number(estimated_hours);
  const unitPrice=Number(price_per_unit);
  if (!normalizedName || !Number.isFinite(price) || price < 0 || !Number.isFinite(unitPrice) || unitPrice < 0 || !['kg','unit'].includes(pricing_type)) return res.status(400).json({ message: 'Nama layanan, mode tarif, dan harga valid wajib diisi.' });
  if (!Number.isInteger(hours) || hours < 1) return res.status(400).json({ message: 'Estimasi waktu harus berupa bilangan bulat minimal 1 jam.' });
  if (!serviceIcons.has(icon)) return res.status(400).json({ message: 'Ikon layanan tidak valid.' });
  const { data, error } = await adminDb.from('services').insert({ name: normalizedName, description: normalizedDescription, icon, pricing_type, price_per_kg: price, price_per_unit:unitPrice, estimated_hours: hours, is_active: typeof is_active === 'boolean' ? is_active : true }).select().single();
  if (error?.code === '23505') return res.status(409).json({ message: 'Nama layanan sudah digunakan. Gunakan nama yang berbeda.' });
  if (error) return fail(res, error);
  const auditError = await writeAudit(req, 'Buat layanan', 'services', data.id, null, data);
  if (auditError) return fail(res, auditError);
  res.status(201).json(data);
}));
app.patch('/api/admin/services/:id', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const allowed = ['name','description','icon','price_per_kg','price_per_unit','pricing_type','estimated_hours','is_active'];
  const patch = Object.fromEntries(Object.entries(req.body || {}).filter(([key]) => allowed.includes(key)));
  if (!Object.keys(patch).length) return res.status(400).json({ message: 'Tidak ada perubahan yang dikirim.' });
  if (patch.icon !== undefined && !serviceIcons.has(patch.icon)) return res.status(400).json({ message: 'Ikon layanan tidak valid.' });
  if (patch.pricing_type !== undefined && !['kg','unit'].includes(patch.pricing_type)) return res.status(400).json({message:'Mode harga layanan tidak valid.'});
  for(const key of ['price_per_kg','price_per_unit']) if(patch[key]!==undefined && (!Number.isFinite(Number(patch[key])) || Number(patch[key])<0)) return res.status(400).json({message:'Harga layanan harus nol atau lebih.'});
  const { data: oldValue, error: readError } = await adminDb.from('services').select('*').eq('id', req.params.id).maybeSingle();
  if (readError) return fail(res, readError);
  if (!oldValue) return res.status(404).json({ message: 'Layanan tidak ditemukan.' });
  const { data, error } = await adminDb.from('services').update(patch).eq('id', req.params.id).select().single();
  if (error) return fail(res, error);
  const auditError = await writeAudit(req, 'Ubah layanan/harga', 'services', data.id, oldValue, data);
  if (auditError) return fail(res, auditError);
  res.json(data);
}));
app.delete('/api/admin/services/:id', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const { data, error } = await adminDb.from('services').delete().eq('id', req.params.id).select().maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Layanan tidak ditemukan.' });
  const auditError = await writeAudit(req, 'Hapus layanan/harga', 'services', data.id, data, null);
  if (auditError) return fail(res, auditError);
  res.json(data);
}));

app.get('/api/orders/track/:code', asyncRoute(async (req, res) => {
  const code = String(req.params.code || '').trim();
  const { data, error } = await adminDb.from('orders').select('id,order_code,customer_name,service_name,pricing_type,weight_kg,total_price,diskon,status,status_pembayaran,created_at,updated_at,tracking_token,order_items(nama_item,jumlah,catatan,harga_satuan)')
    .eq('order_code', code).maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Pesanan tidak ditemukan. Periksa kembali kode pesanan.' });
  res.json(data);
}));
app.get('/api/orders/track/token/:token', asyncRoute(async (req,res) => {
  const token=String(req.params.token || '');
  if(!/^[a-f0-9]{64}$/.test(token)) return res.status(404).json({message:'Tautan lacak tidak valid.'});
  const {data,error}=await adminDb.from('orders').select('order_code,customer_name,service_name,pricing_type,weight_kg,total_price,diskon,metode_pembayaran,status,status_pembayaran,created_at,updated_at,order_items(id,nama_item,jumlah,catatan,harga_satuan)').eq('tracking_token',token).maybeSingle();
  if(error) return fail(res,error);
  if(!data) return res.status(404).json({message:'Pesanan tidak ditemukan.'});
  res.json(data);
}));
app.get('/api/admin/orders', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  let query = adminDb.from('orders').select('*,order_items(*)').order('created_at', { ascending: false }).limit(500);
  if (req.query.status && req.query.status !== 'Semua') query = query.eq('status', req.query.status);
  if (req.query.q) query = query.or(`order_code.ilike.%${String(req.query.q).replace(/[(),]/g,'')}%,customer_name.ilike.%${String(req.query.q).replace(/[(),]/g,'')}%`);
  const { data, error } = await query;
  if (error) return fail(res, error);
  res.json(data || []);
}));
app.post('/api/admin/orders', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const b = req.body || {};
  const weight = Number(b.weight_kg), discount = Number(b.diskon || 0), items=normalizeOrderItems(b.items), paymentMethod=String(b.payment_method || '');
  if (!String(b.customer_name || '').trim() || !String(b.service_name || '').trim() || !items || !Number.isFinite(discount) || discount < 0) return res.status(400).json({ message: 'Nama pelanggan, layanan, rincian item, dan diskon wajib valid.' });
  if (!paymentMethods.includes(paymentMethod)) return res.status(400).json({message:'Pilih metode pembayaran Tunai, QRIS, Transfer, atau EDC.'});
  if (b.pricing_type==='kg' && (!Number.isFinite(weight) || weight <= 0)) return res.status(400).json({ message:'Berat kiloan wajib lebih dari nol.' });
  const { data, error } = await adminDb.rpc('create_laundry_order', {
    p_customer_name: String(b.customer_name).trim(), p_customer_phone: String(b.customer_phone || '').trim(), p_customer_id: b.customer_id || null,
    p_service_name: String(b.service_name).trim(), p_weight_kg: b.pricing_type==='unit' ? null : weight, p_notes: String(b.notes || '').trim(),
    p_discount: discount, p_owner_override: req.profile.role === 'owner', p_items:items, p_payment_method:paymentMethod
  });
  if (error?.code === 'P0001') return res.status(400).json({ message: error.message });
  if (error) return fail(res, error);
  const auditError = await writeAudit(req, 'Buat order', 'orders', data.id, null, data, `Metode pilihan: ${paymentMethod}${discount ? ` · Diskon Rp ${discount}` : ''}`);
  if (auditError) return fail(res, auditError);
  const {data:orderItems,error:itemError}=await adminDb.from('order_items').select('*').eq('order_id',data.id);
  if(itemError) return fail(res,itemError);
  res.status(201).json({...data,order_items:orderItems || []});
}));
app.patch('/api/admin/orders/:id/status', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const valid = ['Diproses','Dicuci','Setrika','Selesai','Diambil','Dibatalkan'];
  if (!valid.includes(req.body?.status)) return res.status(400).json({ message: 'Status tidak valid.' });
  const { data: oldValue, error: readError } = await getOrder(req.params.id);
  if (readError) return fail(res, readError);
  if (!oldValue) return res.status(404).json({ message: 'Pesanan tidak ditemukan.' });
  const reason = String(req.body?.alasan || '').trim();
  if (oldValue.status_pembayaran === 'Lunas' && req.body.status === 'Dibatalkan') {
    if (req.profile.role !== 'owner') return res.status(403).json({ message: 'Hanya owner yang dapat membatalkan order Lunas.' });
    if (!reason) return res.status(400).json({ message: 'Alasan pembatalan order Lunas wajib diisi.' });
  }
  const statusPatch = { status: req.body.status, updated_at: new Date().toISOString() };
  if (reason && req.body.status === 'Dibatalkan') statusPatch.alasan_pembatalan = reason;
  const { data, error } = await adminDb.from('orders').update(statusPatch).eq('id', req.params.id).select().single();
  if (error) return fail(res, error);
  const auditError = await writeAudit(req, 'Ubah status order', 'orders', data.id, oldValue, { ...data, alasan_pembatalan: reason || data.alasan_pembatalan }, reason);
  if (auditError) return fail(res, auditError);
  res.json(data);
}));
app.patch('/api/admin/orders/:id/payment-status', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const status = req.body?.status_pembayaran;
  if (!['Belum Lunas', 'Lunas'].includes(status)) {
    return res.status(400).json({ message: 'Status pembayaran harus Belum Lunas atau Lunas.' });
  }
  const { data: oldValue, error: readError } = await getOrder(req.params.id);
  if (readError) return fail(res, readError);
  if (!oldValue) return res.status(404).json({ message: 'Pesanan tidak ditemukan.' });
  const reason = String(req.body?.alasan || '').trim();
  const method = req.body?.metode_pembayaran;
  if (status === 'Lunas' && !paymentMethods.includes(method)) return res.status(400).json({ message: 'Pilih metode pembayaran Cash, Transfer, EDC, atau QRIS.' });
  if (oldValue.status_pembayaran === 'Lunas' && req.profile.role !== 'owner' && (status !== 'Lunas' || method !== oldValue.metode_pembayaran)) return res.status(403).json({ message: 'Pembayaran order Lunas hanya dapat diubah oleh owner.' });
  if (oldValue.status_pembayaran === 'Lunas' && status === 'Belum Lunas') {
    if (req.profile.role !== 'owner') return res.status(403).json({ message: 'Hanya owner yang dapat membatalkan status Lunas.' });
    if (!reason) return res.status(400).json({ message: 'Alasan pembatalan pembayaran wajib diisi.' });
  }
  const { data, error } = await adminDb.from('orders')
    .update({ status_pembayaran: status, metode_pembayaran: status === 'Lunas' ? method : null, dibayar_pada: status === 'Lunas' ? new Date().toISOString() : null, alasan_pembatalan: status === 'Belum Lunas' && reason ? reason : oldValue.alasan_pembatalan, updated_at: new Date().toISOString() })
    .eq('id', req.params.id)
    .select()
    .maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Pesanan tidak ditemukan.' });
  const auditError = await writeAudit(req, status === 'Lunas' ? 'Tandai Lunas' : 'Batalkan Lunas', 'orders', data.id, oldValue, data, reason);
  if (auditError) return fail(res, auditError);
  res.json(data);
}));
app.patch('/api/admin/orders/:id', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const b = req.body || {};
  const items=normalizeOrderItems(b.items);
  if (!b.customer_name || !b.service_name || !items) return res.status(400).json({ message: 'Nama pelanggan, layanan, dan rincian pakaian wajib valid.' });
  const { data: oldValue, error: readError } = await getOrder(req.params.id);
  if (readError) return fail(res, readError);
  if (!oldValue) return res.status(404).json({ message: 'Pesanan tidak ditemukan.' });
  if (oldValue.status_pembayaran === 'Lunas' && req.profile.role !== 'owner') return res.status(403).json({ message: 'Order Lunas hanya dapat diubah oleh owner.' });
  const { data: service, error: serviceError } = await adminDb.from('services').select('*').eq('name', b.service_name).eq('is_active', true).maybeSingle();
  if (serviceError) return fail(res, serviceError);
  if (!service) return res.status(400).json({ message: 'Layanan tidak ditemukan atau tidak aktif.' });
  const discount = b.diskon === undefined ? Number(oldValue.diskon || 0) : Number(b.diskon);
  if (!Number.isFinite(discount) || discount < 0) return res.status(400).json({ message: 'Diskon tidak valid.' });
  const { data: settings, error: settingsError } = await adminDb.from('shop_settings').select('batas_diskon').eq('id', 1).single();
  if (settingsError) return fail(res, settingsError);
  if (req.profile.role !== 'owner' && discount > Number(settings.batas_diskon || 0)) return res.status(403).json({ message: 'Diskon melebihi batas admin; minta owner menerapkannya.' });
  const weight=service.pricing_type==='unit' ? null : Number(b.weight_kg);
  if(service.pricing_type==='kg' && (!Number.isFinite(weight) || weight<=0)) return res.status(400).json({message:'Berat kiloan wajib lebih dari nol.'});
  const subtotal = service.pricing_type==='unit'
    ? Number(service.price_per_unit || 0) * items.reduce((sum,item)=>sum+item.jumlah,0)
    : Number(service.price_per_kg) * Number(weight);
  if (discount > subtotal) return res.status(400).json({ message: 'Diskon tidak boleh melebihi subtotal.' });
  let customerId=b.customer_id || null;
  let customerName=String(b.customer_name).trim(), customerPhone=String(b.customer_phone || '').trim();
  if(customerId) {
    const {data:customer,error:customerError}=await adminDb.from('customers').select('id,nama,no_hp').eq('id',customerId).maybeSingle();
    if(customerError) return fail(res,customerError);
    if(!customer) return res.status(400).json({message:'Pelanggan tidak ditemukan.'});
    customerName=customer.nama; customerPhone=customer.no_hp;
  } else {
    const normalized=normalizePhone(customerPhone);
    const {data:customer,error:customerError}=await adminDb.from('customers').upsert({nama:customerName,no_hp:customerPhone,no_hp_normalized:normalized||null,updated_at:new Date().toISOString()},{onConflict:'no_hp_normalized'}).select('id,nama,no_hp').maybeSingle();
    if(customerError) return fail(res,customerError);
    customerId=customer?.id || null;
  }
  const patch = {
    customer_id:customerId,
    customer_name: customerName,
    customer_phone: customerPhone,
    service_id: service.id,
    service_name: service.name,
    pricing_type:service.pricing_type || 'kg',
    weight_kg: weight,
    total_price: subtotal - discount,
    diskon: discount,
    notes: b.notes ?? undefined,
    updated_at: new Date().toISOString()
  };
  if (patch.notes === undefined) delete patch.notes;
  const { data, error } = await adminDb.from('orders').update(patch).eq('id', req.params.id).select().maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Pesanan tidak ditemukan.' });
  const {error:itemDeleteError}=await adminDb.from('order_items').delete().eq('order_id',data.id);
  if(itemDeleteError) return fail(res,itemDeleteError);
  const itemRows=items.map(item=>({...item,order_id:data.id,harga_satuan:service.pricing_type==='unit'?Number(service.price_per_unit || 0):null}));
  const {data:updatedItems,error:itemInsertError}=await adminDb.from('order_items').insert(itemRows).select();
  if(itemInsertError) return fail(res,itemInsertError);
  const auditError = await writeAudit(req, 'Ubah order/diskon', 'orders', data.id, oldValue, data, discount !== Number(oldValue.diskon || 0) ? `Diskon: Rp ${discount}` : '');
  if (auditError) return fail(res, auditError);
  res.json({...data,order_items:updatedItems || []});
}));
app.delete('/api/admin/orders/:id', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const { data: oldValue, error: readError } = await getOrder(req.params.id);
  if (readError) return fail(res, readError);
  if (!oldValue) return res.status(404).json({ message: 'Pesanan tidak ditemukan.' });
  if (oldValue.status_pembayaran === 'Lunas' && req.profile.role !== 'owner') return res.status(403).json({ message: 'Order Lunas hanya dapat dihapus oleh owner.' });
  const reason = String(req.body?.alasan || '').trim();
  if (oldValue.status_pembayaran === 'Lunas' && !reason) return res.status(400).json({ message: 'Alasan penghapusan order Lunas wajib diisi.' });
  const { data, error } = await adminDb.from('orders').delete().eq('id', req.params.id).select('id').maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Pesanan tidak ditemukan.' });
  const auditError = await writeAudit(req, 'Hapus order', 'orders', oldValue.id, oldValue, null, reason);
  if (auditError) return fail(res, auditError);
  res.json({ deleted: 1 });
}));
app.get('/api/admin/customers', requireAuth, requireAdmin, asyncRoute(async (_req, res) => {
  const [{ data: saved, error: customerError }, { data: orders, error: orderError }] = await Promise.all([
    adminDb.from('customers').select('*').order('nama'),
    adminDb.from('orders').select('customer_id,customer_name,customer_phone,created_at').order('created_at', { ascending: false }).limit(5000)
  ]);
  if (customerError) return fail(res, customerError);
  if (orderError) return fail(res, orderError);
  const rows = new Map();
  const keys = customer => [customer.id ? `id:${customer.id}` : '', normalizePhone(customer.no_hp || customer.customer_phone) ? `phone:${normalizePhone(customer.no_hp || customer.customer_phone)}` : '', `name:${String(customer.nama || customer.customer_name || '').trim().toLowerCase()}`].filter(Boolean);
  for (const customer of saved || []) {
    const row = { ...customer, last_transaction_at: null };
    for (const key of keys(row)) rows.set(key, row);
  }
  for (const order of orders || []) {
    const orderKeys = keys({ id: order.customer_id, customer_name: order.customer_name, customer_phone: order.customer_phone });
    let row = orderKeys.map(key => rows.get(key)).find(Boolean);
    if (!row) {
      row = { id: order.customer_id || null, nama: order.customer_name, no_hp: order.customer_phone || '', created_at: null, last_transaction_at: order.created_at };
    } else if (!row.last_transaction_at || new Date(order.created_at) > new Date(row.last_transaction_at)) row.last_transaction_at = order.created_at;
    for (const key of [...keys(row), ...orderKeys]) rows.set(key, row);
  }
  const unique = [...new Set(rows.values())].sort((a,b) => String(a.nama).localeCompare(String(b.nama),'id'));
  res.json(unique);
}));
app.post('/api/admin/customers', requireAuth, requireAdmin, asyncRoute(async (req,res) => {
  const nama=String(req.body?.nama || '').trim(), no_hp=String(req.body?.no_hp || '').trim(), normalized=normalizePhone(no_hp);
  if (!nama) return res.status(400).json({message:'Nama pelanggan wajib diisi.'});
  const payload={nama,no_hp,no_hp_normalized:normalized || null,updated_at:new Date().toISOString()};
  const {data,error}=await adminDb.from('customers').insert(payload).select().single();
  if (error?.code==='23505') return res.status(409).json({message:'Nomor WhatsApp sudah terhubung ke pelanggan lain.'});
  if(error) return fail(res,error);
  const auditError=await writeAudit(req,'Buat pelanggan','customers',data.id,null,data);
  if(auditError) return fail(res,auditError);
  res.status(201).json(data);
}));
app.patch('/api/admin/customers/:id', requireAuth, requireAdmin, asyncRoute(async (req,res) => {
  const nama=String(req.body?.nama || '').trim(), no_hp=String(req.body?.no_hp || '').trim(), normalized=normalizePhone(no_hp);
  if(!nama) return res.status(400).json({message:'Nama pelanggan wajib diisi.'});
  const {data:oldValue,error:readError}=await adminDb.from('customers').select('*').eq('id',req.params.id).maybeSingle();
  if(readError) return fail(res,readError);
  if(!oldValue) return res.status(404).json({message:'Pelanggan tidak ditemukan.'});
  const {data,error}=await adminDb.from('customers').update({nama,no_hp,no_hp_normalized:normalized||null,updated_at:new Date().toISOString()}).eq('id',req.params.id).select().single();
  if(error?.code==='23505') return res.status(409).json({message:'Nomor WhatsApp sudah terhubung ke pelanggan lain.'});
  if(error) return fail(res,error);
  const auditError=await writeAudit(req,'Ubah pelanggan','customers',data.id,oldValue,data);
  if(auditError) return fail(res,auditError);
  await adminDb.from('orders').update({customer_name:data.nama,customer_phone:data.no_hp}).eq('customer_id',data.id);
  res.json(data);
}));
app.delete('/api/admin/customers/:id', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const id=String(req.params.id || '');
  const deletion=await performDeletion(req,'customer',id,String(req.body?.alasan || '').trim());
  if(deletion.error) return fail(res,deletion.error);
  if(deletion.message) return res.status(403).json({message:deletion.message});
  if(deletion.missing) return res.status(404).json({message:'Pelanggan tidak ditemukan.'});
  res.json({deleted:true});
}));
app.delete('/api/admin/customers', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const name = String(req.query.name || '').trim();
  const phone = String(req.query.phone ?? '').trim();
  if (!name) return res.status(400).json({ message: 'Nama pelanggan wajib diisi.' });
  const { data: rows, error: readError } = await adminDb.from('orders').select('*').eq('customer_name', name).eq('customer_phone', phone);
  if (readError) return fail(res,readError);
  if ((rows || []).some(row => row.status_pembayaran === 'Lunas')) return res.status(403).json({ message:'Data pelanggan memiliki order Lunas. Hapus order tersebut satu per satu melalui aksi owner dengan alasan terlebih dahulu.' });
  const { data, error } = await adminDb.from('orders').delete().eq('customer_name', name).eq('customer_phone', phone).select('id');
  if (error) return fail(res, error);
  for (const row of rows || []) {
    const auditError = await writeAudit(req,'Hapus order via pelanggan','orders',row.id,row,null,'Penghapusan data pelanggan');
    if (auditError) return fail(res,auditError);
  }
  res.json({ deleted: (data || []).length });
}));

app.post('/api/admin/delete-requests', requireAuth, requireAdmin, asyncRoute(async (req,res) => {
  if (req.profile.role !== 'admin') return res.status(403).json({message:'Permintaan penghapusan hanya tersedia untuk admin.'});
  const type=String(req.body?.entity_type || ''), id=String(req.body?.target_id || ''), reason=String(req.body?.alasan || '').trim();
  if(!['order','customer','service','expense','attendance'].includes(type) || !id || !reason) return res.status(400).json({message:'Jenis data, ID, dan alasan permintaan wajib diisi.'});
  const {data:target,error:readError}=await readDeleteTarget(type,id);
  if(readError) return fail(res,readError);
  if(!target) return res.status(404).json({message:'Data yang diminta untuk dihapus tidak ditemukan.'});
  const label=type==='order' ? `${target.order_code} · ${target.customer_name}` : type==='customer' ? `${target.nama} · ${target.no_hp || 'tanpa nomor'}` : type==='service' ? target.name : type==='expense' ? `${target.kategori} · ${target.keterangan} · Rp ${target.jumlah}` : `${target.karyawan?.nama || 'Karyawan'} · ${target.tanggal}`;
  const {data,error}=await adminDb.from('delete_requests').insert({entity_type:type,target_id:id,target_label:label,alasan:reason,snapshot:target,diminta_oleh:req.user.id,diminta_nama:String(req.profile?.full_name || req.user.email || '')}).select().single();
  if(error?.code==='23505') return res.status(409).json({message:'Permintaan hapus untuk data ini masih menunggu keputusan owner.'});
  if(error) return fail(res,error);
  const auditError=await writeAudit(req,'Permintaan hapus','delete_requests',data.id,null,data,`${type}: ${label} · ${reason}`);
  if(auditError) return fail(res,auditError);
  res.status(201).json(data);
}));
app.get('/api/owner/delete-requests', requireAuth, requireOwner, asyncRoute(async (_req,res) => {
  const {data,error}=await adminDb.from('delete_requests').select('*').eq('status','Menunggu persetujuan').order('dibuat_pada',{ascending:false});
  if(error) return fail(res,error);
  res.json(data || []);
}));
app.patch('/api/owner/delete-requests/:id', requireAuth, requireOwner, asyncRoute(async (req,res) => {
  const decision=req.body?.decision, reason=String(req.body?.alasan || req.body?.alasan_penolakan || '').trim();
  if(!['approve','reject'].includes(decision)) return res.status(400).json({message:'Pilih setujui atau tolak.'});
  if(decision==='reject' && !reason) return res.status(400).json({message:'Alasan penolakan wajib diisi.'});
  const {data:request,error:readError}=await adminDb.from('delete_requests').select('*').eq('id',req.params.id).eq('status','Menunggu persetujuan').maybeSingle();
  if(readError) return fail(res,readError);
  if(!request) return res.status(404).json({message:'Permintaan tidak ditemukan atau sudah diputuskan.'});
  if(decision==='approve') {
    if(request.entity_type==='order' && request.snapshot?.status_pembayaran==='Lunas' && !reason) return res.status(400).json({message:'Alasan owner wajib diisi untuk menghapus order Lunas.'});
    const result=await performDeletion(req,request.entity_type,request.target_id,reason || request.alasan);
    if(result.error) return fail(res,result.error);
    if(result.missing) return res.status(404).json({message:'Data target sudah tidak tersedia.'});
    if(result.message) return res.status(409).json({message:result.message});
  }
  const status=decision==='approve'?'Disetujui':'Ditolak';
  const {data,error}=await adminDb.from('delete_requests').update({status,diputuskan_oleh:req.user.id,alasan_penolakan:decision==='reject'?reason:'',diputuskan_pada:new Date().toISOString()}).eq('id',request.id).eq('status','Menunggu persetujuan').select().maybeSingle();
  if(error) return fail(res,error);
  if(!data) return res.status(409).json({message:'Permintaan sudah diputuskan oleh pengguna lain.'});
  const auditError=await writeAudit(req,decision==='approve'?'Setujui permintaan hapus':'Tolak permintaan hapus','delete_requests',data.id,request,data,reason || request.alasan);
  if(auditError) return fail(res,auditError);
  res.json(data);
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
  const [year, month] = mode === 'month' ? value.split('-').map(Number) : [0, 0];
  const endDate = mode === 'month' ? new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10) : nextJakartaDate(value);
  const start = jakartaDayStart(startDate), end = jakartaDayStart(endDate);
  const expenseQuery = adminDb.from('pengeluaran').select('*').gte('tanggal', startDate).lt('tanggal', endDate).order('tanggal', { ascending: false });
  const incomeQuery = adminDb.from('orders').select('id,order_code,customer_name,service_name,total_price,diskon,metode_pembayaran,created_at,dibayar_pada').eq('status_pembayaran', 'Lunas').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false });
  const discountQuery = adminDb.from('orders').select('id,order_code,customer_name,diskon,created_at').gt('diskon',0).gte('created_at',start).lt('created_at',end).order('created_at',{ascending:false});
  const [{ data: expenses, error: expenseError }, { data: income, error: incomeError }, { data: discounts, error: discountError }] = await Promise.all([expenseQuery, incomeQuery, discountQuery]);
  if (expenseError) return fail(res, expenseError);
  if (incomeError) return fail(res, incomeError);
  if (discountError) return fail(res, discountError);
  const totalIncome = (income || []).reduce((sum, row) => sum + Number(row.total_price || 0), 0);
  const incomeByMethod = { Cash: 0, QRIS: 0, Transfer: 0, EDC: 0 };
  for (const row of income || []) {
    const method = String(row.metode_pembayaran || '').toLowerCase();
    const key = method === 'tunai' || method === 'cash' ? 'Cash' : method === 'qris' ? 'QRIS' : method === 'transfer' ? 'Transfer' : method === 'edc' ? 'EDC' : null;
    if (key) incomeByMethod[key] += Number(row.total_price || 0);
  }
  const totalExpense = (expenses || []).filter(row => row.status_persetujuan === 'Disetujui').reduce((sum, row) => sum + Number(row.jumlah || 0), 0);
  const expenseRows = await Promise.all((expenses || []).map(async row => {
    if (!row.bukti_url) return row;
    const { data } = await adminDb.storage.from('attendance-private').createSignedUrl(row.bukti_url, 300);
    return { ...row, bukti_signed_url: data?.signedUrl || null };
  }));
  res.json({ mode, value, income: income || [], income_by_method: incomeByMethod, discounts: discounts || [], expenses: expenseRows, total_income: totalIncome, total_expense: totalExpense, net: totalIncome - totalExpense, categories: expenseCategories });
}));
app.post('/api/owner/expenses', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const date = String(body.tanggal || jakartaDate());
  const amount = Number(body.jumlah);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !expenseCategories.includes(body.kategori) || !Number.isFinite(amount) || amount <= 0) return res.status(400).json({ message: 'Tanggal, kategori, dan jumlah pengeluaran wajib valid.' });
  if (!body.bukti) return res.status(400).json({ message:'Foto bukti pengeluaran wajib dilampirkan.' });
  const proof = await uploadExpenseProof(req.user.id, date, body.bukti);
  if (proof.error) return res.status(400).json({ message: proof.error });
  const approval = req.profile.role === 'owner' ? 'Disetujui' : 'Menunggu persetujuan';
  const { data, error } = await adminDb.from('pengeluaran').insert({ tanggal: date, kategori: body.kategori, keterangan: String(body.keterangan || '').trim(), jumlah: amount, dibuat_oleh: req.user.id, status_persetujuan: approval, bukti_url: proof.path || '' }).select().single();
  if (error) return fail(res, error);
  const auditError = await writeAudit(req, 'Buat pengeluaran', 'pengeluaran', data.id, null, data);
  if (auditError) return fail(res, auditError);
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
  const { data: oldValue, error: readError } = await adminDb.from('pengeluaran').select('*').eq('id', req.params.id).maybeSingle();
  if (readError) return fail(res, readError);
  if (!oldValue) return res.status(404).json({ message: 'Pengeluaran tidak ditemukan.' });
  const { data, error } = await adminDb.from('pengeluaran').update(patch).eq('id', req.params.id).select().single();
  if (error) return fail(res, error);
  const auditError = await writeAudit(req, 'Ubah pengeluaran', 'pengeluaran', data.id, oldValue, data);
  if (auditError) return fail(res, auditError);
  res.json(data);
}));
app.delete('/api/owner/expenses/:id', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const { data: oldValue, error: readError } = await adminDb.from('pengeluaran').select('*').eq('id', req.params.id).maybeSingle();
  if (readError) return fail(res, readError);
  if (!oldValue) return res.status(404).json({ message: 'Pengeluaran tidak ditemukan.' });
  const { error } = await adminDb.from('pengeluaran').delete().eq('id', req.params.id);
  if (error) return fail(res, error);
  const auditError = await writeAudit(req, 'Hapus pengeluaran', 'pengeluaran', oldValue.id, oldValue, null);
  if (auditError) return fail(res, auditError);
  res.json({ deleted: true });
}));
app.patch('/api/owner/expenses/:id/review', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const decision = req.body?.decision;
  if (!['approve','reject'].includes(decision)) return res.status(400).json({ message: 'Keputusan harus approve atau reject.' });
  const { data: oldValue, error: readError } = await adminDb.from('pengeluaran').select('*').eq('id', req.params.id).maybeSingle();
  if (readError) return fail(res, readError);
  if (!oldValue) return res.status(404).json({ message: 'Pengeluaran tidak ditemukan.' });
  const nextStatus = decision === 'approve' ? 'Disetujui' : 'Ditolak';
  const { data, error } = await adminDb.from('pengeluaran').update({ status_persetujuan: nextStatus, alasan_penolakan: decision === 'reject' ? String(req.body?.alasan || '').trim() : '' }).eq('id', req.params.id).select().single();
  if (error) return fail(res, error);
  const auditError = await writeAudit(req, decision === 'approve' ? 'Setujui pengeluaran' : 'Tolak pengeluaran', 'pengeluaran', data.id, oldValue, data, data.alasan_penolakan);
  if (auditError) return fail(res, auditError);
  res.json(data);
}));

app.post('/api/cash-deposits', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const date = String(req.body?.tanggal || jakartaDate()), amount = Number(req.body?.jumlah);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(amount) || amount <= 0) return res.status(400).json({ message: 'Tanggal dan jumlah setoran wajib valid.' });
  const { data, error } = await adminDb.from('setoran').insert({ tanggal: date, jumlah: amount, disetor_oleh: req.user.id, nama_penyetor: String(req.profile?.full_name || req.user.email || '') }).select().single();
  if (error) return fail(res, error);
  const auditError = await writeAudit(req, 'Buat setoran tunai', 'setoran', data.id, null, data);
  if (auditError) return fail(res, auditError);
  res.status(201).json(data);
}));
app.get('/api/owner/cash-reconciliation', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const date = String(req.query.date || jakartaDate());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ message: 'Tanggal rekonsiliasi tidak valid.' });
  const start = jakartaDayStart(date), end = jakartaDayStart(nextJakartaDate(date));
  const [{ data: orders, error: orderError }, { data: deposits, error: depositError }] = await Promise.all([
    adminDb.from('orders').select('id,order_code,total_price,dibayar_pada').eq('status_pembayaran','Lunas').eq('metode_pembayaran','Cash').gte('dibayar_pada',start).lt('dibayar_pada',end),
    adminDb.from('setoran').select('*').eq('tanggal',date).order('created_at',{ascending:false})
  ]);
  if (orderError) return fail(res, orderError);
  if (depositError) return fail(res, depositError);
  const expected = (orders || []).reduce((sum,row) => sum + Number(row.total_price || 0),0);
  const totalDeposited = (deposits || []).reduce((sum,row) => sum + Number(row.jumlah || 0),0);
  const confirmed = (deposits || []).filter(row => row.status === 'Dikonfirmasi').reduce((sum,row) => sum + Number(row.jumlah || 0),0);
  res.json({ date, expected, deposited: totalDeposited, confirmed, pending: totalDeposited-confirmed, difference: expected-confirmed, deposits: deposits || [], orders: orders || [] });
}));
app.patch('/api/owner/cash-deposits/:id/confirm', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const { data: oldValue, error: readError } = await adminDb.from('setoran').select('*').eq('id',req.params.id).maybeSingle();
  if (readError) return fail(res, readError);
  if (!oldValue) return res.status(404).json({ message: 'Setoran tidak ditemukan.' });
  const { data, error } = await adminDb.from('setoran').update({ status:'Dikonfirmasi', dikonfirmasi_oleh:req.user.id, dikonfirmasi_pada:new Date().toISOString() }).eq('id',req.params.id).select().single();
  if (error) return fail(res,error);
  const auditError = await writeAudit(req,'Konfirmasi setoran','setoran',data.id,oldValue,data);
  if (auditError) return fail(res,auditError);
  res.json(data);
}));
app.patch('/api/owner/cash-deposits/:id', requireAuth, requireOwner, asyncRoute(async (req,res) => {
  const patch = {};
  if (req.body?.tanggal !== undefined) patch.tanggal = String(req.body.tanggal);
  if (req.body?.jumlah !== undefined) patch.jumlah = Number(req.body.jumlah);
  if (patch.tanggal !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(patch.tanggal) || patch.jumlah !== undefined && (!Number.isFinite(patch.jumlah) || patch.jumlah <= 0)) return res.status(400).json({ message:'Data setoran tidak valid.' });
  if (!Object.keys(patch).length) return res.status(400).json({ message:'Tidak ada perubahan setoran.' });
  const { data: oldValue, error: readError } = await adminDb.from('setoran').select('*').eq('id',req.params.id).maybeSingle();
  if (readError) return fail(res,readError);
  if (!oldValue) return res.status(404).json({ message:'Setoran tidak ditemukan.' });
  const { data, error } = await adminDb.from('setoran').update(patch).eq('id',req.params.id).select().single();
  if (error) return fail(res,error);
  const auditError = await writeAudit(req,'Ubah setoran','setoran',data.id,oldValue,data);
  if (auditError) return fail(res,auditError);
  res.json(data);
}));
app.delete('/api/owner/cash-deposits/:id', requireAuth, requireOwner, asyncRoute(async (req,res) => {
  const { data: oldValue, error: readError } = await adminDb.from('setoran').select('*').eq('id',req.params.id).maybeSingle();
  if (readError) return fail(res,readError);
  if (!oldValue) return res.status(404).json({ message:'Setoran tidak ditemukan.' });
  const { error } = await adminDb.from('setoran').delete().eq('id',req.params.id);
  if (error) return fail(res,error);
  const auditError = await writeAudit(req,'Hapus setoran','setoran',oldValue.id,oldValue,null);
  if (auditError) return fail(res,auditError);
  res.json({ deleted:true });
}));

app.get('/api/owner/audit-logs', requireAuth, requireOwner, asyncRoute(async (req,res) => {
  for (const key of ['start','end']) if (req.query[key] && !/^\d{4}-\d{2}-\d{2}$/.test(String(req.query[key]))) return res.status(400).json({ message:'Filter tanggal audit tidak valid.' });
  let query = adminDb.from('audit_logs').select('*').order('waktu',{ascending:false}).limit(500);
  if (req.query.start) query = query.gte('waktu',jakartaDayStart(String(req.query.start)));
  if (req.query.end) query = query.lt('waktu',jakartaDayStart(nextJakartaDate(String(req.query.end))));
  if (req.query.user_id) query = query.eq('user_id',String(req.query.user_id));
  if (req.query.aksi) query = query.eq('aksi',String(req.query.aksi));
  const { data,error } = await query;
  if (error) return fail(res,error);
  res.json(data || []);
}));
app.get('/api/owner/order-sequence-gaps', requireAuth, requireOwner, asyncRoute(async (req,res) => {
  const startDate = String(req.query.start || `${jakartaDate().slice(0,7)}-01`);
  const endDate = String(req.query.end || jakartaDate());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) return res.status(400).json({ message:'Rentang tanggal tidak valid.' });
  const { data,error } = await adminDb.from('order_code_ledger').select('sequence_number,order_code,created_at').is('order_id',null).gte('created_at',jakartaDayStart(startDate)).lt('created_at',jakartaDayStart(nextJakartaDate(endDate))).order('sequence_number');
  if (error) return fail(res,error);
  res.json({ start:startDate,end:endDate,missing:(data || []).map(row => row.order_code) });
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

app.get('/api/owner/employees/:id/attendance-detail', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? String(req.query.month) : new Date().toISOString().slice(0, 7);
  const [year, monthNumber] = month.split('-').map(Number);
  const start = `${month}-01`;
  const end = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  const { data: employee, error: employeeError } = await adminDb.from('karyawan').select('id,nama').eq('id', req.params.id).maybeSingle();
  if (employeeError) throw employeeError;
  if (!employee) return res.status(404).json({ message: 'Karyawan tidak ditemukan.' });
  const { data, error } = await adminDb.from('absensi').select('*').eq('karyawan_id', req.params.id).gte('tanggal', start).lte('tanggal', end).order('tanggal');
  if (error) throw error;
  const byDate = new Map((data || []).map(row => [row.tanggal, row]));
  const days = Array.from({ length: Number(end.slice(-2)) }, (_, i) => {
    const date = `${month}-${String(i + 1).padStart(2, '0')}`;
    const row = byDate.get(date);
    return { tanggal: date, status: row?.status || 'Tanpa keterangan', jam_masuk: row?.jam_masuk || null, jam_pulang: row?.jam_pulang || null, status_verifikasi: row?.status_verifikasi || (row?.status === 'Ditolak' ? 'Ditolak' : row ? 'Terverifikasi' : '—'), ...(row || {}) };
  });
  res.json({ employee, month, days });
}));
app.post('/api/owner/employees', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const pin = String(body.pin || '');
  if (!String(body.nama || '').trim() || !/^\d{4,8}$/.test(pin)) return res.status(400).json({ message: 'Nama wajib diisi dan PIN harus 4â€“8 digit.' });
  const { data, error } = await adminDb.from('karyawan').insert({ nama: String(body.nama).trim(), jabatan: String(body.jabatan || '').trim(), no_hp: String(body.no_hp || '').trim(), aktif: body.aktif !== false, pin_hash: await hashPin(pin) }).select('id,nama,jabatan,no_hp,aktif,created_at').single();
  if (error) return fail(res, error);
  const auditError = await writeAudit(req,'Buat karyawan','karyawan',data.id,null,data);
  if (auditError) return fail(res,auditError);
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
  const { data: oldValue,error: readError } = await adminDb.from('karyawan').select('id,nama,jabatan,no_hp,aktif,created_at').eq('id',req.params.id).maybeSingle();
  if (readError) return fail(res,readError);
  if (!oldValue) return res.status(404).json({ message:'Karyawan tidak ditemukan.' });
  const { data, error } = await adminDb.from('karyawan').update(patch).eq('id', req.params.id).select('id,nama,jabatan,no_hp,aktif,created_at').single();
  if (error) return fail(res, error);
  const auditError = await writeAudit(req,'Ubah karyawan','karyawan',data.id,oldValue,data);
  if (auditError) return fail(res,auditError);
  res.json(data);
}));
app.delete('/api/owner/employees/:id', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const { data: employee, error: employeeReadError } = await adminDb.from('karyawan').select('id,nama,jabatan,no_hp,aktif,created_at').eq('id', req.params.id).maybeSingle();
  if (employeeReadError) return fail(res, employeeReadError);
  if (!employee) return res.status(404).json({ message: 'Karyawan tidak ditemukan.' });
  const { data: attendanceRows, error: attendanceReadError } = await adminDb.from('absensi').select('*').eq('karyawan_id', req.params.id);
  if (attendanceReadError) return fail(res, attendanceReadError);
  const paths = [...new Set((attendanceRows || []).flatMap(row => [row.foto_masuk_url, row.foto_pulang_url, row.bukti_pengajuan_url]).filter(Boolean))];
  if (paths.length) {
    const { error: storageError } = await adminDb.storage.from('attendance-private').remove(paths);
    if (storageError) return fail(res, storageError);
  }
  const { data, error } = await adminDb.from('karyawan').delete().eq('id', req.params.id).select('id').maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ message: 'Karyawan tidak ditemukan.' });
  const auditError = await writeAudit(req,'Hapus karyawan','karyawan',employee.id,{...employee,absensi:attendanceRows || []},null);
  if (auditError) return fail(res,auditError);
  res.json({ deleted: true, attendanceDeleted: (attendanceRows || []).length });
}));

app.get('/api/owner/settings', requireAuth, requireOwner, asyncRoute(async (_req, res) => res.json(await loadShopSettings())));
app.patch('/api/owner/settings', requireAuth, requireOwner, asyncRoute(async (req, res) => {
  const allowed = ['jam_masuk','jam_pulang','radius_meter','latitude','longitude','jendela_masuk_mulai','jendela_masuk_selesai','jendela_pulang_mulai','jendela_pulang_selesai','batas_diskon'];
  const patch = Object.fromEntries(Object.entries(req.body || {}).filter(([key]) => allowed.includes(key)));
  for (const key of ['jam_masuk','jam_pulang','jendela_masuk_mulai','jendela_masuk_selesai','jendela_pulang_mulai','jendela_pulang_selesai']) if (patch[key] !== undefined && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(String(patch[key]))) return res.status(400).json({ message: `Format jam ${key} tidak valid.` });
  if (patch.radius_meter !== undefined && (!Number.isInteger(Number(patch.radius_meter)) || Number(patch.radius_meter) < 1)) return res.status(400).json({ message: 'Radius harus berupa bilangan bulat positif.' });
  if (patch.batas_diskon !== undefined && (!Number.isFinite(Number(patch.batas_diskon)) || Number(patch.batas_diskon) < 0)) return res.status(400).json({ message:'Batas diskon harus berupa angka nol atau lebih.' });
  for (const key of ['latitude','longitude']) if (patch[key] !== undefined && !Number.isFinite(Number(patch[key]))) return res.status(400).json({ message: `Koordinat ${key} tidak valid.` });
  patch.updated_at = new Date().toISOString();
  const { data: oldValue,error: readError } = await adminDb.from('shop_settings').select('*').eq('id',1).single();
  if (readError) return fail(res,readError);
  const { data, error } = await adminDb.from('shop_settings').update(patch).eq('id', 1).select().single();
  if (error) return fail(res, error);
  const auditError = await writeAudit(req,'Ubah pengaturan toko','shop_settings',1,oldValue,data);
  if (auditError) return fail(res,auditError);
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
app.get('/api/attendance/history', requireEmployee, asyncRoute(async (req,res) => {
  const month=String(req.query.month || jakartaDate().slice(0,7));
  if(!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({message:'Bulan riwayat tidak valid.'});
  const [year,monthNumber]=month.split('-').map(Number), start=`${month}-01`, end=new Date(Date.UTC(year,monthNumber,0)).toISOString().slice(0,10);
  const [{data:rows,error},settings]=await Promise.all([
    adminDb.from('absensi').select('id,tanggal,jam_masuk,jam_pulang,status,jenis_pengajuan,keterangan,diverifikasi_oleh').eq('karyawan_id',req.employee.id).gte('tanggal',start).lte('tanggal',end).order('tanggal',{ascending:false}),
    loadShopSettings()
  ]);
  if(error) return fail(res,error);
  const scheduled=String(settings.jam_masuk || '07:00').slice(0,5);
  const result=(rows || []).map(row=>{
    const actual=row.jam_masuk ? jakartaClock(new Date(row.jam_masuk)) : null;
    const [sh,sm]=scheduled.split(':').map(Number), [ah,am]=(actual || '00:00').split(':').map(Number);
    return {...row, terlambat_menit:actual && actual>scheduled ? Math.max(0,ah*60+am-sh*60-sm) : 0,
      status_verifikasi:row.status==='Menunggu verifikasi'?'Menunggu verifikasi':row.status==='Perlu ditinjau'?'Perlu ditinjau':row.diverifikasi_oleh?'Diverifikasi':'Otomatis'};
  });
  res.json(result);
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
  const {data:existing,error:existingError}=await adminDb.from('absensi').select('*').eq('karyawan_id',req.employee.id).eq('tanggal',date).maybeSingle();
  if(existingError) return fail(res,existingError);
  if(existing && existing.status!=='Ditolak') return res.status(409).json({message:'Absensi hari ini sudah ada atau masih menunggu keputusan owner.'});
  const proof = await uploadAttendanceImage(req.employee.id, date, 'pengajuan', req.body?.bukti);
  if (proof.error) return res.status(400).json({ message: proof.error });
  if(existing?.bukti_pengajuan_url) await adminDb.storage.from('attendance-private').remove([existing.bukti_pengajuan_url]);
  const payload={status:'Menunggu verifikasi',jenis_pengajuan:type,bukti_pengajuan_url:proof.path,diverifikasi_oleh:null,keterangan:String(req.body?.keterangan || '').trim()};
  const { data, error } = existing
    ? await adminDb.from('absensi').update(payload).eq('id',existing.id).select().single()
    : await adminDb.from('absensi').insert({karyawan_id:req.employee.id,tanggal:date,...payload}).select().single();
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
    const auditError = await writeAudit(req, decision === 'approve' ? 'Setujui absensi' : 'Tolak absensi', 'absensi', row.id, row, data, decision);
    if (auditError) return fail(res, auditError);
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
  const { data: row, error: readError } = await adminDb.from('absensi').select('*,karyawan(nama)').eq('id', req.params.id).maybeSingle();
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
  const auditError = await writeAudit(req, 'Hapus absensi', 'absensi', row.id, row, null, `${row.karyawan?.nama || 'Karyawan'} · ${row.tanggal}`);
  if (auditError) return fail(res, auditError);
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

app.get('/api/admin/reports', requireAuth, requireAdmin, asyncRoute(async (_req, res) => {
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
