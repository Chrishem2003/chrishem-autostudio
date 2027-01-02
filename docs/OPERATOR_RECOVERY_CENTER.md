# Operator recovery center

The authenticated workspace now includes a read-only Recovery Center built from the existing owner-scoped run history.

## What it surfaces

- Runs with one or more step outcomes marked `uncertain` are shown first as critical cases.
- Queue/worker review flags without a specifically uncertain step are shown as review cases.
- The view lists affected step labels and the run's sanitized error summary.
- The page refreshes its run-history query every 30 seconds while open.

## Safety boundaries

The Recovery Center is intentionally read-only. It does not retry jobs, resume workflows, change action receipts, approve actions, or claim that an external provider completed an operation. Operators must verify the provider or destination system before repeating an uncertain action.

This view uses the existing authenticated `listRuns` server function, which scopes results to automations owned by the signed-in user. It does not expose service-role receipt data or raw provider payloads.

## Current limitations

The list is limited to the latest 60 runs returned by the existing history function. It is not yet a complete queue/approval inbox and does not expose provider receipt reconciliation controls. Those require an authenticated server-side receipt projection and dedicated audited decision endpoints before any state-changing operator action is introduced.
