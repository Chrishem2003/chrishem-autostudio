# Provider action receipt ledger

## Purpose

The action receipt ledger provides a stable identity for one external side effect across retries of the same durable execution job. It is a prerequisite for safe continuation, not a switch that enables it.

## Identity and safety rules

- One receipt identity is unique per durable job, validated workflow digest and ordered step index.
- The server derives the idempotency key as `autostudio:v1:<job-id>:<workflow-sha256>:<step-index>`; the database verifies the exact value.
- The action digest binds the receipt to the exact action configuration. A changed action at the same workflow step returns `conflict`.
- A first claim returns `claimed`; the worker must persist that claim before any external side effect.
- A confirmed result is stored as a bounded provider receipt and subsequent claims return `confirmed` without asking the provider to repeat the action.
- A still-claimed or uncertain action returns `manual_review`. It must not be automatically replayed.
- Only an explicitly recorded `not_attempted` result can be claimed again.
- Both claim and finalization require the exact live queue lease. Stale workers cannot claim or finalize.
- Receipt data is private to the service role and must contain only sanitized, non-secret evidence.

## Current boundary

This batch adds the database primitive and disposable PostgreSQL smoke coverage. It does not yet call the claim/finalize RPCs from Gmail, HTTP or chat executors, does not resume workflows, and does not activate approval-gated execution. Do not enable continuation until every live external executor is wrapped by the receipt protocol, exact action digests are canonicalized server-side, confirmed receipts are restored into step outputs, and crash/concurrency tests cover the entire worker lifecycle.

Providers without native idempotency or outcome lookup remain safe only under conservative reconciliation: a timeout after request dispatch is uncertain and must not be retried automatically.
