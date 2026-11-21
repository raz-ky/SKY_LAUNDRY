import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  console.warn('Supabase environment variables are incomplete. Add them to backend/.env.');
}

export const adminDb = createClient(SUPABASE_URL || '', SUPABASE_SERVICE_ROLE_KEY || '', {
  auth: { autoRefreshToken: false, persistSession: false }
});
export const authClient = createClient(SUPABASE_URL || '', SUPABASE_ANON_KEY || '', {
  auth: { autoRefreshToken: false, persistSession: false }
});
