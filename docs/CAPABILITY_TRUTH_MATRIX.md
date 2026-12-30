# Connector capability truth matrix

This document records what the current source code can substantiate. It is deliberately stricter than the visual integration catalogue: a listed app, generated node, or configuration form is not proof of a working connector.

## Current reviewed execution contracts

| Connector/action family | Source contract | Current truthful status | Important boundary |
|---|---|---|---|
| Gmail send | `google_mail` / `gmail.send_email` | User verification required | OAuth alone is insufficient; a user-initiated test send and current verification are required. |
| Chat incoming webhooks | `chat_webhooks` / `chat.post_message` | Deployment gated | Configuration preflight is not delivery verification; outbound transport smoke testing remains required. |
| Generic HTTP / outgoing webhook | `http_request` / `http.request` | Deployment gated | SSRF controls, pinned public destination, disabled redirects, bounded transport and deployed smoke testing are required. |

## Catalogue-only status

Every other catalogue action without a reviewed action contract must be presented as **Catalog only**. Do not imply that OAuth, API-key setup, provider triggers, writes, or reads exist merely because an app appears in `src/lib/integrations.ts` or has generated node definitions.

The inventory is generated from:
- `src/lib/automation-catalog.ts` — available node definitions.
- `src/lib/connector-manifests.ts` — reviewed action contracts and verification/runtime gates.

The exported `getActionCapabilityInventory()` generates machine-readable metadata for admin/product surfaces and is covered by tests. It contains no user connection values, credentials, or provider response bodies.

## Release interpretation

- `user-verification-required` means the implementation exists but requires a user-controlled verification event before use.
- `deployment-gated` means code-level support is not enough; the hosted runtime gate and deployment smoke test still control execution.
- `catalog-only` means there is no reviewed live action contract. The UI must not present it as connected, verified, or executable.

This matrix is not a hosted staging acceptance report, a provider certification, or proof that a deployment has passed its smoke tests. Update the source manifest and its tests before changing any status.

## Outbound data boundary and reversal semantics

Every reviewed action contract also declares:

- **Data exposure**: whether workflow content is sent to an external recipient or request data is sent to a user-selected destination.
- **Reversibility**: whether AutoStudio can reverse the action (currently it cannot) or whether reversal depends on the destination provider.

These are explicit risk disclosures, not automatic data-loss prevention or rollback guarantees. Before enabling external actions, customers should verify the recipient, payload, destination, and provider-side reversal options. The UI must never imply that a sent email or chat message can be recalled by AutoStudio.
