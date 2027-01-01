# Durable approval control-plane contract

## Scope in this batch

This migration adds tenant-bound, persisted approval requests and immutable decision evidence. Requests bind to one automation, durable execution job, run (when available), and step index. Only the assigned reviewer can decide a pending request. A rejection requires a reason. Request details and the continuation cursor cannot be edited by a reviewer. Repeated decisions are rejected.

The current product's team-membership model is not yet enabled. Until that exists, request creation must assign the automation owner as reviewer; do not accept arbitrary reviewer IDs from the browser.

## Important execution boundary

This schema is not permission to execute the next workflow step. The current queue worker executes a workflow as a single job and does not yet persist a replay-safe step cursor or resume from an approval checkpoint. Therefore:
- Do not insert an approval node into a live workflow or claim it is operational.
- Do not change an approval decision into a queued job.
- Do not replay a whole workflow after approval; earlier external effects could be duplicated.
- Keep approval-gated live activation disabled until worker checkpointing, step-level idempotency, queue lease fencing, and resume reconciliation are implemented and tested.

## Required next runtime batch

1. Extend the worker contract with a distinct `awaiting_approval` outcome that releases the worker lease without marking the run successful or failed.
2. Persist the exact step cursor and bounded, sanitized prior outputs from the server only.
3. Resume from the next step after approval, not from the beginning; bind the continuation to the same automation revision and execution job.
4. Revalidate owner, entitlement, connection, workflow revision, approval expiry, and connector policy immediately before resumption.
5. Ensure rejected, expired, revoked, or stale approvals never resume.
6. Add concurrency tests proving a decision is single-use and a job cannot be resumed twice.
7. Add a staging-only UI inbox after the server routes and authorization tests pass.

## Security model

- RLS is enabled.
- Anonymous access is revoked.
- Authenticated reviewers can read only requests assigned to them; requesters can read their own requests.
- Authenticated updates are limited to decision columns.
- A database trigger enforces immutable request data, assigned-reviewer identity, expiry, one-time decisions, and mandatory rejection reasons.
- The event ledger is not directly readable or writable by browser roles.
- Trigger functions are not executable RPC endpoints.
- No hosted migration or production change is performed by this PR.

## Checkpoint persistence progress

The worker now records every confirmed successful step through the lease-fenced checkpoint RPC. The RPC finalizes the step audit row and advances the cursor atomically, and stores the server-loaded workflow plan digest with bounded, sanitized prior-step outputs. A failed or uncertain step does not advance the cursor. A stale worker token is rejected.

This is durable evidence, not a live resume implementation. The queue worker still creates a new run and does not load or consume a checkpoint on retry. Expired queue leases continue to enter manual review. No approval decision wakes a worker, and approval-gated live workflows remain disabled.

Before enabling continuation, the next work must add stable per-step idempotency keys and provider receipts, bind approval to the exact action digest and checkpoint version, atomically claim a single continuation, and revalidate entitlements and connector authorization. Where a provider lacks idempotency or outcome lookup, uncertain effects must stay in manual reconciliation rather than being retried.
