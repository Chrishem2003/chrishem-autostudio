# Automation Studio master-plan progress review

Review date: 2026-10-11  
Plan source: **Automation Studio Master Plan and implementation prompt pack** (user-provided attachment)  
Repository: https://github.com/Chrishem2003/chrishem-autostudio  
Review branch: `main`

## Executive assessment

The project has moved from an audited prototype toward a safer execution foundation. The strongest progress is in server-owned execution, URL/SSRF defenses, truthful live-capability checks, per-automation leases, durable queue primitives, and conservative recovery. The current CI proves typecheck, unit tests, production build, and the queue migration/concurrency tests against a disposable PostgreSQL 16 environment.

This is **not yet a production-ready or master-plan-complete automation platform**. The user's staging Supabase project, protected cron provider, actual outbound transport, and real provider actions have not been verified from this branch. The large integration catalog still contains many entries that are labels rather than live adapters. The executor currently accepts a linear chain only; conditional branches, parallel paths, and full step-to-step data mapping remain incomplete.

## Crosswalk against the plan

| Plan phase / outcome | Current status | Evidence / next acceptance gate |
|---|---|---|
| P0: protect AI planning | Implemented in code; CI green | `composeFlow` has authenticated middleware, a 20-second timeout, per-user quota/metering; verify behavior with signed-out and over-quota staging requests. |
| P0: SSRF-safe HTTP | Implemented in code; CI green | DNS answer validation, connection pinning, blocked special-use ranges and tests; still verify the deployed Node/runtime transport path with a controlled smoke test. |
| P0: missing connection-table migration | Implemented in repo | Verify full migration chain against the intended staging Supabase project. |
| P0: real scheduled Gmail execution / shared step wrapper | Shared server-side step executor and schedule path exist | Provider-side scheduled delivery has not been verified on staging. |
| P1a: truthful connection states | Partial but materially improved | Gmail requires a recent successful user-initiated test email; chat/HTTP are explicitly deployment-gated rather than falsely described as verified. |
| P1a: manifest per connector and generated catalog | Partial | `connector-manifests.ts` currently covers Gmail, chat webhooks, and HTTP. The broader app catalog is still separate and does not represent hundreds of real integrations. |
| P1: provider-agnostic AI gateway | Not complete | The plan calls for `ai.server.ts`, structured schema validation/retry, provider selection and metering. The current planning layer still needs a provider-agnostic gateway with structured schema validation, retries, provider selection, and metering. |
| P1: full natural-language flow drafting | Partial | Intent planning exists, but the plan's complete per-step settings, missing-input collection, up-to-three clarification questions, reasoning line and chat-based JSON-patch refinement are not all delivered. |
| P2: triggers and queue-backed execution | Foundation in place | Manual live and scheduled producers can enqueue behind `AUTOSTUDIO_DURABLE_QUEUE_ENABLED`; worker claims at most one job per request and uses fenced leases. Inbound webhook queueing and polling cursors are not yet complete. |
| P2: durable reliability | CI verified, staging pending | Idempotent enqueue, atomic `SKIP LOCKED` claims, heartbeat/finalization fencing, safe retry policy, and uncertain-job review exist. Validate retry timing, interruption behavior and actual external side effects in staging. |
| P3: connector drafting from API documentation | Not complete | Requires a reviewable AI-generated connector workflow that remains Test only until human approval. |
| P4: industry packs | Partial / existing foundation | Verticals and templates exist; verify coverage and connector reality against the plan's first 16 industry packs. |
| P5: builder UX and accessibility | Not yet measured against targets | Plan acceptance includes keyboard operation, WCAG AA, accessibility score 95+, no horizontal overflow at 375px and a tested first automation in under five minutes. |
| P6: teams, roles and approvals | Not complete | Workspace/member role enforcement, invitation flow, shared connections, approval-to-go-live, comments and notifications require dedicated implementation and authorization tests. |
| P7: reliability analytics and API | Partial foundation | Run logs, versions and a health score exist, but full run search/timeline, safe replay, usage/cost quotas, version diff/restore, scoped REST keys, provider status and retention controls need acceptance tests. |
| P8: differentiators | Not complete | Autopilot, Watch Mode, 30-day rewind simulation, approve/undo, multilingual/voice input and connector drafting are future phases. |

## Connector contract milestone — 2026-10-10

The reviewed connector registry now defines explicit action contracts for the three supported families: Gmail send, chat webhook message, and HTTP request. Each action contract records accepted node IDs, required and optional string settings, side-effect class, idempotency posture, bounded timeout metadata, and truthful output semantics. A shared validator rejects missing required settings, non-string config values, and unreviewed actions; live preflight invokes it before the executor can perform a side effect. Generated chat message nodes resolve only for explicitly approved tool names.

Automated contract tests now check unique action identifiers, valid manifest-to-action relationships, output descriptions, timeout bounds, missing settings, type-invalid settings, and rejection of catalog-only actions. This narrows the gap between the marketing catalog and runtime capabilities, but it does not yet generate every catalog badge from the registry or implement additional providers.

## Current architecture strengths

- Server functions authenticate users and owner-scope automation lookups.
- Live execution is fail-closed when a step lacks a reviewed live executor or deployment prerequisites.
- A flow is rejected for live execution unless it is a single connected linear chain; unsupported branching is not silently flattened.
- Outbound HTTP validates DNS answers and pins requests to a validated public address.
- Step intent is recorded before external actions; uncertain outcomes are surfaced rather than automatically replayed.
- Manual and scheduled execution share the step execution/finalization helpers and per-automation lease model.
- The durable queue uses database-side idempotency, atomic claims, lease fencing, bounded attempts and a review state for expired in-flight jobs.
- The Studio UI now suppresses concurrent run submissions while one is in flight and reuses the same request ID during that invocation.

