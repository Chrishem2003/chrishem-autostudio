# Commercial operating model and unit economics

Status: product/architecture specification. This document does not claim that billing, payment collection, or credit settlement is implemented.

## Commercial thesis

Sell measurable business outcomes from dependable automation, not an inflated integration count. The first commercial wedge should be small and mid-sized businesses that lose time and money reconciling orders, payments, inventory, invoices, customer requests, and delivery exceptions.

The platform should support a free evaluation path, paid self-serve tiers, team/business governance, and enterprise/private deployment. Do not publish final prices until real operating costs and payment fees are measured.

## Revenue lifecycle

1. Tenant signup and verified owner identity.
2. Plan selection with currency, billing cadence, tax treatment, trial rules, and terms recorded.
3. Payment intent created with an idempotency key.
4. Provider webhook authenticated, signature checked, timestamp/replay window checked, and event deduplicated.
5. Payment status verified server-to-server; browser redirects and screenshots are never payment evidence.
6. Subscription entitlement is granted exactly once.
7. A workflow run requests a usage reservation before any billable provider action.
8. Reservation is atomically committed to the execution/job identity and tenant.
9. On confirmed completion, settle measured usage; on confirmed no-effect failure, release reservation; on uncertain outcome, retain a review hold until reconciliation.
10. Issue receipt/invoice and write immutable ledger events.
11. Reconcile provider statements against internal ledger and alert on mismatches.

Every step must be replay-safe. A webhook retry must not grant credits twice. A worker retry must not double-settle. A failed receipt email must not reverse a paid subscription.

## Financial ledger design

Use append-only events rather than updating a single mutable balance as the source of truth.

Minimum event families:
- payment_authorized, payment_succeeded, payment_failed, payment_refunded, chargeback_opened, chargeback_resolved
- subscription_started, subscription_changed, subscription_paused, subscription_cancelled, entitlement_granted, entitlement_revoked
- usage_reserved, usage_adjusted, usage_settled, usage_released, usage_disputed
- provider_cost_observed, provider_cost_adjusted
- invoice_issued, receipt_issued, reconciliation_match, reconciliation_mismatch

Each event needs tenant_id, event_id, event_type, occurred_at, recorded_at, currency, amount_minor_units where relevant, source/provider, external_reference, idempotency_key, related_execution_id, actor, and a canonical payload hash. Do not store raw card data or provider secrets in the ledger.

Balances are projections rebuilt from ledger events. Corrections are compensating events, never silent edits.

## Cost reservation and settlement

Before execution, estimate a conservative maximum billable usage from the workflow's declared action contracts and plan policy. Unknown provider prices must be labelled unknown, not fabricated. If a cost cannot be bounded, require a tenant policy decision or block the billable action.

Reservation formula:
- reserve = platform usage estimate + provider cost exposure + configured safety buffer
- settlement = actual measured platform usage + provider-reported cost, with documented rounding
- release = reserved amount minus settled amount only after outcome certainty is established

Keep platform credits separate from provider currency liabilities. A credit is a product entitlement, not cash and not a substitute for accounting records.

## Margin and unit economics

Measure by tenant, plan, workflow, action, provider, region, and billing period:
- net revenue excluding tax/refunds
- payment processing fees and payout costs
- provider API/model spend
- compute, database, storage, bandwidth and observability allocation
- support and onboarding time
- fraud, disputes, refunds and failed-payment loss
- gross profit and gross margin
- contribution margin after variable support and acquisition costs
- retention, expansion, churn, net revenue retention and payback period

Core formulas:
- gross profit = net revenue - direct delivery cost
- gross margin = gross profit / net revenue
- contribution margin = gross profit - variable support, payment and acquisition costs
- customer lifetime value must use observed cohort retention and realized gross margin, not optimistic assumptions.

Alert on negative-margin workflows, provider price changes, unusual retries, runaway execution volume, and tenant spend spikes. Apply tenant-specific monthly budgets and per-workflow ceilings.

## Packaging principles

Do not copy competitor prices blindly. Competitors use different metering units: n8n publicly describes pricing based on workflow executions, while Temporal measures billable actions and storage. These are different cost/value models and should not be compared as if one unit were equivalent.

Suggested packaging dimensions:
- Free: learning, preview, constrained test volume, no high-risk live actions by default.
- Creator: individual production automations, modest execution quota and basic history.
- Team: shared workspaces, collaboration, approval policies, longer history and usage insights.
- Business: SSO/RBAC options, environments, audit export, budgets, service-level reporting and priority support.
- Enterprise: private/region-specific deployment, custom retention, advanced governance, contractual support and procurement controls.

Use transparent included allowances and explicit overage ceilings. Never silently run a customer into an unbounded bill.

## Customer value reporting

Show the customer outcomes they can verify:
- hours saved using customer-approved baseline assumptions
- processing time reduced
- exception rate and recovery time
- on-time completion rate
- payment-to-order reconciliation rate
- duplicate/failed transaction prevention
- inventory discrepancies detected
- human interventions avoided or required

Label estimates separately from measured values. Let customers edit assumptions and see the calculation.

## Payment rail strategy for Uganda and Africa

Start with payment-provider adapters, not hard-coded assumptions about a single mobile money network. MTN documents collections, disbursements, balance and transaction-status capabilities for its Open API. Evaluate additional licensed/contracted providers only after onboarding, fees, settlement, webhook signatures, refund/dispute flows, supported countries and legal obligations are verified.

Initial product should reconcile incoming payments and prepare payouts for human approval. Do not autonomously disburse funds until beneficiary verification, dual control, limits, fraud monitoring, reversals and regulatory review are proven.

## Release gates

No paid plan launch until:
- webhook authenticity, replay protection and idempotency tests pass
- payment-to-entitlement and refund-to-entitlement behavior is verified
- reserve/settle/release is atomic and concurrency tested
- provider cost data is traceable to source records
- invoices/receipts and tax treatment are reviewed for each launch market
- reconciliation mismatch and chargeback queues are operational
- backup/restore and incident response are tested
- pricing has positive contribution margin under conservative volume and support assumptions

## Launch scorecard

Track weekly:
- activated paying tenants
- trial-to-paid conversion
- paid workflow activation
- successful executions / total executions
- median and p95 time to first value
- gross margin and contribution margin
- provider cost per successful business outcome
- payment success and reconciliation match rates
- support tickets per active tenant
- 30/90-day retention and expansion
- refund, dispute and fraud rates

Do not call the company money-making-ready until the payment lifecycle, ledger, cost controls, support process and customer outcomes are all evidenced in production-like staging.
