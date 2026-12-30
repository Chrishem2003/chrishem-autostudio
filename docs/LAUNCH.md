# Launch guide

Do these in order. Use test keys until step 7.

## 1. Your own database (Supabase)

1. Create a project at supabase.com.
2. Apply every file in `supabase/migrations/` in filename order (SQL editor), or
   `npx supabase init && npx supabase link && npx supabase db push`.
3. Authentication > URL configuration: set Site URL to your domain and add `https://YOUR-DOMAIN/auth` to redirect URLs.
4. Authentication > Providers > Google: add a Google OAuth client, using the callback URL Supabase shows.

Accounts and flows in the old Lovable database do **not** move by themselves. Export anything you need before closing it.

## 2. Host

The app builds to a standard Node server (`Dockerfile` included), so it runs on Render, Railway, Fly.io or any VPS.
Set every variable from `.env.example`. The `VITE_*` ones are needed at **build** time.

```sh
docker build --build-arg VITE_SUPABASE_URL=... --build-arg VITE_SUPABASE_PUBLISHABLE_KEY=... \
  --build-arg VITE_APP_URL=https://YOUR-DOMAIN --build-arg VITE_SUPPORT_EMAIL=you@YOUR-DOMAIN -t autostudio .
docker run --env-file .env -p 3000:3000 autostudio
```

Other targets: set `NITRO_PRESET` (`cloudflare-module`, `netlify`, `vercel`) before `bun run build`. Only the Node build has been tested.
Vercel's free Hobby plan is for non-commercial use only; a paid app there needs Pro.

## 3. Payments (Flutterwave)

1. Open a Flutterwave business account and complete verification for Uganda. Enable mobile money and cards.
2. Put the secret key in `FLW_SECRET_KEY`.
3. Settings > Webhooks: URL `https://YOUR-DOMAIN/api/public/billing/flutterwave`, choose a long secret hash,
   put the same value in `FLW_SECRET_HASH`, and enable retries.
4. Optional card auto-renew: create a monthly payment plan per paid plan (same amount and currency), then
   `update billing_plans set flw_payment_plan_id = '12345' where plan = 'starter';`
   Changing a price means creating a new payment plan.

Mobile money cannot be charged automatically, so those customers buy one month at a time.

Change prices and allowances any time, for example:
`update billing_plans set price = 40000, monthly_runs = 3000 where plan = 'starter';`

## 4. Give yourself no limits

Sign up in your app, then run in the SQL editor:

```sql
insert into public.subscriptions (user_id, plan, current_period_end)
select id, 'owner', 'infinity' from auth.users where email = 'YOUR-EMAIL';
```

## 5. AI and Gmail

- AI: set `AI_API_KEY`, `AI_MODEL` and, if not OpenAI, `AI_API_BASE_URL`. Set a spending limit at the provider.
- Gmail: in Google Cloud enable the Gmail API, create a web OAuth client with redirect URI
  `https://YOUR-DOMAIN/oauth/gmail/return`, and set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.
  Sending mail is a restricted-access permission: Google must verify your app before the public can connect.
  Until then only test users you add can.

## 6. Turn on live execution

Live execution ships **off**. Do not sell plans until it works on your deployment.

1. Run `supabase/scheduler.sql` (fill in your domain and `CRON_SECRET`).
2. Follow `docs/durable-queue-staging-runbook.md` on a staging copy.
3. Only then set `AUTOSTUDIO_DURABLE_QUEUE_ENABLED`, `AUTOSTUDIO_OUTBOUND_TRANSPORT_READY`
   and `AUTOSTUDIO_AI_STEPS_ENABLED` to `true`.

## 7. Before taking real money

- [ ] With test keys: buy a plan by mobile money and by card; confirm Billing updates and a repeated webhook adds no time.
- [ ] If offering auto-renew, confirm a renewal charge is credited (check with a live low-price plan; test mode may
      report altered customer emails).
- [ ] Set `VITE_SUPPORT_EMAIL`, and have the Terms and Privacy pages reviewed. They are drafts, not legal advice.
- [ ] Check your duties under Uganda's Data Protection and Privacy Act (registration) and with URA (tax).
- [ ] Switch Flutterwave to live keys.

## Not built yet

Refunds and chargebacks do not remove access automatically (edit `subscriptions`). There are no receipt or
expiry-reminder emails from the app, no team accounts, and no admin dashboard.
