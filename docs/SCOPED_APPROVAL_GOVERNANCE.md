# Scoped approval governance

AutoStudio's workflow governance review is a planning aid, not an execution authorization system.

## Scope rule

A human-approval recommendation applies only to the next high-impact external action in the linear draft. A prior approval node does not authorize every later action. Each high-impact action needs its own immediately preceding approval node with a configured reviewer.

High-impact categories currently flagged include:
- destructive or difficult-to-reverse actions;
- financial effects;
- external communications;
- outbound webhook data transfer;
- mutating HTTP requests.

## Draft insertion

The "insert recommended approvals" helper adds a separate approval draft step before each affected action. It preserves the user's existing action configuration and does not invent reviewer identities. Newly inserted approval steps have an empty reviewer field and must be configured by an authorized user.

The helper is idempotent for an already-present approval draft immediately before an action, including an approval whose reviewer still needs configuration.

## Important execution boundary

This policy does not make `logic.approval` a live pause/resume primitive. The live executor must continue to fail closed until durable approval request creation, reviewer authorization, lease-fenced worker suspension, and server-authored continuation are connected end to end. A governance finding or draft node is not proof that a human approved an action.

## Competitive rationale

The policy is designed to avoid a dangerous "one approval approves everything downstream" interpretation. It favors narrowly scoped, auditable authorization over broad approval flags.


## Live execution enforcement

The durable queue worker now runs this same scoped policy against the server-loaded, validated workflow before creating a run or invoking any provider. If a high-impact external action lacks an immediately preceding approval node with a configured reviewer, the job fails permanently with `not_attempted` certainty. This prevents a draft-only recommendation from being mistaken for authorization.

A configured approval node is still not a live pause/resume capability. Until the durable continuation protocol is implemented, the worker's live capability preflight remains fail-closed for that node. This batch therefore closes the missing-approval bypass without pretending that approval-gated execution is complete.


## Approval-node fail-closed execution rule

Even a configured `logic.approval` node is rejected by the live worker until the durable pause/resume protocol exists. A reviewer address is routing configuration, not proof of a decision. The current approval inbox can record decisions, but it does not yet atomically bind a decision to a suspended worker lease, workflow digest, checkpoint, and continuation token. Allowing execution to continue after merely seeing a configured reviewer would be unsafe. The worker therefore blocks the workflow before any step is run; dry-run and planning remain available.
