# P0–P2 company platform batch — 2027-01-01

## Delivery boundary

This batch is stacked on the open staging-only billing work in PRs #51 and #52. It does not target `main`, run hosted migrations, deploy services, enable provider transport, create customer charges, or change paid infrastructure.

## Implemented in this batch

### P0 — customer billing and operational transparency
- Add an authenticated server action that looks up the signed-in user's own Paddle subscription mapping through the server-only Supabase admin client.
- Create a short-lived Paddle customer portal session against the Paddle sandbox API only.
- Accept a redirect URL only when it is HTTPS, contains no embedded credentials, and belongs to a Paddle-controlled hostname.
- Expose a customer-facing billing portal action for subscription self-service and invoices.
- Add settled credit consumption, measured run success rate, and average recorded run duration to the billing snapshot.
- Keep provider IDs, API credentials, and portal-session creation server-side.

### P1 — truthful AI workflow composition
- Restrict AI and deterministic planning candidates to connector actions present in the reviewed executable connector registry.
- Catalog-only app actions remain visible in the broader catalogue but are no longer presented to the planner as ready execution choices.
- Add regression coverage for the planner's executable connector boundary.

### P2 — honest outcome and impact reporting
- Remove the synthetic timer that made impact metrics continuously increase.
- Label the current local workflow model as illustrative rather than measured.
- Remove unsupported revenue attribution from the impact dashboard until customer-confirmed outcomes and verified revenue events exist.
- Keep measured execution and credit facts in the authenticated workspace billing view.

## Explicitly not complete

These are still release-blocking or roadmap items; this batch must not be described as completing them:

1. **Subscription checkout and plan changes:** provider price/product mapping, checkout creation, upgrades/downgrades, proration and end-to-end sandbox acceptance.
2. **Billing lifecycle acceptance:** Paddle customer portal session test against an actual sandbox customer, cancellation, payment-method update, invoice download and webhook-to-entitlement reconciliation.
3. **Paddle production readiness:** production credentials, approved product/price catalog, tax/compliance review, webhook endpoint verification, refund/chargeback operational review and explicit launch approval.
4. **Uganda-first payments:** select and contract a suitable merchant/payment partner; implement sandbox MTN MoMo/Airtel Money flows only after API, KYC, settlement and fee terms are confirmed.
5. **Team and workspace governance:** organization membership, roles, invitations, shared-connection policy, reviewer assignment, approval persistence and audit trail.
6. **Approval execution semantics:** durable approval requests with expiry, actor authorization, decision history and lease-safe resume. A visual approval node alone is not authorization.
7. **AI gateway and digital twin:** provider abstraction, structured clarification, cost/latency budgets, deterministic scenario simulation and explicit human approval before live actions.
8. **Connector expansion:** a connector is not launch-ready until it has a reviewed manifest, executor, credential lifecycle, output allowlist, idempotency policy, contract tests and deployment smoke test.
9. **Business outcome accounting:** customer-defined success metrics, evidence-linked outcome events, revenue attribution rules, margin calculations and exportable reports. Estimated hours are not proof of revenue.
10. **Operational acceptance:** isolated staging migration rehearsal, protected cron verification, real sandbox provider tests, queue recovery rehearsal, backup restore, monitoring/alerting and accessibility/mobile acceptance.

## Required verification before merge

- GitHub Actions must pass on the exact head commit: typecheck, unit tests, production build, and disposable PostgreSQL migration/smoke tests.
- Verify the Paddle portal URL parser rejects non-HTTPS, non-Paddle and credential-bearing destinations.
- Verify the customer portal action returns a safe error when no verified customer mapping exists or sandbox credentials are absent.
- Verify the authenticated user cannot request another user's portal by supplying a provider ID (no provider IDs are accepted from the client).
- Verify credit consumption comes only from settled ledger entries and matches the ledger for the selected billing period.
- Verify AI candidate generation excludes catalogue-only app actions.
- Verify the impact dashboard no longer claims to be a live measured ROI feed.
- Keep production provider actions and all external customer destinations disabled during CI and staging rehearsal.

## Operating principle

Build breadth in coordinated batches, but do not trade away verified contracts for feature count. AutoStudio's differentiator should be an understandable business automation system that explains what it can actually execute, what it will cost, what requires approval, what happened, and what measurable outcome followed.
