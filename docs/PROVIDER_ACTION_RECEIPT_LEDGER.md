# Provider action receipt ledger

## Purpose

The action receipt ledger gives each queued external side effect a stable identity across worker attempts. The durable queue worker now routes supported live action/output nodes through the receipt protocol before the provider executor is called.

## Identity and safety rules

- One receipt identity is unique per durable job, validated workflow digest and ordered step index.
- The worker derives the idempotency key as `autostudio:v1:<job-id>:<workflow-sha256>:<step-index>`; the database verifies the exact value.
- The action digest is SHA-256 over a recursively key-sorted representation of the node definition, connector/tool and resolved action configuration. A changed action at the same workflow step returns `conflict`.
- A first claim returns `claimed`; only then does the worker call the external executor.
- A confirmed result stores bounded, sanitized outputs. A later claim returns `confirmed` and restores those outputs without repeating the provider request.
- A still-claimed or uncertain action returns `manual_review`. It is never automatically replayed.
- Only an explicitly recorded `not_attempted` result can be claimed again.
- Both claim and finalization require the exact active queue worker lease.
- Receipt data is private to the service role and contains only sanitized, bounded evidence.

## Runtime integration

`src/lib/execution-action-receipts.server.ts` owns stable identity generation, claim handling, confirmed receipt restoration and conservative finalization. The durable cron worker calls it for live action/output nodes after verifying its heartbeat and before the provider executor. Local logic and non-live modes bypass the receipt ledger because they do not perform external side effects.

If the worker loses its lease, the claim is rejected before the external request. If an executor throws or the result cannot be durably finalized, the step is treated as uncertain and the receipt remains blocked for manual review. A confirmed receipt is the only state that can be replayed as success without a provider call.

## Current boundary

This closes the first runtime gap: supported queued external actions now use the ledger. It does not yet implement automatic queue-job resumption, run-log reuse, approval-gated continuation, or a user-facing reconciliation inbox. Those must be implemented before enabling unattended retry/resume for uncertain jobs.

Providers without native idempotency or outcome lookup remain conservative: a timeout after dispatch is uncertain and requires reconciliation. The database ledger prevents AutoStudio from blindly repeating the action; it cannot force an external provider to offer exactly-once semantics.