## Issues identified and corrected during this review

1. **Failed scheduled enqueue could advance the cadence cursor.** The scheduler's failure release timestamp now falls back to the Unix epoch when no previous `last_run_at` exists, so a failed enqueue remains eligible on the next scheduler pass rather than being silently delayed for an entire cadence interval.
2. **Rapid duplicate UI submissions could get distinct request IDs.** Studio now uses an in-flight guard and a shared request ID for the current run invocation, making repeated submissions in that invocation idempotent at the queue boundary.
3. **Permanent worker preflight errors could consume the retry budget immediately.** The queue worker now distinguishes permanent configuration/validation failures from retryable lock contention. Missing verification, invalid saved workflows and unsupported live plans finish as failed without rapid requeue; a busy automation retains its 30-second retry time. Unit tests cover both paths.

These fixes are covered by the branch's typecheck, unit tests, production build and PostgreSQL queue CI; the latest exact-commit run must remain green before merge.

## Required release gates

1. Keep `AUTOSTUDIO_DURABLE_QUEUE_ENABLED=false` until staging has the migration, deployed worker endpoint and verified cron secret.
2. Test unauthorized and authorized worker requests without leaking secrets.
3. Verify manual and scheduled queue jobs, duplicate enqueue, busy automation lease, retry backoff, expired lease and interrupted run history.
4. Verify provider-side effects independently (for example, a controlled test email) and prove no duplicate side effect.
5. Exercise outbound transport in the actual deployment runtime; a green build does not prove DNS pinning behaves correctly on the deployed platform.
6. Add automated integration contract tests for every manifest and ensure catalog badges are generated from supported runtime capability rather than app names.
7. Only then consider the queue ready for a gradual production rollout.

## Recommended build order from here

1. Complete the connector manifest contract and derive truth labels from the registry.
2. Finish staging queue/transport rehearsal and close any runtime failures.
3. Replace linear-only assumptions with an explicitly modeled execution graph and safe data mapping; keep unsupported branches disabled until semantics and tests exist.
4. Finish the provider-agnostic AI gateway and complete draft/refine/missing-input experience.
5. Audit onboarding, keyboard navigation, WCAG AA and mobile layout against measurable plan targets.
6. Build P6 teams/approvals, P7 observability and API, then P8 differentiators.

## Evidence boundary

GitHub CI is evidence for code/build/unit-test and disposable PostgreSQL behavior only. It is not evidence that a real Supabase project, deployment secret, scheduler service, provider account or customer workflow has been configured successfully.

## Connector capability labels — 2026-10-10

**Accepted on commit `7811db4d5e22ad986cb2a33e846e377249822c07`: GitHub Actions passed typecheck, unit tests, production build, and PostgreSQL queue smoke test.**

- Added a shared capability-label resolver backed by the reviewed connector manifest registry.
- The Step Library and Inspector now distinguish 'User test required', 'Runtime gated', 'Preflight only', and 'Catalog only' for connector-facing steps.
- Labels are based on explicit runtime/verification contracts, not on a provider name or a successful configuration form.
- Added regression coverage for Gmail, chat webhooks, generic HTTP, unsupported catalog-only HubSpot actions, and a core schedule trigger that should not receive a connector badge.
- This is a UI truthfulness improvement, not proof of live provider execution. Catalog-only steps remain unsupported for live execution unless a reviewed manifest and executor path are added.

### Acceptance evidence required

1. CI must pass on the exact head commit (typecheck, unit tests, production build and PostgreSQL queue smoke test).
2. Confirm the Step Library and Inspector render matching labels for the same node.
3. Confirm unsupported app.* and action.* nodes stay visibly marked 'Catalog only'.
4. Continue to keep deployment-gated HTTP and webhook transports disabled for production until staging security checks pass.

## Data-mapping safety boundary — 2026-10-10

**Accepted on commit `f1c769d8a1affe2e2794caef670707bd898fd668`: typecheck, unit tests, production build, and PostgreSQL queue smoke test all passed.**

- The Inspector now clearly labels displayed mapping tokens as design hints, not working runtime bindings.
- Live preflight rejects unresolved {{...}} placeholders in action configuration before any external side effect can occur. This prevents literal template strings from being sent as recipients, message content, or request payload values.
- Added regression tests covering Gmail recipient/subject/body and HTTP JSON payload tokens.
- The live executor still supports only a validated linear chain. Actual upstream-output capture, safe field-path resolution, type-aware interpolation and per-step output persistence remain future work. Do not treat this guard as implementation of data mapping.

### Acceptance evidence required

1. CI passes on the exact commit.
2. Unresolved tokens fail preflight with a clear error and no provider call.
3. Ordinary literal configurations and existing dry-run behavior remain unchanged.
4. The master plan's data-mapping milestone is not complete until output values can be safely produced, mapped, validated, redacted and audited end-to-end.

## Persisted workflow graph validation hardening — 2026-10-10

**Implemented; exact-head CI verification pending.**

