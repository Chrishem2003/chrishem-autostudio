# Immutable execution intent

## Problem

A durable queue item must not silently execute a different automation definition from the one validated when the request was accepted. Reading the latest saved workflow at worker time without comparing it to the producer's version creates a time-of-check/time-of-use gap.

## Contract

1. The authenticated manual producer or protected scheduler validates the persisted workflow.
2. The producer computes a SHA-256 fingerprint over canonical JSON for that exact parsed workflow.
3. The fingerprint is stored in the bounded queue payload with the trigger metadata.
4. The worker reloads and validates the saved workflow, recomputes the fingerprint, and compares it before taking an automation lock, creating a run record, or invoking a provider.
5. A missing, malformed, legacy, or mismatched fingerprint is a permanent no-effect failure. The worker does not guess which version the customer intended.
6. The operator or customer must review the current workflow and enqueue a new request to run the updated definition.

## Canonicalization

Object keys are sorted recursively before hashing. Array order is preserved because node and edge ordering can be semantically meaningful. Only finite JSON values and plain JSON objects are accepted.

## Compatibility

Queue rows created before this contract do not contain a workflow fingerprint. They fail closed in the worker and must be inspected and explicitly re-enqueued. Do not automatically rewrite old queue payloads to the current workflow hash: that would silently authorize a different workflow.

## Scope and limitations

- This binds a queue request to a workflow definition; it does not yet implement a human approval record, approval expiry, approver role policy, or signed Intent Escrow.
- It does not prevent a concurrent edit after the worker has loaded the workflow snapshot. The worker executes the already loaded snapshot; transactional edit/execute coordination remains a future database-level control.
- Credential changes are intentionally not included in the workflow hash. Credentials are independently checked at worker preflight and are never stored in queue payloads.
- Provider idempotency, uncertain-outcome handling, worker leases, and run-step audit remain separate controls.

## Rollout

Before enabling this worker contract in an environment with existing queued jobs, inspect pending queue rows. Jobs without a fingerprint should be reviewed and re-enqueued from the intended current workflow, not migrated by guessing.