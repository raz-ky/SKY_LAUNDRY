import { adminDb, authClient } from './supabase.js';
import { createHmac, timingSafeEqual } from 'node:crypto';

const attendanceSecret = process.env.ATTENDANCE_TOKEN_SECRET || '';
const signEmployeeToken = payload => {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', attendanceSecret).update(body).digest('base64url');
  return `${body}.${signature}`;
};

export const createEmployeeToken = employee => {
  if (!attendanceSecret) throw new Error('ATTENDANCE_TOKEN_SECRET belum dikonfigurasi.');
  return signEmployeeToken({ sub: employee.id, exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12 });
};

export async function requireEmployee(req, res, next) {
  if (!attendanceSecret) return res.status(503).json({ message: 'Login absensi belum dikonfigurasi.' });
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const [body, signature] = token.split('.');
  if (!body || !signature) return res.status(401).json({ message: 'Silakan login absensi kembali.' });
  const expected = createHmac('sha256', attendanceSecret).update(body).digest();
  let actual;
  try { actual = Buffer.from(signature, 'base64url'); } catch { return res.status(401).json({ message: 'Sesi absensi tidak valid.' }); }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return res.status(401).json({ message: 'Sesi absensi tidak valid.' });
  let claims;
  try { claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return res.status(401).json({ message: 'Sesi absensi tidak valid.' }); }
  if (!claims.sub || claims.exp <= Math.floor(Date.now() / 1000)) return res.status(401).json({ message: 'Sesi absensi kedaluwarsa.' });
  const { data, error } = await adminDb.from('karyawan').select('id,nama,jabatan,aktif').eq('id', claims.sub).maybeSingle();
  if (error) {
    console.error('[attendance auth] Gagal memeriksa karyawan di tabel karyawan:', {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint
    });
    return res.status(503).json({ message: 'Data karyawan tidak dapat diperiksa.' });
  }
  if (!data?.aktif) return res.status(401).json({ message: 'Akun karyawan tidak aktif.' });
  req.employee = data;
  next();
}

export async function requireAuth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) {
    console.error('[auth] Authorization bearer token tidak ditemukan:', { method: req.method, path: req.originalUrl });
    return res.status(401).json({ message: 'Silakan login terlebih dahulu.' });
  }
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) {
    console.error('[auth] Supabase gagal memvalidasi sesi:', {
      method: req.method,
      path: req.originalUrl,
      code: error?.code,
      message: error?.message,
      status: error?.status,
      details: error?.details,
      hint: error?.hint
    });
    return res.status(401).json({ message: 'Sesi login tidak valid.' });
  }
  req.user = data.user;
  const { data: profile, error: profileError } = await adminDb.from('profiles').select('role,full_name').eq('id', data.user.id).maybeSingle();
  if (profileError) {
    console.error('[auth] Gagal memeriksa role pengguna:', {
      code: profileError.code,
      message: profileError.message,
      details: profileError.details,
      hint: profileError.hint
    });
    return res.status(503).json({ message: 'Peran akun tidak dapat diperiksa.' });
  }
  req.profile = profile || { role: 'customer', full_name: '' };
  next();
}

export function requireAdmin(req, res, next) {
  if (!['owner', 'admin'].includes(req.profile?.role)) return res.status(403).json({ message: 'Akses khusus owner atau admin.' });
  next();
}

export function requireOwner(req, res, next) {
  if (req.profile?.role !== 'owner') return res.status(403).json({ message: 'Akses khusus owner.' });
  next();
}
