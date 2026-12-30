# AutoStudio: Company Product Strategy and Technical North Star

**Status:** Proposed product strategy, 30 December 2026  
**Decision principle:** build a durable company and trusted operating platform, not a feature collection.

## 1. The company thesis

AutoStudio should become the governed operating layer between a business goal and the software systems required to achieve it.

A user should be able to say, for example, "keep customer orders, inventory, delivery, and payment records in sync; alert me when an order is at risk; never refund or pay a supplier without approval." AutoStudio should translate that intent into a typed, inspectable workflow, prove that it is safe to run, execute it with durable controls, and report the business result.

The product promise is therefore:

**Describe the outcome. Prove the process. Authorize the actions. Operate reliably. Measure the value.**

The company must earn trust before it earns autonomy. No AI-generated workflow should execute merely because a model proposed it.

## 2. Product pillars

### A. Intent-to-operations compiler

Convert business goals into a structured intermediate representation (IR), not directly into arbitrary code.

The compiler pipeline:

1. Discover intent, actors, systems, data, constraints, service-level objectives, and desired outcomes.
2. Produce a typed workflow graph with explicit triggers, actions, conditions, branches, loops, waits, approvals, compensations, and error routes.
3. Bind each action to a registered capability with a versioned input/output schema.
4. Validate graph structure, types, permissions, tenant boundaries, secrets, rate limits, data classifications, and policy.
5. Produce a human-readable execution plan, estimated spend, risk summary, and test plan.
6. Require approval according to risk policy.
7. Publish an immutable workflow version and run it through the trusted runtime.

The model is a planner, not the authority. Runtime code owns validation, authorization, execution, and audit.

### B. Workflow Digital Twin (signature differentiator)

A simulation environment that mirrors workflow structure and declared external dependencies without performing live side effects.

Initial capabilities:
- Replay recorded, sanitized input fixtures against a candidate workflow version.
- Stub provider calls and model responses using explicit fixtures.
- Simulate timeouts, rate limits, duplicate events, out-of-order events, partial failure, expired credentials, and approval delays.
- Estimate execution duration, operation count, provider spend, and worst-case retry cost.
- Compare old and candidate versions for output changes, new permissions, changed data flows, and cost delta.
- Produce a signed preflight report attached to the version that is proposed for publication.

Never label simulation as a live provider verification. Never silently fall back from a live action to a mock.

Long-term research: calibrated workload forecasting, digital-twin drift detection, and automatic generation of adversarial test scenarios from production incident patterns.

### C. Policy and Consent Ledger

Create a policy engine that evaluates every consequential action at execution time.

Policy dimensions:
- Tenant, workspace, project, user, role, and service identity.
- Capability and specific action, not merely connector-level access.
- Data classification, region, retention, and allowed destinations.
- Risk tier: read-only, reversible write, externally visible write, financial, identity/security, destructive.
- Spend ceiling, rate limit, time window, and customer-defined business constraints.
- Human approval requirements, approver separation, and approval expiry.
- Provider connection health and credential freshness.

Store a tamper-evident event trail for grants, revocations, approvals, policy decisions, and actions. Approval must bind to the exact workflow version, action payload hash, recipient/destination, and spend estimate. A changed payload invalidates the approval.

### D. Durable execution fabric

Build on the current P0 work rather than introducing a second competing runtime.

Target properties:
- Persistent workflow and step state; no in-memory-only source of truth.
- At-least-once delivery with idempotent action contracts; do not promise exactly-once external effects where providers cannot guarantee them.
- Lease fencing for workers and automation ownership.
- Bounded retries with exponential backoff and jitter, retry budgets, circuit breakers, and provider-aware rate limits.
- Explicit distinction between known no-effect failures and uncertain external outcomes.
- Human review and reconciliation for uncertain outcomes; never blindly replay a payment, email, refund, or destructive action.
- Cancellation, pause, resume, deadlines, timers, event waits, compensation/saga steps, and dead-letter recovery.
- Per-tenant fairness, concurrency quotas, queue isolation, backpressure, and graceful degradation.
- Trace IDs across trigger, workflow, step, provider request, approval, and audit event.

The current P0 acceptance record remains the release gate. A green unit suite does not replace isolated hosted staging acceptance.

### E. Automation Value Ledger

Every automation should expose an economic model:

- Actual platform compute and provider cost.
- Reserved versus settled customer credits.
- Human review time and exception rate.
- Runtime duration, throughput, and failure/recovery cost.
- Customer-defined value per completed business outcome.
- Estimated and measured time saved, with confidence ranges.
- Gross margin by customer, workflow, provider, model, and subscription tier.

Do not claim savings based on runs alone. Let customers set baseline labor/cost assumptions, show the methodology, and label estimates separately from verified outcomes.

### F. Automation Supply Chain and Marketplace

