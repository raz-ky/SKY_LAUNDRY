# SKY_LAUNDRY

## Supabase Free activity check

Vercel runs `/api/maintenance/supabase` once per day. The endpoint checks Supabase by reading one active service row and only accepts requests with the Vercel Cron authorization token.

In Vercel Project Settings â†’ Environment Variables, set `CRON_SECRET` for **Production** to a long random value. Keep the same value in the backend environment. The Supabase connection variables (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`) must also be set.

After deployment, check the Vercel Cron Jobs page for successful daily runs. Supabase says recurring API activity can help prevent inactivity pauses, but it does not guarantee a Free project will stay active; upgrading to a paid plan is the only guaranteed way to prevent automatic inactivity pauses. If Supabase has already paused the project, resume it in the Supabase Dashboard first.

## Owner, finance, and employee attendance

Run these migrations in the Supabase SQL Editor in this order:

1. `supabase/schema.sql` only if the original application schema has not been installed.
2. `supabase/migrations/20261102_add_service_icon.sql` if it has not been applied.
3. `supabase/migrations/20261121_owner_finance_attendance.sql`.
4. `supabase/migrations/20261122_order_payment_status.sql` to add the separate payment state.
5. `supabase/migrations/20261123_financial_controls.sql` to add financial audit, approval, payment method, discount, deposit, and sequential invoice support. This migration also installs the transactional order creation function used by the API.
6. `supabase/migrations/20261205_order_tracking_customers_delete_requests.sql` to add customer records, unit pricing, order item details, public tracking tokens, and owner-approved deletion requests. Run it after all migrations above.
7. `supabase/migrations/20261206_tracking_token_backfill.sql` to backfill legacy tracking tokens to unique 64-character hex values. Run it after step 6; existing valid 64-character tokens are preserved.
8. `supabase/migrations/20261207_order_intended_payment.sql` to enable the payment-method choice on new orders while retaining the separate required method selector when marking an order paid.

Set `OWNER_EMAIL`, `OWNER_PASSWORD`, `OWNER_NAME`, and the existing `ADMIN_EMAIL` in `backend/.env`, then run `npm run seed-roles` from `backend`. The script creates the owner if needed and ensures the existing account has role `admin`; rerunning it does not reset an existing owner's password. Change the temporary password in Supabase Dashboard → Authentication → Users after first login. Never commit `.env` or expose the Supabase service-role key in the frontend.

For Vercel, add `ATTENDANCE_TOKEN_SECRET` as a long random secret to the backend service environment, alongside the Supabase keys and `CRON_SECRET`. The attendance cron runs daily at 17:10 WIB and marks active employees without an attendance or leave request as Alpa. Employee PINs are stored as salted scrypt hashes; attendance sessions expire after 12 hours.

Owner-only routes are enforced in Express and Supabase RLS. Admin accounts can manage orders, customers, and services, but cannot access finance, employees, attendance, or attendance settings through the API. Employee attendance uses the separate `/api/attendance/*` API and requires HTTPS for camera/GPS access.