- The live execution planner now rejects persisted node configuration objects containing non-string values before connector preflight or step execution. This prevents malformed JSON from reaching string-oriented provider adapters and causing an unhandled runtime exception.
- The planner now rejects duplicate connection IDs as well as duplicate endpoint pairs, dangling endpoints, cycles, branching, multiple triggers and disconnected nodes.
- Added regression tests for nested/non-string configuration values and duplicate connection IDs.
- This does not implement branching or dynamic data mapping. The live execution contract remains a single connected, acyclic chain with one trigger.

### Acceptance evidence required

1. Typecheck, unit tests, production build and PostgreSQL queue smoke test pass on the exact head commit.
2. Malformed persisted flows are rejected before any step intent or provider call.
3. Valid linear flows retain their current ordering and behavior.


## Runtime data-mapping resolver foundation — 2026-10-10

**Resolver and regression tests implemented on commit `51887f75fd221599688dfd529bcb49b2f624f3e3`; exact-head CI passed.** Both CI jobs completed successfully: typecheck, unit tests, production build, and PostgreSQL queue smoke test.

- Added a pure resolver for explicit `{{steps.<node-id>.<field>}}` references.
- It only accepts scalar string/number/boolean outputs, rejects missing fields and malformed tokens, and caps resolved values at 8,000 characters.
- Added tests for multi-token interpolation, missing references, malformed syntax, nested payload rejection, false/zero values, and oversized output.
- This is deliberately only the resolver foundation. It is **not wired into live execution yet**: upstream output contracts, allowlisted connector output capture, persistence/redaction, and pre-side-effect resolution integration remain required before live mapping can be enabled.
- Keep existing unresolved-token rejection in place until the complete runtime path is integrated and verified end-to-end.

### Next integration gate

1. Define connector-specific allowlisted output fields (never persist arbitrary provider bodies or credentials).
2. Extend step results and persistence to carry bounded, redacted structured outputs separately from human-readable status details.
3. Resolve mappings using only successfully completed prior nodes, before the next step's intent/external action; fail closed on absent values.
4. Add tests proving missing mappings stop before provider calls and sensitive values are not persisted in output snapshots.
5. Keep branching, parallel execution, and automatic retry of uncertain external side effects out of scope until their semantics are explicitly modeled.


## Runtime mapping integration — 2026-10-10

**Implemented on the active hardening branch; exact-head CI verification pending.**

- The shared ordered execution engine now resolves explicit `{{steps.<node-id>.<field>}}` references against outputs from earlier steps that completed successfully.
- Missing, malformed, or unsupported mappings fail the step before invoking the executor; the flow halts and the result explains that no external action was attempted.
- The executor now exposes only allowlisted scalar outputs for supported side effects: Gmail acceptance and a validated provider message ID when present, or HTTP status for chat/HTTP actions. It does not expose response bodies as mapping fields.
- Both durable-worker and legacy scheduled-run audit snapshots persist the allowlisted output object separately from the step detail. Existing detail remains bounded; no arbitrary provider response body is added to the output snapshot.
- Added flow-engine regression coverage for successful mapping and missing-output fail-stop behavior.
- Scope remains intentionally linear. Only successful prior nodes can supply outputs; failed steps cannot feed later steps, and no automatic replay semantics were added.

### Remaining acceptance checks

1. Exact-head CI passes typecheck, unit tests, production build and PostgreSQL smoke test.
2. Confirm route persistence serializes only the output fields from reviewed executors.
3. Add provider-adapter integration tests and a deployment staging rehearsal before enabling the durable queue or outbound HTTP transport.
4. Validate that mapping tokens in all supported config fields are resolved before any external request; unsupported token syntax must fail closed.


## Whole-flow mapping contract preflight — 2026-10-10

**Implemented and verified on commit `cc96736240b10cbc1d237f25a04efeaa3f0e1134`.** CI passed for both jobs: typecheck, unit tests, production build, and PostgreSQL queue migration smoke test.

- Every mapping is validated across the full planned linear chain before any executor can run. A broken reference in a later step therefore cannot be discovered only after an earlier step has already caused an external side effect.
- Mapping sources must be earlier nodes and fields must exist in the reviewed connector action's declared output contract.
- Dynamic values are allowed only in reviewed content fields: Gmail subject/body, HTTP request body, and supported chat message content. Recipient addresses, destination URLs, webhook URLs, and other unsupported fields fail closed.
- Malformed tokens, references to trigger/non-output fields, unknown output fields, and non-text configuration values are rejected. The failing node's preflight result is audited as `not_attempted`; no executor is called.
- Added tests for successful declared-field mapping, invalid later-step references, malformed tokens, unknown output fields, and sensitive-field restrictions. CI recorded 108 passing tests after the assertion correction.
- Runtime resolution still checks actual values from successful prior steps and retains the 8,000-character bound. The output contract remains allowlisted; generic HTTP response bodies are never exposed to mappings.
- This is not a production launch approval. Durable queue and outbound HTTP remain gated pending a deployment staging rehearsal, transport/SSRF checks in the target environment, and provider-adapter integration verification.

### Next engineering gate

1. Add explicit regression coverage for output redaction and persistence snapshots, including ensuring provider credentials or arbitrary response bodies can never enter mapped outputs.
2. Test malformed persisted workflows through the actual API entry points, not only the shared engine.
3. Run a staging rehearsal with queue flag and outbound transport disabled first; enable only after reviewed operator-controlled acceptance checks.


## Output allowlisting and pre-enqueue mapping validation — 2026-10-10

