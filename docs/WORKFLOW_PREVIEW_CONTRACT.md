# Workflow Preview Contract

## Purpose

The Studio's local preview is a deterministic preflight and capability explanation. It is not a simulated provider execution, a delivery test, or proof that a workflow is ready for production.

## Guarantees

- No provider API, customer endpoint, webhook, OAuth credential, DNS lookup, or AI model is called.
- No customer data is read, transformed, written, or transmitted.
- The graph is validated against the same linear execution constraints used by the current server execution planner.
- Local filter and mapping syntax is validated without evaluating it against invented sample data.
- Reviewed connector contracts are identified with their side-effect and idempotency classes.
- Deployment gates and user verification requirements are explicitly reported.
- Catalogue-only nodes are never presented as live integrations.
- Preview results are not written into the customer run ledger or billing usage metrics.

## Status meanings

- **Preview**: the step is structurally representable, but no work was performed.
- **Failed**: graph or local connector/configuration preflight rejected the step.
- **Skipped**: reserved for actual run histories; the deterministic preview does not infer runtime branch outcomes.

## Important limitations

A preview cannot verify account connectivity, OAuth scope freshness, DNS/public-address resolution, provider acceptance, current rate limits, deployment environment variables, or customer-specific permissions. Those checks belong to authenticated server-side preflight and controlled staging acceptance.

The preview must never be used as a production release gate by itself. A future Workflow Digital Twin can add recorded fixtures, explicit data contracts, failure injection, version diffs, cost estimates backed by current provider pricing, and approval-bound execution plans without weakening this contract.