Treat workflows as deployable products:
- Signed, versioned packages with manifest, schemas, dependencies, permissions, required secrets, regions, cost envelope, test fixtures, and supported runtime versions.
- Static security and privacy checks before publication.
- Publisher identity and provenance, review history, changelog, compatibility, and vulnerability notices.
- Sandboxed trial mode using synthetic data.
- Paid listings, subscriptions, enterprise private catalogs, rev-share, refunds/disputes, and creator analytics.
- Revocation and emergency disable for compromised packages.

No marketplace listing should imply certification merely because it passed an automated scan.

### G. Regional and resilient business operations

Build workflows that solve real operational problems, especially where connectivity and payment infrastructure differ:
- Mobile-money payment reconciliation and settlement matching.
- WhatsApp/social commerce order intake and customer support.
- Inventory, supplier purchase orders, and delivery coordination.
- Low-bandwidth operation with durable sync and explicit conflict handling.
- Local currency, tax, language, timezone, and business calendar support.
- Customer-controlled data location and optional self-hosted/edge execution where viable.

Integrations must use official provider APIs, authorized webhooks, or customer-controlled gateways. Do not build brittle scraping or unofficial account access into critical financial processes.

## 3. Architecture boundaries

Keep these concerns independently testable:

| Layer | Responsibility | Must never do |
|---|---|---|
| Product UI | Authoring, approval, observability, billing | Execute provider side effects directly |
| Intent planner | Produce typed proposals and explanations | Bypass schema/policy validation |
| Workflow compiler | Validate graph, types, versions, dependencies | Hold provider secrets |
| Policy engine | Decide whether an action is permitted now | Treat a stale approval as valid |
| Capability registry | Declare action schemas and risk metadata | Claim an unimplemented action is available |
| Credential broker | Resolve tenant-scoped credentials at execution time | Return raw secrets to planner/UI |
| Durable runtime | Claim, execute, checkpoint, retry, recover | Blindly replay uncertain effects |
| Event/audit ledger | Append action and policy evidence | Allow user-side mutation of audit history |
| Billing ledger | Reserve, settle, refund, reconcile usage | Double-charge on retries |
| Analytics/value layer | Calculate operational and economic outcomes | Present estimates as measured facts |

### Workflow package contract

Every published workflow version should have:
- Stable workflow ID and immutable version.
- Typed graph and canonical content hash.
- Capability IDs and pinned capability versions.
- Input/output JSON schemas.
- Required connection scopes and secret references (never secret values).
- Data classification and data-flow declarations.
- Risk classifications and approval policies.
- Timeout, retry, idempotency, and compensation policy per action.
- Cost estimate and hard budget.
- Test fixtures and simulation report.
- Owner, changelog, provenance, and lifecycle state.

### Capability contract

Every action definition should declare:
- Stable ID, version, provider, operation, and description.
- Input/output schema and compatibility rules.
- Authentication method and least-privilege scopes.
- Read/write/destructive/financial risk classification.
- Idempotency support and external-effect uncertainty semantics.
- Rate limits, timeout, retry classification, and cost model.
- Data categories read/written and allowed regions.
- Sandbox support, test strategy, and operational health checks.

## 4. Future-facing features worth researching

These are differentiated bets to validate, not claims of global uniqueness.

1. **Intent escrow:** consequential actions are staged with an exact payload, recipient, amount, expiry, and approver before release. The authorization cannot be reused for a changed payload.
2. **Counterfactual workflow lab:** show what would have happened under alternative rules, model choices, budgets, or workflow versions using replayable historical fixtures.
3. **Automation insurance score:** quantify blast radius, reversibility, permission breadth, dependency health, test coverage, and recovery confidence; block publication when risk exceeds policy.
4. **Business continuity mode:** automatically switch approved workflows to a customer-controlled fallback route during provider outages, with explicit degraded-mode notices and reconciliation.
5. **Cross-company process mesh:** let two organizations coordinate a shared process using scoped, revocable data contracts and signed milestones without exposing their entire internal workflows.
6. **Outcome contracts:** allow customers to define measurable completion conditions and service levels, then calculate verified outcomes and service credits from evidence.
7. **Self-healing with change control:** detect repeated incidents, generate a candidate repair, run the digital twin, show a diff and cost/security impact, and require owner approval before deployment.
8. **Data lineage for every action:** answer which source record, user authorization, workflow version, model output, and provider response caused a downstream action.
9. **Portable execution:** export workflow packages and run them in a customer-controlled runtime without tying workflow definitions to a proprietary model provider.
10. **Human work orchestration:** route exceptions to the right person with context, deadline, escalation, workload balancing, and proof of resolution.

Do not attempt all ten simultaneously. Prove one wedge with paying customers, then expand.

## 5. Commercial model and unit economics

Potential revenue streams:
- Free/entry tier for discovery and low-volume personal automation.
- Paid creator/professional tiers with higher execution budgets and premium connectors.
- Team tiers with shared connections, collaboration, approvals, and audit.
- Business tiers with policy, SSO/SCIM when implemented, data controls, and support.
- Usage-based credits for compute, model tokens, premium provider operations, and high-cost actions.
- Premium vertical packs and managed onboarding.
- Marketplace transaction/revenue share.
- Enterprise private deployment and support.

