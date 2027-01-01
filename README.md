# Chrishem AutoStudio

Chrishem AutoStudio is a visual automation workspace for designing, connecting, and operating workflows across business tools.

## Requirements

- Bun 1.2.22 or compatible
- Node.js 22 or newer for the runtime and tooling

## Local development

```sh
bun install --frozen-lockfile
bun run dev
```

## Quality checks

```sh
bun run typecheck
bun run test
bun run build
```

## Render build

Use the following build command:

```sh
bun install --frozen-lockfile && bun run build
```

Configure the required Supabase environment variables in the deployment environment. Do not commit production credentials to the repository.
