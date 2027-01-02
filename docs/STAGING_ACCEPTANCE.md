# Staging acceptance

Proves the app works on an isolated environment before any production decision.
Passing CI is not acceptance, and nothing here authorises a merge or a production change.

## Rules

- Staging is `engjhhfzneonjicpiyqq`. **Never** use `eqrrlurecvbcflbdplph`: that is the database the old
  Lovable app pointed at. Check the ref before any `db push`.
- No real customer data. Paddle sandbox only. Free tiers only unless the owner approves a cost.
- The owner approves migrations before they are applied.
- Secrets go in the host's environment settings, never in chat or git.

## Record

| Item | Value |
|---|---|
| Staging Supabase project ref | `engjhhfzneonjicpiyqq` (eu-west-2) |
| Staging application URL | |
| Commit tested | |

## Checks (tick with date and evidence)

- [x] All migrations apply in filename order on the empty project. 2026-12-31: 14 applied; schema fingerprint matches the repository.
- [x] 2027-01-02: `20270102090000_one_run_per_attempt.sql` applied, so a retried job can record its next run.
- [x] 2027-01-02: `20270102100000_approvals.sql` applied with the owner's approval.
- [ ] `AUTOSTUDIO_APPROVALS_ENABLED=true` on the deployed site.
- [ ] `20270102110000_billing_integrity.sql` applied (needs the owner's approval). Deploy the matching code only after it: the payment webhook uses its new tables.
- [ ] Paddle sandbox: refund cancels the subscription; buying the same plan twice leaves one subscription.
- [ ] Approval on the deployed site: the flow pauses, the inbox shows it, Approve finishes it without repeating steps, Reject stops it.
- [ ] Sign-up, sign-in and Google sign-in work.
- [ ] One user cannot read or change another user's automations, runs, connections, wallet or payments.
- [x] A signed-in user cannot write plans, subscriptions, wallets or payments directly. 2027-01-01: rolled-back SQL test.
- [ ] Paddle sandbox: subscribe, upgrade, buy a pack, cancel, refund; a repeated webhook changes nothing.
- [ ] AI: credits go down by use; at zero credits no provider call happens; a failed request is refunded.
- [x] Plan limits stop the 101st free live run and the 3rd free live automation. 2027-01-01: rolled-back SQL test.
- [ ] Everything in [durable-queue-staging-runbook.md](durable-queue-staging-runbook.md).
- [ ] A website form post to a live flow's incoming link runs it once with the posted fields; a replaced link returns 404.
- [ ] A deliberately failing unattended run sends one alert email (only if Resend is set up).
- [ ] Five real automations run for seven days; every failure is visible to the user and none sends twice.
