# Dispatch

An AI refunds agent with a dashboard, approval limits, and transactional email and Slack outboxes. Stripe runs in test mode only.

## Run everything

Install Docker Compose and fill in `.env` using `.env.example`. Keep `WEB_ORIGIN=http://localhost:3000` for this local setup. Never commit `.env`.

```sh
docker compose up --build
```

Compose waits for Postgres, runs migrations once, then starts the API, worker, web app and Mailpit. In another terminal, create demo data:

```sh
docker compose run --rm api pnpm db:seed:prod
```

Open http://localhost:3000 and Mailpit at http://localhost:8025. All published ports bind to localhost. Compose sets `NODE_ENV=development` for the backend for local HTTP sessions and demo seeding; the web uses `NODE_ENV=production`. A production deployment must set `NODE_ENV=production` for the backend too. This Compose setup is for local use. The backend entrypoint builds service-local database URLs and safely encodes credentials.

The worker runs reconciliation, approved payouts, email delivery and Slack delivery in order every 30 seconds. A Postgres advisory lock permits only one worker tick across processes. Each job can fail independently. SIGTERM/SIGINT waits for the current tick and releases its connection before closing the pool. Compose allows five minutes for shutdown; a forced kill can interrupt a slow tick. Refund idempotency and outbox dedupe rules still apply.

For a worker outside Docker, run `pnpm build:server` then `pnpm worker:start`. `pnpm db:up` starts only Postgres and Mailpit.

Images never include `.env`, holdout data, Git history or host dependencies. The backend runs compiled JavaScript with production dependencies; the web uses Next.js standalone output. Both run as a non-root user. Google fonts are fetched during the web build, so building requires network access. The dashboard shows no hidden-set summary in Docker because holdout artifacts are excluded.
