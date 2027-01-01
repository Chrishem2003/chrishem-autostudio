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

Configure Supabase using `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. For native AI features, configure `OPENAI_API_KEY` (optionally override the model with `AUTOSTUDIO_AI_MODEL`). For Gmail's native OAuth flow, configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_OAUTH_STATE_SECRET`, and `APP_USER_CONNECTION_KEY_SECRET`; register `/oauth/gmail/return` as an authorized redirect URI in Google Cloud and enable the Gmail API. Configure the cron worker with `AUTOSTUDIO_CRON_SECRET` (and optionally `AUTOSTUDIO_CRON_SECRET_PREVIOUS` during rotation). Set `DATABASE_URL` when running Drizzle migration commands. Supply all values through the deployment environment or an ignored local `.env` file. Never commit production credentials.
