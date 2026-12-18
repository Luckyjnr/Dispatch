# Dispatch

An AI refunds agent with a dashboard, approval limits, and transactional email and Slack outboxes. Stripe runs in test mode only.

Public demo: https://dispatchrefunds.tech. See [production setup](docs/deploy.md).

## Run everything

Install Docker Compose and fill in `.env` using `.env.example`. Keep `WEB_ORIGIN=http://localhost:3000` for this local setup. Never commit `.env`.

```sh
docker compose up --build
```

Compose waits for Postgres, runs migrations once, then starts the API, worker, web app and Mailpit. In another terminal, create demo data:

```sh
docker compose run --rm api pnpm demo:reset:prod
```

Open http://localhost:3000 and Mailpit at http://localhost:8025. All published ports bind to localhost. Compose sets `NODE_ENV=development` for the backend for local HTTP sessions and demo seeding; the web uses `NODE_ENV=production`. A production deployment must set `NODE_ENV=production` for the backend too. This Compose setup is for local use. The backend entrypoint builds service-local database URLs and safely encodes credentials.

The worker runs reconciliation, approved payouts, email delivery and Slack delivery in order every 30 seconds. A Postgres advisory lock permits only one worker tick across processes. Each job can fail independently. SIGTERM/SIGINT waits for the current tick and releases its connection before closing the pool. Compose allows five minutes for shutdown; a forced kill can interrupt a slow tick. Refund idempotency and outbox dedupe rules still apply.

For a worker outside Docker, run `pnpm build:server` then `pnpm worker:start`. `pnpm db:up` starts only Postgres and Mailpit.

Images never include `.env`, holdout data, Git history or host dependencies. The backend runs compiled JavaScript with production dependencies; the web uses Next.js standalone output. Both run as a non-root user. Google fonts are fetched during the web build, so building requires network access. The dashboard shows no hidden-set summary in Docker because holdout artifacts are excluded.

## LLM providers and spend

`LLM_PROVIDER=groq` keeps the existing OpenAI-compatible configuration. For Anthropic, set `LLM_PROVIDER=anthropic` and enter `ANTHROPIC_API_KEY` in `.env`; Groq credentials are not needed for that path. `ANTHROPIC_MODEL` defaults to `claude-haiku-5-5`. Newer Anthropic models reject a temperature setting, so it is omitted; Groq keeps temperature zero. Anthropic uses native tools with thinking disabled, a 1,024-token output limit and at most three HTTP attempts. Rate-limit/overload retries respect `retry-after` up to `LLM_MAX_RETRY_WAIT_SECONDS` (default 60).

Prices are in `src/llm/cost.ts`, in integer micro-USD. `llm_calls` is the billing ledger. Both providers insert one row immediately after each response, including output that later fails validation. Prices use the requested model; a different returned model name is logged once without response text. Agent-run totals remain available for the UI. `LLM_DAILY_BUDGET_CENTS` defaults to 50; calls stop once ledger spend for the Lagos day reaches the limit. An in-flight call can cross that limit, and concurrent calls already admitted can finish. Unknown paid models are refused until a price is added. Provider errors without usage cannot supply an exact charge, so these totals are estimates, not a replacement for the provider's billing limits.

`eval:agent`, `eval:extract` and `eval:testset` accept `--provider groq|anthropic` and `--model <id>`. Saved results read token and cost totals from their own ledger call IDs and include provider, model, cost in micro-USD, and `temperatureSet` plus the temperature value (null for Anthropic). Overrides apply only to that invocation. No provider credentials are passed to the web container.

Demo reseeding preserves the billing ledger and clears links to deleted agent runs. Test cleanup clears the isolated test ledger between tests.

Before running an eval, run `pnpm llm:check`. It makes one structured extraction attempt on a fixed sample and one harmless tool-call attempt using the configured provider, with all provider/SDK retries disabled. It validates both responses in code, executes no agent tool, and prints only pass/fail diagnostics, HTTP status, token counts and cost. These calls use the normal billing ledger and daily budget. Fix any failure before starting an eval; the check is never run automatically by tests.

Evaluations (`eval:agent`, `eval:extract`, `eval:testset`) and `llm:check` use `EVAL_DATABASE_URL` exclusively, run its migrations, and refuse the app database. It defaults to the same server and credentials as `DATABASE_URL`, with database `dispatch_eval`. The API and worker retain their app connection. The Postgres init script creates the eval database on a fresh volume; for an existing volume, create it once with `docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "CREATE DATABASE dispatch_eval;"'`. Never reset the app volume to create an eval database.

`demo:setup:prod` migrates and seeds the app database, then syncs Stripe test payments using compiled JavaScript. It is for the local development Compose environment; production seeding remains refused.

## Reset the demo

Set `ADMIN_DISPLAY_NAME="Noah L."` in `.env` (it defaults to `Admin`). With Compose and its worker running:

```sh
docker compose run --rm api pnpm demo:reset:prod
```

This compiled-JavaScript command migrates, seeds the same complaint IDs over the last seven days, creates fresh Stripe test payments (so repeated resets can pay again), and runs the agent at a one-second pace for Anthropic or a 15-second pace for Groq. It makes real test-mode Stripe and configured LLM calls; email and Slack stay in their outboxes for the worker to deliver. The viewer login is `demo@dispatch.local` / `dispatch-demo` and cannot change refunds or settings. Only an admin's own account menu shows their full staff email address.

Use this in the demo environment with `NODE_ENV=development`; seeding is still refused when `NODE_ENV=production`. Billing history survives resets. Demo resets restore `APPROVAL_THRESHOLD_CENTS` and record a settings change by "Demo reset". Regular seeding keeps the saved limit; `demo:prepare --skip-seed` also leaves it alone.

## Use Dispatch from Claude or Cursor

Build the local server and apply its migration first:

```sh
pnpm db:migrate
pnpm build:server
```

Add this configuration to Claude Desktop's Developer settings (Edit Config), or
Cursor's `.cursor/mcp.json`. Replace the absolute path with your checkout's path.
No `env` entries are needed: the server finds the repository and loads its `.env`.

```json
{
  "mcpServers": {
    "refunds-agent": {
      "command": "node",
      "args": ["/absolute/path/to/Dispatch/dist/src/mcp/server.js"]
    }
  }
}
```

Don't use a name containing 'dispatch'. Claude Desktop reserves it and won't load the server in Cowork or Code sessions.

Restart the client after editing its configuration. Dispatch uses stdio locally;
stdout carries only MCP messages and diagnostic logs go to stderr. It always uses
`DATABASE_URL`, never the evaluation database. Keep this configuration local to a
trusted client: it grants access to case messages and can run the agent.

The four tools list cases, read a case, list waiting approvals, and run Dispatch's
agent on a case that has never been handled. Customer messages are marked as
untrusted data. Outputs omit email addresses. Running the agent uses the normal
budget and guardrails and can reserve a refund; approval and payment tools are
not exposed. A person approves waiting refunds in Dispatch.

To inspect the protocol from the repository directory:

```sh
pnpm dlx @modelcontextprotocol/inspector@2.13.0 node "/absolute/path/to/Dispatch/dist/src/mcp/server.js"
```

Connect in the Inspector and list the tools, then try `list_cases` or `get_case`.
Only use `run_agent` when you intend to process a fresh case with your configured
LLM. `pnpm mcp` also starts the built stdio server directly.