Pricing must be anchored to measured cost and customer value. For every billable action:
1. Estimate cost before execution.
2. Reserve customer balance atomically.
3. Enforce a hard budget during execution.
4. Settle against measured usage.
5. Release unused reservation.
6. Reconcile provider invoices and webhook events idempotently.
7. Expose customer-visible usage and dispute evidence.

Track gross margin by plan and workload. No launch pricing should be finalized until provider costs, infrastructure costs, support burden, payment fees, taxes, and fraud/refund exposure are measured.

## 6. Go-to-market wedge

Do not launch as "automation for everything" without proof. Start with three repeatable, high-value customer problems:

1. **Commerce operations:** capture orders, reconcile payments, update stock, coordinate delivery, and notify customers.
2. **Professional services:** lead intake, proposal generation, project handoff, invoice follow-up, and client reporting.
3. **Finance operations (non-advisory):** invoice capture, matching, exception routing, and approval workflows; no autonomous movement of funds in the first release.

For each wedge, build one polished reference workflow, a short demo, a transparent pricing calculator, measurable before/after evidence, and onboarding that takes a customer from sign-up to first successful value quickly.

## 7. Product scorecard

Track weekly:
- Activation: time from signup to first successful real automation.
- Time to first value and percent of users reaching it.
- Weekly active workspaces and retained paid workspaces.
- Workflow publication rate and simulation-to-production conversion.
- Successful completion rate by action class and provider.
- Duplicate external effects and uncertain-outcome rate (target: zero unreviewed uncertain effects).
- Mean time to detect, recover, and resolve.
- Cost per successful business outcome.
- Gross margin by customer, workflow, provider, and plan.
- Approval latency and human exception burden.
- Marketplace creator revenue and repeat purchases.
- Support tickets per 1,000 runs and churn reasons.

## 8. Execution roadmap and gates

### Gate 0 — Trustworthy foundation (P0)
- Complete isolated hosted staging acceptance for durable execution, OAuth, audit, leases, recovery, and outbound gates.
- Verify correct dedicated non-production database and app identity.
- Fix public repository hygiene, secret scanning, dependency policy, and backup/restore evidence.
- No production enablement until independent review.

### Gate 1 — Product integrity
- Reconcile open PRs and identify duplicate or obsolete branches.
- Replace starter README and placeholder positioning.
- Audit every UI claim against real server capability and provider evidence.
- Define typed capability registry and immutable workflow version contract.
- Add end-to-end tests for signup, connection, build, simulation, approval, execution, recovery, and billing.

### Gate 2 — Workflow intelligence
- Implement schema-first intent compiler and workflow graph validation.
- Add simulation fixtures, failure injection, cost estimation, and version diff.
- Add approval binding to exact action payload hashes.
- Provide export/import for versioned workflow packages.

### Gate 3 — Customer operations
- Finish the first two vertical workflows with real provider sandbox tests.
- Add customer-visible execution history, value ledger, usage reservation/settlement, and alerts.
- Add support and incident runbooks, customer data export, retention, deletion, and backup restore.

### Gate 4 — Monetization
- Launch limited paid beta only after billing idempotency, refunds, taxes/payment reconciliation, abuse controls, support, terms, privacy, and unit economics are reviewed.
- Launch marketplace only after package signing, provenance, scanning, sandboxing, disputes, and revocation are in place.

### Gate 5 — Enterprise and ecosystem
- Organization controls, SSO/SCIM, audit export, customer-managed keys where feasible, regional execution, private catalogs, and partner API.
- Cross-company process mesh and portable runtime after demand and security model validation.

## 9. Non-negotiable engineering rules

- Staging-first. Preserve production and existing resources.
- No paid infrastructure or new recurring commitments without an exact cost breakdown and approval.
- No destructive migration, data copy, production deployment, or merge without review and verification.
- Never expose credentials to the planner, UI, logs, tests, or chat.
- Models generate proposals; deterministic code validates and executes.
- External actions require tenant authorization, least privilege, idempotency strategy, budgets, and audit evidence.
- Unknown external outcomes go to reconciliation, not blind retry.
- Every feature must have a real backend path, tests, telemetry, failure handling, and an owner.
- No unsupported claims about "exactly once", certifications, uptime, savings, or integrations.

## 10. Decision for the next engineering batches

The next engineering work should prioritize:
1. Recheck P0 exact-head CI and finish dedicated hosted staging acceptance.
2. Reconcile the standalone Python DAG prototype against the TypeScript application runtime; do not run it as a second production engine.
3. Inventory all workflow actions and connectors, classify implemented/mock/partial/disabled, and create a capability truth matrix.
4. Build simulation and versioned workflow contract on top of the existing runtime.
5. Add a single complete paid customer journey, including onboarding, connection, first workflow, usage reservation, payment, support, and cancellation.

The north star is a business operating platform customers trust with important work because they can understand, constrain, prove, and measure what it does.