**Implemented on the active hardening branch; the latest code CI typecheck, unit tests, and production build passed. Final queue smoke-test result is being checked against the exact current head.**

- Added a shared execution-boundary sanitizer that treats adapter outputs as untrusted, retains only connector-declared fields, validates field-specific formats, and drops undeclared fields such as arbitrary response bodies and access-token fields.
- Sanitization occurs before audit persistence and before outputs are made available to downstream steps. Regression tests assert that sensitive-looking fields and private response payloads do not appear in persisted step objects or downstream mapping values.
- The linear execution planner now performs whole-flow mapping contract validation after determining the actual graph order. Scheduler/worker paths that use the planner reject malformed mappings before queueing or running the workflow; the shared execution engine repeats validation as defense in depth.
- Added planning tests for rejected trigger/non-output references and accepted declared HTTP status mappings, plus engine-level tests for sanitized persistence and downstream mapping.
- Fixed an existing test fixture that had passed connector IDs as configuration values rather than using actual node definition IDs. CI caught this mismatch; the corrected fixture now exercises the intended HTTP output contract.
- The workflow still supports only a linear chain. Branching, arbitrary provider response mapping, and production transport activation remain out of scope until their contracts and staging evidence are complete.

### Next batch

1. Add API-route regression tests for invalid saved workflow payloads and confirm rejection happens before enqueue/intent creation.
2. Review outbound HTTP SSRF protections and deployment-gate behavior against the actual transport implementation.
3. Verify the latest exact-head CI run and keep the durable queue disabled until a staging rehearsal is signed off.


## Audit-data minimization and manual-run parity — 2026-10-10

**Implemented on commit `062305cad656504cd0a169e6518dc9cc7c5a7ed8`; both CI jobs passed on that exact code head.**

