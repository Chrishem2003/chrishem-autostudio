# AI generation credit metering

## Policy

- AI nodes (`ai.*`) reserve one base generation credit before a live workflow starts.
- External action nodes (`action.*`, `output.webhook`, and supported create-message app nodes) reserve one base action credit.
- Triggers, local logic, formatting and control-flow nodes are not billable.
- Settlement counts successful billable steps only. Failed steps and dry-run steps do not create a charge.
- Unused reservations are settled/released through the existing reservation and settlement RPC path.

## Important pricing boundary

One base AI credit is a metering unit, not a claim that every model/provider call has equal economic cost. Model-specific weights must come from a trusted server-side provider pricing catalogue before expensive image, speech, video, or premium-model execution is enabled. Workflow JSON and browser input must never be allowed to choose their own credit weight.

## Rollout

The existing `AUTOSTUDIO_CREDIT_ENFORCEMENT_READY` feature flag remains operator-controlled. This change does not enable it, apply migrations, alter subscription prices, or activate providers.
