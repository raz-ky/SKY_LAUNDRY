import { adminDb, authClient } from './supabase.js';

export async function requireAuth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ message: 'Silakan login terlebih dahulu.' });
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) return res.status(401).json({ message: 'Sesi login tidak valid.' });
  req.user = data.user;
  const { data: profile } = await adminDb.from('profiles').select('role,full_name').eq('id', data.user.id).maybeSingle();
  req.profile = profile || { role: 'customer', full_name: '' };
  next();
}

export function requireAdmin(req, res, next) {
  if (req.profile?.role !== 'admin') return res.status(403).json({ message: 'Akses khusus admin.' });
  next();
}
