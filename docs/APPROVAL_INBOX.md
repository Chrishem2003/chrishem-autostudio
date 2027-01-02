# Approval inbox and reviewer decisions

The workspace approval inbox exposes pending approval requests assigned to the authenticated user. It deliberately omits the server-authored resume cursor and raw action payload.

## Decision controls

- Requests are read through the user's Supabase session and existing row-level security.
- Decisions update only a request assigned to the current user, still pending, and not expired.
- Rejections require a reason.
- The database trigger stamps the reviewer and decision time, rejects edits to immutable request fields, and appends an immutable event record.
- A decision does **not** resume a workflow or authorize a worker to bypass the recovery policy.

## Operational boundary

This is a human decision surface, not a continuation engine. Workflow continuation remains disabled until the worker can restore canonical run logs, persisted step outputs, frozen workflow snapshots, approval checkpoints, and billing reservations under lease fencing. An approval is evidence of human authorization only; it is not proof that an external action is safe to replay.