- The HTTP transport no longer buffers response-body previews for run details. It enforces the 1 MB response-size limit while consuming the response stream, but persisted execution summaries contain only the status and destination hostname, never remote payload content.
- Added regression tests for generic success/error summaries that must not include response bodies.
- The authenticated manual flow executor now persists sanitized, connector-allowlisted step outputs in its audit snapshot, matching the queue-worker and scheduled execution paths.
- The planner validates mapping contracts before the manual queue/enqueue branch, and the shared execution engine repeats validation and sanitizes outputs before audit persistence and downstream use.
- Verification: typecheck, unit tests, production build, and durable queue migration smoke test all passed on the exact code head. The latest run is [GitHub Actions](https://github.com/Chrishem2003/chrishem-autostudio/actions/runs/38084834085).

### Remaining launch gates

- Run a controlled staging rehearsal with outbound transport and durable queue still disabled first.
- Verify deployment-specific DNS/network behavior and operator-controlled enablement before activating external requests.
- Keep uncertain external side effects in manual review rather than automatic replay.


## Prototype-safe mapping storage — 2026-10-10

**Implemented on commit `75244ff8f00620093fd65d9980f1f69ee737bdf7`; both CI jobs passed on the exact code head.**

- Prior-step output storage and resolved configuration objects now use null-prototype records, avoiding inherited object properties and special-key setter behavior during interpolation.
- Resolver lookups require an own entry for the referenced step ID as well as an own field on the step output.
- Added regression tests for special-looking step IDs and for resolved config objects without inherited prototypes.
- Verification: typecheck, unit tests, production build, and durable queue migration smoke test all passed on the exact code head: [GitHub Actions](https://github.com/Chrishem2003/chrishem-autostudio/actions/runs/38085054808).

### Next batch priority

1. Finish the API-entrypoint and persisted-workflow negative-path review.
2. Add staging checklist assertions for output redaction, queue disabled-by-default, and outbound transport disabled-by-default.
3. Only after those checks, plan the controlled staging rehearsal; do not enable live transport merely because CI is green.

## Persisted-workflow boundary and SSRF range review — 2026-10-10

A shared runtime schema now validates saved workflow JSON at the authenticated manual execution entry point, the scheduled producer, and the durable queue worker. It bounds node/edge counts, IDs, labels, configuration keys and values, and rejects malformed node coordinates before planning. The queue worker now fails malformed persisted workflows as not-attempted rather than trusting a database JSON cast. Graph semantics still pass through the separate linear execution planner.

The outbound IP policy now also rejects additional IPv4 special-use ranges (192.31.196.0/24, 192.52.193.0/24, and 192.175.48.0/24) and the IPv6 documentation prefix 3fff::/20, with regression tests. The request transport remains pinned to a previously validated DNS result and does not automatically follow redirects; remote response bodies are bounded and never stored in run details.

**Acceptance boundary:** these changes need exact-head CI confirmation. They do not constitute a staging deployment, a real provider-side delivery test, or permission to enable queue/outbound feature flags. Keep `AUTOSTUDIO_DURABLE_QUEUE_ENABLED=false` and `AUTOSTUDIO_OUTBOUND_TRANSPORT_READY` unset/false until the staging runbook's gates pass.

## Runtime rollout gates and staging acceptance — 2026-10-10

The durable queue and outbound HTTP transport now share a small fail-closed gate module. Only the exact string `"true"` enables each capability; missing, misspelled, whitespace-padded, uppercase, or cross-wired flags remain disabled. Queue producer checks and the outbound transport call site use these helpers rather than duplicating raw environment comparisons.

Regression tests cover absent defaults, invalid values, independent flags, and the outbound transport's no-request response when readiness is not explicitly enabled. Entry-point review confirms manual execution validates saved JSON and the execution plan before queue enqueue; scheduled execution validates persisted JSON and the plan before enqueue; the queue worker revalidates persisted JSON and the plan before creating a run record or step intent.

**Not yet verified:** no real staging environment, deployed worker authentication, provider sandbox effect, or provider-side idempotency contract has been tested in this repository session. The rollout flags must remain disabled until the runbook's environment-specific checks are completed.


## Latest hardening batch — outbound request preflight

Added regression tests asserting that the server-side HTTP step refuses non-HTTP schemes, embedded URL credentials, unsupported methods, and request bodies larger than 64 KB before DNS resolution or any network attempt. These checks complement the existing default-off transport gate, DNS answer filtering and pinning, redirect avoidance, bounded timeout/response size, and conservative retry policy.

The runbook formatting around acceptance criteria was corrected and its environment boundary now explicitly distinguishes CI preflight tests from staging verification.

### Still required before rollout

- Run the latest CI against the exact branch head and inspect all jobs.
- Add/retain deterministic tests for request timeout, response-size overflow, redirect responses, and outbound transport behavior using a controlled local test server or injected transport seam; do not use public endpoints as a test fixture.
- Add stronger route/entry-point integration tests proving malformed persisted workflows and invalid mappings cannot enqueue jobs, create run records, or invoke providers.
- Verify migration/RPC permissions, worker authentication, duplicate delivery, lease loss, scheduled/manual execution, and one provider-side effect in dedicated staging.
- Keep `AUTOSTUDIO_DURABLE_QUEUE_ENABLED=false` and `AUTOSTUDIO_OUTBOUND_TRANSPORT_READY` unset or false until the staging acceptance gates pass.


## Outbound resilience test batch — 2026-10-11

The server-side HTTP client now has narrow injectable dependency seams for DNS resolution, a single request attempt, and retry waiting. Production behavior continues to use the existing validated-DNS/pinned-address transport; the seams exist so unit tests can deterministically verify policy without contacting public hosts.

Added tests verify:
- Redirect responses are not followed automatically.
- GET timeout failures stop after the configured three-attempt bound.
- POST timeout failures are not automatically retried.
- A response-size guard failure stops immediately rather than retrying a potentially large payload.
- Transient server errors on a safe method can recover and return the final successful status.

These are unit-level policy tests, not proof of real socket-level timeout or streaming-response enforcement. Staging still needs a controlled transport smoke test, and route-level tests are still needed to prove invalid workflow data cannot create queue/run records or invoke a provider.


## Durable audit error redaction — 2026-10-11

Added a shared, bounded sanitizer for error text before the durable worker persists job failures. It redacts authorization headers, common secret assignments, JWT-like tokens, URLs, and email addresses; normalizes control whitespace and caps output at 500 characters. Non-string, empty, or effectively redacted messages fall back to static operator guidance.

The worker applies the sanitizer both to executor-thrown exceptions and returned error strings before passing them to the queue finalization RPC. This reduces accidental credential/PII leakage from provider SDK messages into durable job audit fields. It is defense in depth, not a guarantee that every proprietary secret format is recognized; structured provider error codes and safe internal correlation IDs are preferable to raw provider messages.

Regression tests cover common token/key/URL/email patterns, fallback behavior, whitespace normalization, and output bounds.

### Acceptance checks
1. Exact-head CI must pass typecheck, unit tests, production build and queue database smoke tests.
2. Confirm a thrown provider error is redacted before the finalization RPC receives it.
3. Keep queue and outbound transport gates disabled until controlled staging confirms worker auth, lease fencing, audit recovery, and provider idempotency behavior.


## Persisted workflow boundary expansion — 2026-10-11

Expanded regression coverage for the persisted workflow → execution planner boundary. The tests now explicitly verify that duplicate node IDs and dangling edges are rejected by the planner even when the persisted JSON passes structural parsing, and that overlong workflow/node/edge identifiers and excessive edge counts are rejected before graph planning.

These are pure unit tests; they do not claim to simulate authenticated server-function middleware, Supabase transactions, or provider calls. Route-level integration tests and a controlled staging exercise remain required before promoting this branch to `main`.

## Main-branch promotion policy

The user has explicitly requested that accepted batches land on `main`, so hardening changes are being committed directly there. Keep `AUTOSTUDIO_DURABLE_QUEUE_ENABLED=false` and outbound transport readiness unset/false until the exact deployed staging environment passes the release gates. Each batch must have green exact-head application CI and queue database smoke tests; staging, provider effects, and rollback still require separate evidence. No production-ready claim is made until those checks are complete.


## Durable queue idempotency integrity — 2026-10-11

Reviewed the durable enqueue function and strengthened its duplicate-delivery contract. Replaying the same automation/idempotency key now returns the existing job only when the logical request matches: trigger type, JSON payload, requester, and retry limit must agree. Reusing a key for different intent raises an explicit database error rather than silently returning an unrelated queued job.

The PostgreSQL smoke test now distinguishes a valid same-request replay from a conflicting payload replay. The staging runbook includes the same-key/different-request rejection as an acceptance check. This preserves safe retries while making request-ID collisions and accidental key reuse observable.

The workflow boundary CI failure on the previous head was also traced to a test expectation that contradicted the parser's existing behavior: duplicate node IDs are rejected by the structural parser before reaching the planner. The test now asserts rejection at that earliest boundary, while dangling-edge validation remains covered at the planner boundary.

**Exact-head verification at commit `63e29069ece37178bd1f4c591ad8629cb4da09ca`:** application typecheck, unit tests, production build, and the PostgreSQL migration/idempotency/lease/concurrency smoke test all passed. The subsequent documentation-only commit will receive its own CI run before promotion.

### Remaining rollout boundary

This verifies the SQL migration against the disposable PostgreSQL CI schema, not the user's live Supabase project. Keep the durable queue and outbound transport flags disabled until the staging runbook verifies real worker authentication, manual/scheduled queue flows, audit recovery, and provider-side effect evidence. Do not merge to `main` solely on the basis of CI.

## Shared saved-workflow preflight — 2026-10-11

**Implemented on the active hardening branch; exact-head CI is pending.**

- Added `preparePersistedExecutionPlan` as a shared boundary that parses untrusted saved workflow JSON and validates graph structure plus mapping contracts before returning an executable linear plan.
- The scheduled-run producer and durable queue worker now use this same helper instead of maintaining separate parser/planner sequences. This reduces the chance that one entry point accepts a saved workflow that another entry point rejects.
- Added unit tests for valid plans, malformed persisted JSON, dangling graph connections, and invalid mappings that reference undeclared trigger outputs.
- The supported runtime remains a single linear chain. This change does not enable branching, parallel paths, new connectors, or production side effects.
- The latest exact-head CI run must pass typecheck, unit tests, production build, and the PostgreSQL queue migration smoke test before this batch is considered verified.

### Master-plan status after this batch

The build remains aligned with the plan's reliability-first sequence: execution boundaries, connector contracts, safe mapping, audit output minimization, and queue recovery precede wider connector coverage and production activation. Still outstanding are staging migration/worker/transport rehearsal, the provider-agnostic AI gateway, full natural-language draft/refine UX, accessibility acceptance, teams/approvals, complete run analytics/API, and the P8 differentiators.


## Durable queue attribution and trigger integrity — 2026-10-11

**Implemented on `main`; exact-head CI passed on commit `60fbca8b1093761f7eeac4e34732911b2fd3cc04`.** Both GitHub Actions jobs passed: typecheck, unit tests, production build, and PostgreSQL migration/idempotency/lease/concurrency smoke tests.

- Queue claim parsing now requires a supported persisted trigger type (`manual`, `scheduled`, or `webhook`) and rejects unknown values before execution.
- The worker records the run trigger from the validated queue row rather than guessing from the payload. Scheduled jobs map to the run-log value `schedule`; manual and webhook labels remain distinct.
- Added a database trigger that rejects a non-null `requested_by` value unless that user owns the target automation. System-triggered jobs may use a null requester. This intentionally reflects the current owner-only authorization model; workspace/team membership has not yet been implemented.
- Added disposable PostgreSQL regression coverage for forged requester attribution and applied the ownership migration in CI.

### Remaining acceptance boundary

1. Apply and verify the new migration against staging before queue activation.
2. Add explicit team membership/role authorization before allowing shared-workspace users to enqueue jobs on another owner's automation.
3. Add route-level authorization tests and verify authenticated/manual, scheduled, and webhook producers supply the intended requester and trigger metadata.
4. Keep queue and outbound transport disabled until controlled staging validates worker authentication, provider effects, lease recovery, and rollback.


## Scheduled execution queue boundary — 2026-10-11

**Implemented on `main`; exact-head CI is running for this batch.**

- Replaced the scheduled cron endpoint's inline step/provider execution with a producer-only flow: authenticate cron, fail closed while the durable queue flag is disabled, validate the persisted workflow and mapping plan, and enqueue a `scheduled` job.
- The scheduled producer no longer calls the outbound HTTP/chat adapters or writes run/step logs itself. The protected queue worker is the only path that executes queued scheduled work and repeats persisted-workflow and live-capability checks.
- Added a matching durable-queue feature-gate check to the worker endpoint itself. Directly calling the worker while rollout is disabled returns HTTP 503 instead of claiming jobs.
- Added stable schedule-generation idempotency keys based on automation ID, cadence, and the previous `last_run_at` marker. Concurrent/repeated cron invocations for the same generation reuse the key; advancing the marker opens the next generation without incorrectly collapsing two valid hourly occurrences into one UTC hour.
- Made the scheduled payload deterministic across retries by omitting invocation-specific timestamps. If enqueue fails, the scheduler does not advance `last_run_at`; if marker persistence fails after enqueue, the same generation key allows a safe replay.
- Added unit coverage for same-generation stability, new-generation boundaries, identity/cadence separation, and invalid inputs.

### Acceptance boundary

- CI must pass on the exact latest `main` SHA, including typecheck, tests, production build, and database queue smoke tests.
- This does not authorize rollout: `AUTOSTUDIO_DURABLE_QUEUE_ENABLED` and `AUTOSTUDIO_OUTBOUND_TRANSPORT_READY` must remain disabled until staging verifies cron auth, migrations, worker fencing/recovery, and provider-side effects.
- Team/workspace roles, authenticated manual-entry route integration tests, and a real staging rehearsal remain open.


## Manual live-execution rollout fail-closed — 2026-10-11

- Removed the unsafe fallback that could execute a manual live flow inline when `AUTOSTUDIO_DURABLE_QUEUE_ENABLED` was disabled.
- Manual live runs now stop with an explicit no-side-effect message until the durable queue is enabled; authenticated dry-run previews remain available.
- Centralized this decision in `src/lib/live-execution-policy.ts` and added unit tests for enabled live runs, disabled live runs, and dry-run behavior.
- CI acceptance is tied to the exact latest `main` SHA. This hardening intentionally reduces availability until staging proves the queue worker is ready; it does not enable the feature flag or claim production readiness.

## Legacy direct provider endpoint closure — 2026-10-11

- CI exposed unreachable inline-live branches after the durable queue fail-closed policy; those obsolete inline lock/recovery branches were removed. Exact-head typecheck, unit tests and production build passed at commit `b6041c8879f841234c38821f5521d3fec6bea305`; queue SQL smoke test also passed.
- A follow-up execution-path review found the Studio UI still called legacy single-step web/Gmail server functions directly, outside the durable queue. That path could bypass queue idempotency, worker leases, and recovery even when the queue rollout flag changed.
- Legacy direct web and Gmail send handlers now fail closed with an explicit “no external action was taken” error. This is intentionally conservative: provider sends remain unavailable through those legacy endpoints until the UI routes live runs through `executeAutomationFlow` and the durable queue. Gmail connection setup/status functions remain available.
- Added a unit test for the direct-execution policy. This batch is not considered verified until CI passes at its exact latest `main` SHA.

## Studio live-run queue integration — 2026-10-11

- Removed browser-side step-by-step Gmail and web provider calls from the Studio run path. “Test run” now only simulates and records dry-run previews; it does not call provider APIs.
- The Studio's Live/Paused control now persists the workflow and status through the authenticated cloud save operation. Activating a flow explicitly saves its latest canvas version as live; pausing persists paused status.
- Live runs now call the authenticated `executeAutomationFlow` server function and submit a request UUID to the durable queue path. The browser reports the returned queue receipt rather than claiming that provider work has completed.
- The request UUID is retained in component memory if enqueue returns an error, allowing a retry in the same open Studio session to reuse the idempotency key when the enqueue outcome may be uncertain. A confirmed queue receipt clears it.
- Legacy single-step web and Gmail send endpoints remain fail-closed, preventing stale clients from bypassing the durable queue.
- CI previously found and exposed strict TypeScript narrowing errors in the now-blocked Gmail handler; that handler was simplified to retain the guard without unreachable provider code. The current exact-head CI result must be checked before this batch is marked verified.
- Remaining deployment boundary: live run queueing will return a safe error while `AUTOSTUDIO_DURABLE_QUEUE_ENABLED` is disabled. Provider execution must not be enabled until queue worker, auth, lease/recovery, and staging side effects have been rehearsed.

## Cloud owner-scope hardening — 2026-10-11

- Audited authenticated cloud server functions and added explicit `user_id = context.userId` ownership predicates for automation updates/deletes/status changes, version restore and reads, run creation/history, and integration listing/verification/disconnection.
- Run history is now restricted to automation IDs owned by the authenticated user; an account with no automations receives an empty history rather than an unfiltered query.
- Version restore checks ownership before reading the snapshot and refuses to proceed if the owned automation no longer exists.
- These checks provide defense in depth alongside Supabase row-level security. This is not a substitute for reviewing the database RLS policies themselves.
- CI must pass at the exact latest `main` SHA before this batch is considered verified.



## Queue replay and expired-worker regression coverage — 2026-10-11

The PostgreSQL smoke test now checks additional adversarial delivery cases:

- Reusing an idempotency key with a different payload, trigger type, or retry budget must fail rather than return the original job as if the request matched.
- Once an expired lease is recovered into `needs_review`, the old worker token cannot renew the lease or finalize the job.
- Existing checks continue to cover duplicate same-intent enqueue, forged requester attribution, stale tokens, retry exhaustion, and restricted worker RPC grants.

These are database-level regression checks, not a substitute for staging rehearsal. The next acceptance gate is the exact-head CI run, followed by a deployed staging test of worker interruption and provider-side effects. The durable queue must remain disabled for production until that rehearsal passes.

## Client-owned live audit closure — 2026-10-11

- Closed a legacy audit-integrity gap in the authenticated `recordRun` server function: client-submitted records are now restricted to dry-run previews. A client can no longer submit an arbitrary `isDryRun: false` payload and manufacture a successful live-run history entry or influence the automation health score through that endpoint.
- Live run/step audit records remain owned by the durable server-side queue worker. The restriction is enforced through a small tested policy helper, and regression tests cover both permitted dry-run records and rejected client-submitted live records.
- Hardened ownership lookup error handling for version reads/restores, run recording, and integration disconnection. Integration-triggered automation pauses now explicitly retain the authenticated owner predicate and report persistence failure rather than silently returning a successful disconnect response when pausing fails.

**Acceptance boundary:** exact-head CI must pass. This is server-side policy and unit-test coverage; it does not replace RLS review or authenticated integration tests against staging. Keep durable queue and outbound transport flags disabled until the staging acceptance gates pass.

## Recursive run-output minimization — 2026-10-11

- Replaced the legacy shallow output redactor on client-submitted dry-run records with a recursive sanitizer. Secret-like keys are redacted at any nesting level; bearer credentials, URLs and email addresses in strings are masked; strings, object/array breadth, and nesting depth are bounded before persistence.
- Added deterministic tests for nested headers/tokens, embedded credentials and PII, collection/depth limits, string truncation, and unsupported runtime values.
- This reduces accidental exposure in stored run-step snapshots but is not a substitute for data minimization at each connector. New connectors should return explicit allowlisted output fields rather than raw provider payloads.

**Acceptance boundary:** exact-head CI must pass. This sanitizer is a defense-in-depth layer and does not prove every proprietary secret format is recognized.

## Hard-crash run-history reconciliation — 2026-10-11

- Added a nullable unique linkage from each durable execution job to the run-history row it creates. The worker now writes the queue job ID when it persists a live run, allowing database-level recovery to find the exact run even if the worker process disappears without entering its error handler.
- Added a database trigger that fires when a running queue job is moved to `needs_review` after lease expiry. Any linked run still marked `running` is closed as failed with a bounded recovery summary, and linked in-flight step rows are closed as failed with `outcome_state = uncertain` and an explicit instruction to verify external effects. Already-terminal run summaries are not overwritten.
- Extended the disposable CI database schema and smoke test to simulate a hard crash after run/step intent persistence, expire the queue lease, and assert that both run and step audit records reconcile correctly. CI applies the new migration before running the smoke test.

**Safety boundary:** expired jobs remain `needs_review`; reconciliation does not replay provider actions or imply that an external effect did not happen. The database smoke test verifies this recovery path locally in CI, but staging verification is still required before enabling the durable queue or outbound transport.

## Worker-side audit payload minimization — 2026-10-11

- Applied the shared recursive output sanitizer to durable worker step snapshots, including step detail and connector outputs, rather than only sanitizing the legacy client dry-run path. Failure detail is also passed through the execution-error sanitizer before storage.
- Expanded string redaction to cover credential assignments (for example `api_key=` and `client_secret:`), JWT-like tokens, and Basic/Bearer authorization values, in addition to URLs and email addresses. Added regression coverage for credentials embedded in otherwise ordinary strings.

**Acceptance boundary:** CI must pass at the exact commit. Redaction remains defense in depth; connector implementations should still emit allowlisted, minimal outputs instead of raw provider payloads.


## Latest verified reliability batch — 2026-10-11

- Commit `cd0b6b905fa19363c7128bf7960c7d6d61c2fa48` passed both CI jobs: application typecheck/unit tests/production build and PostgreSQL 16 queue migration/concurrency smoke tests.
- Added worker regression tests proving a confirmed provider action is not repeated in-process when queue finalization is rejected or its transport fails. The result is reported as `finalization_rejected`; eventual lease expiry and the reconciliation migration are expected to mark the linked run for review.
- Added staging-runbook checks for finalization failure and stale-worker fencing.
- The SQL smoke test already covers duplicate idempotent enqueue, conflicting payload/trigger/retry-budget reuse, stale heartbeat/finalization, expired-lease reconciliation, preservation of terminal run outcomes, and dead-letter behavior.

## Next batch and master-plan alignment

The next repository batch strengthens the shared persisted-workflow execution boundary with negative-path regression tests for branching graphs, duplicate step IDs, and disconnected cycles. This supports P2's reliability-first rule: unsupported graph semantics must be rejected before enqueueing or executing external side effects.

Still not complete: full graph execution (branches/parallel paths), provider-agnostic AI gateway and conversational refinement, additional genuinely live connectors, workspace roles/approvals, measured accessibility/onboarding acceptance, full operational analytics/API, Autopilot, Watch Mode, and rewind simulation. Production rollout remains blocked on staging Supabase, protected cron, deployed transport, and real sandbox-provider verification. Green CI is repository-level evidence only.


## Persisted workflow resource-boundary hardening — 2026-10-11

- Added a 512 KiB UTF-8 serialized-size ceiling before persisted workflow schema validation or graph planning. Node, edge, identifier and individual configuration bounds remain in place; the total ceiling also constrains aggregate configuration and passthrough metadata.
- The boundary fails closed for cyclic objects, BigInt, and other values that cannot be represented as JSON instead of allowing serialization exceptions to escape.
- Added regression tests for oversized metadata, aggregate configuration payloads, and non-JSON runtime values. This protects the shared workflow parser used by execution paths from disproportionately large persisted payloads.
- Master-plan alignment: this is P0/P2 execution-boundary hardening, not graph feature completion. Linear-chain-only execution remains intentional; branch and parallel semantics are still rejected. CI success will establish repository-level coverage only; staging checks remain required.


## Local field-mapping node — 2026-10-11

- Implemented `logic.map` as a deterministic server-side transformation in the shared step executor. It parses `field_name = value` lines after the shared prior-step token resolver has run, and emits a JSON string plus a field count for downstream mapping.
- Added fail-closed validation for duplicate/invalid keys, malformed lines, empty mappings, more than 50 fields, values over 2,000 characters, and serialized output over 8 KB. The output sanitizer has a dedicated allowlist for this local node; arbitrary fields are not persisted or exposed to later steps.
- This is a real local capability, not a new third-party connector. It does not make branching, loops, or currently unsupported catalog actions executable. Live provider transport and durable queue flags remain gated pending staging acceptance.


## Deterministic local filter node — 2026-10-11

- Implemented a real `logic.filter` evaluator with a constrained grammar (text equality/inequality, case-insensitive contains/not-contains, finite numeric comparisons, and empty checks). It does not use `eval` and enforces a 2,000-character condition limit.
- Filter outcomes are allowlisted as a single boolean `passed` output. In the current linear executor, a false result cleanly stops later steps without marking the run failed; branching remains unsupported and is not implied by this behavior.
- Added evaluator and flow-engine regression coverage for comparisons, unsupported expressions, output references, and short-circuit behavior.
