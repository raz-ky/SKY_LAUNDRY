# SKY_LAUNDRY

## Supabase Free activity check

Vercel runs `/api/maintenance/supabase` once per day. The endpoint checks Supabase by reading one active service row and only accepts requests with the Vercel Cron authorization token.

In Vercel Project Settings → Environment Variables, set `CRON_SECRET` for **Production** to a long random value. Keep the same value in the backend environment. The Supabase connection variables (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`) must also be set.

After deployment, check the Vercel Cron Jobs page for successful daily runs. Supabase says recurring API activity can help prevent inactivity pauses, but it does not guarantee a Free project will stay active; upgrading to a paid plan is the only guaranteed way to prevent automatic inactivity pauses. If Supabase has already paused the project, resume it in the Supabase Dashboard first.

