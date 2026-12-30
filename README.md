# Chrishem AutoStudio

**The governed automation operating system for people and businesses.**

AutoStudio is being developed to help individuals and organizations design, connect, operate, observe, and improve the work that moves their business forward. The ambition is larger than a visual workflow builder: one governed system for deterministic automations, AI-assisted decisions, human approvals, business outcomes, and trusted execution across connected tools.

> **Product status:** Active development. This repository is not yet a production-readiness or compliance claim. Hosted staging acceptance for the P0 durable-execution and audit-integrity work remains open. Do not enable production execution or outbound transports based only on repository CI.

## Product direction

AutoStudio is being designed around five connected capabilities:

1. **Design** — describe a business outcome in natural language, generate a typed workflow proposal, inspect every step, and edit it visually or in code.
2. **Prove** — validate permissions, data contracts, dependencies, policy, estimated cost, and failure paths before publication. Simulate representative inputs without touching live systems.
3. **Operate** — execute approved workflows with durable state, bounded retries, idempotency, concurrency controls, recovery, and human intervention when outcomes are uncertain.
4. **Understand** — provide a traceable history of actions, data lineage, cost, latency, failures, ownership, and measurable business impact.
5. **Improve** — detect drift, recommend safe optimizations, compare workflow versions, and let owners approve changes before they reach production.

## What should make AutoStudio different

The long-term differentiation is not the raw number of integrations. It is the combination of:

- **Business-outcome automation:** workflows are connected to measurable outcomes such as hours saved, orders fulfilled, invoices reconciled, or support cases resolved.
- **A workflow digital twin:** a safe simulation layer for testing changes, forecasting costs, exploring failure scenarios, and comparing versions before production.
- **Policy-aware autonomy:** each action has an explicit permission, risk tier, budget, data boundary, and approval rule. AI can recommend and prepare; consequential actions remain governed.
- **A portable automation supply chain:** versioned, signed, testable workflow packages with declared dependencies, permissions, costs, and compatibility.
- **Local-first and regional operations:** optional customer-controlled execution, data-residency choices, and practical workflows for African businesses, including mobile-money reconciliation and low-bandwidth operations.
- **An automation value ledger:** connect each run to operating cost, customer value, savings, and margin so customers and AutoStudio can see whether automation is economically worthwhile.

These are product goals, not claims that every capability is implemented today. See the strategy and competitive research documents below.

## Repository status and safe development

- Current P0 execution hardening: [PR #7](https://github.com/Chrishem2003/chrishem-autostudio/pull/7).
- P0 hosted staging acceptance record: [docs/P0_STAGING_ACCEPTANCE_RECORD.md](docs/P0_STAGING_ACCEPTANCE_RECORD.md).
- Product strategy: [docs/COMPANY_PRODUCT_STRATEGY.md](docs/COMPANY_PRODUCT_STRATEGY.md).
- Competitive intelligence: [docs/COMPETITIVE_INTELLIGENCE.md](docs/COMPETITIVE_INTELLIGENCE.md).
- Engineering gap register: [docs/ENGINEERING_GAP_REGISTER.md](docs/ENGINEERING_GAP_REGISTER.md).

Development principles:

- Staging-first; production data and resources are protected.
- No destructive migrations, paid infrastructure, or production rollout without explicit review and approval.
- Never commit secrets. Use environment templates containing names and safe placeholders only.
- Never treat a generated plan, mock connector, or UI status as proof of a real provider action.
- Every consequential action needs authorization, audit evidence, idempotency strategy, and a clear failure/recovery path.
- Keep deterministic execution separate from model reasoning. Models propose structured plans; trusted code validates and executes them.

## Development

Requirements: Node.js and a package manager compatible with the lockfile; Bun is used by the current test script.

```sh
git clone https://github.com/Chrishem2003/chrishem-autostudio.git
cd chrishem-autostudio
npm install
npm run dev
```

Quality scripts:

```sh
npm run typecheck
npm run test
npm run lint
npm run build
```

Run the checks before proposing a change. Review the relevant workflow, migration, and staging runbooks before changing execution or provider behavior.

## Commercial model under development

The planned business model combines tiered subscriptions, usage-based execution credits, team and governance upgrades, premium industry workflow packs, and marketplace revenue share. Pricing and credit economics must be validated against actual infrastructure and provider costs before launch. Customer spend must be reserved before expensive work, settled against actual usage, and reconciled without duplicate charges.

## Important

AutoStudio is not represented as certified, fully autonomous, or production-ready. Capabilities become launchable only after implementation, automated tests, isolated hosted staging acceptance, security review, and operational evidence.
