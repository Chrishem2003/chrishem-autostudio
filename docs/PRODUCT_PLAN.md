# AutoStudio product plan (30 December 2026)

## The bet

Do not try to beat Zapier on the number of apps. Win one kind of customer: **a small business in East Africa
that has no technical person**, describes what it wants in a sentence, and gets a working automation at a
price it can predict. No plan guarantees customers or income. The steps below are how to find out cheaply.

## What is true today

| Works (once live execution is switched on) | Not built yet |
|---|---|
| Schedule, manual start, incoming webhook and website form | Starting a flow from a new email |
| Filter, Yes/No branch, field mapping, approval (built, switched off until staging passes) | Delay, loop |
| HTTP request and outgoing webhook | WhatsApp, SMS, mobile money |
| Messages to Slack, Teams, Discord and similar incoming webhooks | Real connections for most apps in the catalog |
| Gmail send (needs Google's review for the public) | Google Sheets, CRMs and other app actions |
| AI write, summarise, translate, extract, classify | |

The catalog lists about 200 apps, but most run only in Preview. **Do not advertise "200 integrations".**
Nothing has been tested with real payments, real Google sign-in or a real AI provider yet.

## Build order

1. **Make it real (before selling).** Deploy, connect Supabase and Paddle sandbox, pass the durable-queue
   staging runbook, and run five of your own automations for a week.
2. **Start on events.** Webhook and form triggers are built; test them on staging.
3. **The apps your customers name.** Likely WhatsApp Business, SMS (Africa's Talking), Google Sheets, and
   mobile money through Pesapal or Flutterwave. Ask ten businesses first, then build the top two.
4. **Trust.** Failure alerts by email, run history a non-technical person can read, one-click retry.
5. **Growth.** Ready-made templates per business type, a referral credit, teams.

## Pricing

| Plan | Per month | Live runs | AI credits | Live automations |
|---|---|---|---|---|
| Free | $0 | 100 | 50 | 2 |
| Starter | $12 | 2,000 | 3,000 | 10 |
| Pro | $39 | 10,000 | 12,000 | 50 |
| Business | $99 | 40,000 | 35,000 | 200 |

Extra: 5,000 AI credits for $10. Margins and the AI safety rule are in [LAUNCH.md](LAUNCH.md).

For comparison, [Zapier Professional](https://zapier.com/pricing.md) listed $29.99 a month (or $19.99 billed
yearly) for 750 tasks in December 2026. A Zapier task is one action and an AutoStudio run is a whole flow,
so the allowances are not like for like. Lead with "predictable and simple", not with a multiple.

A one-person business in Uganda may find $12 high, and Paddle takes no mobile money. If interviews say so,
add a mobile-money plan through Pesapal before lowering prices.

## First 30 days of selling

1. Interview ten businesses you can visit. Write down the task they repeat every day.
2. Build those flows for three of them yourself and charge for setup.
3. Turn what worked into templates, with their permission.
4. Track four numbers weekly: sign-ups, people who ran a live flow, paying customers, cancellations.

Stop and rethink if ten interviews give no task that someone would pay to automate.

## Costs to expect

Hosting, Supabase (check the current free-tier limits), AI for free users (capped), domain, and Paddle's
fee on each sale. Registration and tax duties in Uganda need a local adviser.
