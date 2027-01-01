## Connector runtime health and failure handling

The connector runtime health contract is a pure assessment over reviewed manifest metadata and server-owned connection evidence. It must not accept a browser-supplied account label, credential, permission list, or verification timestamp as proof.

### Health states

- `runtime_blocked`: deployment/runtime checks are not satisfied. This takes precedence over any configured URL or credential.
- `not_connected`: an OAuth-backed connector has no server-stored connection.
- `verification_required`: the OAuth connection exists, but its required test evidence is missing, malformed, future-dated, or at least 30 days old.
- `verified`: Gmail's user-requested send test was accepted within the 30-day window. This proves send permission only, not recipient delivery.
- `configured_unverified`: configuration exists but does not establish provider authorization or delivery.

### Failure and retry policy

Provider failures are classified without retaining raw provider payloads. Preflight and known pre-request failures are `not_attempted`. Authorization rejection requires reconnect/re-authentication. Rate limits, provider errors, timeouts, and unknown transport outcomes remain uncertain. The classifier never authorizes automatic retry: external messages and arbitrary HTTP requests can be accepted even when the caller receives an ambiguous response. A future retry may be enabled only by an explicit provider idempotency contract and tests proving the request uses it.

### Gmail idempotency

Gmail `messages.send` is not declared provider-idempotent here. A timeout can occur after Google accepts a message, so automatic retry is unsafe. Keep the action on the manual-review path unless a provider-supported idempotency mechanism is introduced and verified.

### Staging verification

Run connector-manifest, connector-runtime, workflow-preflight, execution-outcome, and execution-job-worker tests, followed by the repository typecheck and production build. Do not interpret source-only tests as deployment smoke-test evidence. No credentials, provider calls, migrations, deployments, or production resources are part of this batch.
