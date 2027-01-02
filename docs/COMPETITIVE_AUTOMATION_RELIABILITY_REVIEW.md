# Competitive reliability review: durable workflow recovery

Research date: 2027-01-02

This is a public-documentation product and architecture review, not a claim of access to competitors' private source code.

## Platforms reviewed

| Platform | Publicly documented capability | Engineering lesson for AutoStudio |
| --- | --- | --- |
| Temporal | Durable execution records workflow progress and replays completed activity results after worker failure. Activity retries are designed around idempotency; permanent failures can pause for intervention. | Persist progress as authoritative state, separate transient from permanent failures, and never treat a provider call as safely repeatable without an idempotency strategy. |
| n8n | Failed executions can be retried from saved execution state; completed node results are retained so earlier successful nodes are not repeated. Error workflows and log streaming support operations. | Preserve per-step outputs and make retry a continuation from the failed step, not a blind restart. Give operators a clear failure path. |
| Make | Incomplete executions can be stored for investigation and retry; storage limits and data-loss settings affect what happens under pressure. | Recovery storage itself needs capacity controls, visible retention, and explicit behavior when storage is exhausted. |
| Workato / enterprise automation category | Enterprise buyers evaluate governed connections, access control, auditability, and policy boundaries in addition to connector breadth. | Make permission provenance, approval evidence, revocation, and audit export first-class product capabilities. |

## What AutoStudio is building differently

The near-term differentiator is a **recovery decision layer** that combines:
- workflow-version binding (a checkpoint cannot silently continue against a changed workflow);
- per-action receipts (confirmed, not-attempted, in-flight, uncertain);
- a fail-closed eligibility decision before unattended continuation;
- human reconciliation for ambiguous external outcomes;
- later, operator-visible recovery explanations, impact previews, and auditable approval decisions.

This is not a claim that no other product has any similar feature. The opportunity is to unify these controls into one transparent operator experience and extend it with customer-facing impact: estimated duplicate risk, credits at risk, affected records, recovery options, and the evidence supporting each recommendation.

## Known implementation gap

The policy added in this batch is not yet wired into the worker. Runtime recovery still needs canonical run reuse, checkpoint/output loading, attempt-preserving step audit history, credit reservation reuse, and crash/concurrency verification. Until those are complete, AutoStudio must not advertise automatic continuation as available.

## Primary public sources

- Temporal durable execution: https://docs.temporal.io/durable-execution
- Temporal retry policies: https://docs.temporal.io/encyclopedia/retry-policies
- Temporal idempotency and Saga guidance: https://github.com/temporalio/documentation/blob/main/docs/best-practices/error-handling.mdx
- n8n error handling: https://docs.n8n.io/flow-logic/error-handling/
- n8n retry failed executions: https://docs.n8n.io/workflows/executions/#retry-failed-workflows
- Make error handling and incomplete executions: https://help.make.com/overview-of-error-handling
