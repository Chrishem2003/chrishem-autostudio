# Engineering Gap Register

**Audit date:** 30 December 2026  
**Scope:** targeted source review of the default branch and the current P0 work. This is not a complete security audit or full runtime inventory.

## Findings

### E-001 — Standalone Python DAG prototype is not a production runtime

**Evidence:** `engine/autostudio_dag.py` on `main`.

The file is a standalone Python class-based prototype. The primary product application is a TypeScript/TanStack Start application. The inspected Python engine is not shown wired into the authenticated application or its durable queue.

Observed limitations:
- Runs nodes serially in one process.
- Stores execution history in an in-memory dictionary.
- Uses synchronous `time.sleep` for retries.
- Retries every caught exception without classifying whether an external side effect may already have occurred.
- Has no durable checkpoint/recovery, distributed lease, tenant authorization, approval, cancellation, deadline, or provider idempotency contract in the inspected implementation.
- Uses a list queue with `pop(0)` for topological ordering.
- Its module docstring mentions jitter and a dead-letter queue, but the inspected implementation does not implement those mechanisms.

**Decision:** treat it as an educational prototype/reference only. Do not route production workflows through it or advertise its performance claims. If DAG scheduling concepts are reused, port them into the existing TypeScript workflow model and durable P0 execution path with tests.

### E-002 — Copilot model output must be treated as untrusted

**Evidence:** `src/lib/copilot.functions.ts` and `src/lib/automation-catalog.ts` on `main`.

The planner sends a candidate list supplied by the browser to the model, parses model JSON, and filters returned IDs. The browser-provided candidate metadata should not be treated as authoritative, and filtering IDs alone does not prove that the proposed sequence has a valid trigger/action structure.

**Remediation in progress:** PR #9 adds server-owned catalog resolution, plan structure validation, strict JSON parsing, and regression tests. Re-run exact-head CI and review the resulting diff before merge.

### E-003 — Workflow catalog breadth is not proof of integration depth

**Evidence:** `src/lib/automation-catalog.ts` and `src/lib/intent.ts` on `main`.

The catalog provides a broad set of node definitions and vertical templates. A node definition is not evidence that the provider connection, OAuth flow, operation handler, pagination, webhook verification, rate-limit behavior, error mapping, and sandbox test are all complete.

**Required next artifact:** a generated capability truth matrix with, for each action, implementation status (real / partial / planned / mock / disabled), server handler, authentication scope, input/output schema, idempotency, test evidence, provider sandbox evidence, rate limits, and owner. UI labels and marketing counts must be derived from verified status.

### E-004 — P0 is not closed by CI

**Evidence:** `docs/P0_STAGING_ACCEPTANCE_RECORD.md` on the P0 branch.

The acceptance record states hosted staging acceptance is not run. The previously connected shared platform/NEMA staging project is not verified as dedicated AutoStudio staging. Do not apply migrations or run acceptance writes against it without an explicit environment decision and an isolated target.

**Required exit:** dedicated non-production app and database identity, migration dry-run and review, provider sandbox tests, cron auth, queue/lease/recovery tests, audit immutability and owner isolation, independent review, and explicit P0 exit approval.

### E-005 — Commercial readiness needs a complete customer value path

The source review does not establish a complete end-to-end paid customer journey. Before paid beta, verify:
- onboarding and workspace ownership;
- secure connection creation, refresh, revocation and health;
- workflow creation, simulation, publication and version rollback;
- usage reservation, settlement, refunds and idempotent payment webhooks;
- customer-visible limits, invoices, receipts and cancellation;
- support, incident response, backups, restore, privacy and data export/deletion;
- margin and cost visibility by tenant and workload.

Do not claim production billing readiness until these are tested with payment-provider sandbox evidence.

## Prioritized remediation

| Priority | Work | Exit evidence |
|---|---|---|
| P0 | Dedicated staging acceptance and durable execution proof | Completed acceptance record, exact deployed SHA, evidence links, independent reviewer |
| P1 | Capability truth matrix and catalog/handler reconciliation | No UI or marketplace item presented as live without handler and test evidence |
| P1 | Workflow schema, compiler and immutable version contract | Schema validation, compatibility tests, deterministic diff and migration plan |
| P1 | Simulation / digital twin | Side-effect-free fixtures, failure injection, cost estimate, permission diff, explicit simulated label |
| P1 | Customer journey and billing ledger | Sandbox end-to-end test from signup to paid run, refund and cancellation |
| P2 | Automation Value Ledger | Auditable actual cost and clearly labeled customer-defined savings estimates |
| P2 | Signed workflow packages and marketplace | Provenance, signatures, sandbox, scanning, revocation and dispute runbooks |
| P2 | Regional resilient operations | Field-tested mobile-money reconciliation and low-bandwidth sync with provider authorization |

## Guardrails for future batches

- Do not create a second production execution engine.
- Do not equate node catalog size with verified integration count.
- Do not execute model output directly.
- Do not retry uncertain financial or externally visible side effects.
- Do not enable provider transports until the P0 gate and provider-specific sandbox checks pass.
- Keep each major product capability in a separate reviewable PR with exact-head CI and staging evidence.
