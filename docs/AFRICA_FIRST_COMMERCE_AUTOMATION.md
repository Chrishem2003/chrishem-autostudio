# Africa-first commerce automation product

Status: product specification and market-entry hypothesis, not a claim of deployed integrations.

## Initial customer problem

Target businesses that process orders through chat, social channels, phone calls, spreadsheets and mobile money. Their recurring pain is not lack of another chatbot; it is the gap between an order, a payment confirmation, stock availability, fulfilment and a trustworthy customer update.

## First product: Order-to-Cash Control Tower

A single workflow-backed operational record links:
- order capture and customer consent
- item/SKU, quantity, price and delivery location
- payment request and provider transaction reference
- authoritative payment status and settlement evidence
- stock reservation and fulfilment status
- delivery hand-off and proof of delivery
- receipt, refund and dispute lifecycle
- customer notifications and exception ownership

Every stage has a timestamp, source, responsible actor, evidence pointer and state transition. Duplicate messages must not create duplicate orders. Duplicate callbacks must not create duplicate receipts or inventory movements.

## Differentiating capabilities

### 1. Payment truth resolver
Normalize payment callbacks, status polling and statement imports into a canonical transaction state machine. Distinguish pending, successful, failed, reversed, refunded, disputed and unknown. A timeout is unknown, not failure. A notification is not settlement evidence until verified against the provider.

### 2. Inventory promise guard
Reserve stock only after configurable business rules pass. Expire abandoned reservations. Detect overselling and mismatched SKU/quantity. Require human approval for stock write-offs or high-value adjustments.

### 3. Offline-first field operations
Allow delivery and stock teams to capture work with a locally queued event log and sync later. Each event carries a stable idempotency key and device timestamp; the server records authoritative receipt time and detects conflicts. Do not silently overwrite a newer server state with an older offline edit.

### 4. Exception-first operations
Route only exceptions to humans: payment pending too long, stock mismatch, duplicate order, delivery failure, refund request, suspected fraud or missing proof. Show recommended next action, evidence and an explicit owner.

### 5. Shared business process contracts
Expose only scoped milestones to suppliers, couriers and resellers: order accepted, goods ready, dispatched, delivered, payment confirmed. Do not expose the full tenant workflow or unrelated customer data.

### 6. Cash and margin intelligence
Show expected versus received cash, fees, refunds, settlement delays, stock cost, delivery cost and contribution margin per order. Separate estimates from reconciled values.

## Payment provider adapter contract

A provider adapter must declare:
- countries and currencies supported
- collection and disbursement capabilities
- authentication model and secret storage requirements
- sandbox/production base URLs
- idempotency support and key retention
- callback signature verification
- status polling and reconciliation endpoints
- transaction limits, fees and settlement timing
- refund/reversal support
- failure and timeout semantics
- provider certification/onboarding status

Do not show an adapter as live-ready based only on a catalogue entry or documentation review.

## Safety and financial controls

- Collections and payouts are separate permissions.
- Default to collection reconciliation and payout preparation, not autonomous payout.
- Require dual approval for high-value or first-time beneficiaries.
- Verify beneficiary ownership and destination changes.
- Enforce per-tenant, per-user, per-beneficiary and daily limits.
- Keep transaction state transitions append-only and auditable.
- Never retry an uncertain disbursement blindly.
- Reconcile provider statements daily and route mismatches to an owned queue.
- Encrypt sensitive customer and payment metadata and apply retention limits.

## Go-to-market wedge

Begin with one narrow vertical and a small pilot cohort rather than attempting every industry:
1. Chat-led retail and wholesalers with repeat orders.
2. Service businesses taking deposits and scheduling appointments.
3. Distributors reconciling orders, collections and deliveries.

Measure before/after processing time, reconciliation rate, missed orders, stock discrepancies, support load and realized gross margin. Convert only the repeated, measurable workflow into a packaged paid product.

## Pilot exit criteria

A pilot is not successful because a demo works. Require:
- real user consent and tenant isolation
- duplicate-order and duplicate-callback resilience
- accurate pending/failed/success/reversed handling
- inventory reconciliation
- manual exception ownership and escalation
- no unauthorized payout path
- daily financial reconciliation
- customer-confirmed time or money saved
- positive delivery economics at the proposed price

## Product boundary

The first release should orchestrate and verify business processes, not become a bank, wallet issuer, lender, payment processor or regulated remittance provider. Use appropriately licensed/contracted payment partners and obtain local legal/accounting review before handling funds or offering financial services.
