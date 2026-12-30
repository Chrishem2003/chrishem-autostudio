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

## 3. Payments (Paddle)

Paddle is the merchant of record: it sells to your customers, handles sales tax and pays you.
Uganda is not on its unsupported seller list, but Paddle still reviews every account. Start the review early
and confirm the payout method before relying on it. Paddle takes cards and wallets, **not mobile money**.
Do all of this in the sandbox first, then repeat it in the live account.

1. Catalog: create monthly prices for Starter $12, Pro $39, Business $99 and a one-time price of $10 for the credit pack.
2. Put each price id in the database:
   ```sql
   update billing_plans set paddle_price_id = 'pri_...' where plan = 'starter';  -- also 'pro', 'business'
   update credit_packs set paddle_price_id = 'pri_...' where pack = 'boost';
   ```
3. Checkout settings: set the default payment link to `https://YOUR-DOMAIN/billing` (the domain needs approval).
4. Developer tools: create an API key (`PADDLE_API_KEY`) and a client-side token (`VITE_PADDLE_CLIENT_TOKEN`).
5. Notifications: add `https://YOUR-DOMAIN/api/public/billing/paddle` with the events `transaction.completed`,
   `subscription.canceled`, `adjustment.created` and `adjustment.updated`. Put its secret in `PADDLE_WEBHOOK_SECRET`.
6. When live, set `PADDLE_ENV=production` and `VITE_PADDLE_ENV=production`, then rebuild.

### Why you do not lose money on AI

Every AI call reserves its worst-case cost from the customer's credits before it runs, and returns the unused part.
No credits, no call. 1 credit is $0.001 at your selling price, which is `AI_MARKUP` (default 3) times the provider cost.

| Sale | Price | Paddle fee (5% + $0.50) | Most AI can cost you | Left before hosting and tax |
|---|---|---|---|---|
| Starter | $12 | $1.10 | $1.00 | about $9.90 |
| Pro | $39 | $2.45 | $4.00 | about $32.55 |
| Business | $99 | $5.45 | $11.67 | about $81.88 |
| Credit pack | $10 | $1.00 | $1.67 | about $7.33 |

This holds only if `AI_INPUT_USD_PER_MTOK` and `AI_OUTPUT_USD_PER_MTOK` match your model's real price.
Free users are the one AI cost you pay yourself: at most `AI_DAILY_FREE_CREDIT_CAP` across all of them,
about $0.33 a day at the defaults. Refunds and chargebacks remove what was bought, but AI already used is gone.

## 4. Give yourself no limits

Sign up in your app, then run in the SQL editor:

```sql
insert into public.subscriptions (user_id, plan, current_period_end)
select id, 'owner', 'infinity' from auth.users where email = 'YOUR-EMAIL';
```

## 5. AI and Gmail

- AI: set `AI_API_KEY`, `AI_MODEL`, the two price variables and, if not OpenAI, `AI_API_BASE_URL`.
  Use prepaid billing or a hard spending limit at the provider too.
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

- [ ] In the sandbox: subscribe, upgrade, buy a pack, cancel and refund; check Billing after each.
- [ ] Set `VITE_SUPPORT_EMAIL`, and have the Terms and Privacy pages reviewed. They are drafts, not legal advice.
- [ ] Check your duties under Uganda's Data Protection and Privacy Act (registration) and with URA (tax).
- [ ] Switch Paddle to the live account.

## Not built yet

No mobile money, no expiry-reminder emails from the app, no team accounts and no admin dashboard.
