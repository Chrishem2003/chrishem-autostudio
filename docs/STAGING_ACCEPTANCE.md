# Staging acceptance

Proves the app works on an isolated environment before any production decision.
Passing CI is not acceptance, and nothing here authorises a merge or a production change.

## Rules

- A new Supabase project used only for staging. **Not** `eqrrlurecvbcflbdplph`: that is the database the old
  Lovable app pointed at. `supabase/config.toml` still names it, so always pass the staging ref explicitly
  (`supabase link --project-ref <STAGING_REF>`) and check it before any `db push`.
- No real customer data. Paddle sandbox only. Free tiers only unless the owner approves a cost.
- The owner approves migrations before they are applied.
- Secrets go in the host's environment settings, never in chat or git.

## Record

| Item | Value |
|---|---|
| Staging Supabase project ref | |
| Staging application URL | |
| Commit tested | |

## Checks (tick with date and evidence)

- [ ] All migrations apply in filename order on the empty project.
- [ ] Sign-up, sign-in and Google sign-in work.
- [ ] One user cannot read or change another user's automations, runs, connections, wallet or payments.
- [ ] A signed-in user cannot write plans, subscriptions, wallets or payments directly.
- [ ] Paddle sandbox: subscribe, upgrade, buy a pack, cancel, refund; a repeated webhook changes nothing.
- [ ] AI: credits go down by use; at zero credits no provider call happens; a failed request is refunded.
- [ ] Plan limits stop the 101st free live run and the 3rd free live automation.
- [ ] Everything in [durable-queue-staging-runbook.md](durable-queue-staging-runbook.md).
- [ ] Five real automations run for seven days; every failure is visible to the user and none sends twice.
