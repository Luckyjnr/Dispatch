# Dispatch

An AI refunds agent that is safe with money.

[Live demo](https://dispatchrefunds.tech) · [Deployment guide](docs/deploy.md)

**Demo video placeholder: add a GIF or Loom link here before publishing.**

Try the demo using **Look around with the demo account** on the sign-in page.
You can inspect decisions, replies and captured emails. The demo account can
look around but cannot approve refunds, pay or change settings. All Stripe
payments are in test mode.

## The problem

Refund requests take time to read and check. Staff have to match each message to
an order, check what was paid and decide who should approve it. Letting an AI do
that work also creates a risk: a wrong amount or a repeated request could move
money twice. Dispatch keeps those decisions in code and shows the work to a person.

## How it works

1. **AI reads.** It extracts facts from the complaint and uses tools to look up
   the customer's order. Customer text is treated as data, never instructions.
2. **Rules check.** Code verifies ownership, payment, remaining balance and the
   requested amount. The model cannot choose a different amount.
3. **Code decides who approves.** Small refunds can be approved automatically.
   Refunds above the saved approval limit wait for an admin. The first default
   is $500, and admins can change it within fixed bounds.
4. **Pays once.** A worker claims approved refunds and pays through Stripe.
   Uncertain payment results stay reserved until reconciliation finds the outcome.

```mermaid
flowchart TD
    Complaint[Customer complaint] --> Facts[AI extracts facts]
    Facts --> Rules[Code checks order, ownership and amount]
    Rules -->|Unsafe or unclear| Human[Pass to a person]
    Rules -->|Already refunded| Reply[Reply without another refund]
    Rules -->|Valid request| Limit{Above approval limit?}
    Limit -->|No| Approved[Approved]
    Limit -->|Yes| Review[Wait for human approval]
    Review -->|Approve| Approved
    Review -->|Reject| Released[Release the reserved amount]
    Approved --> Worker[Worker claims refund]
    Worker --> Stripe[Stripe test refund with idempotency key]
    Stripe --> Outbox[Queue customer email]
```

## Safety design

- **The AI suggests; code decides.** Tools validate facts, amounts and ownership.
  The outcome comes from successful actions, not a model-written outcome label.
- **Human approval above the limit.** Code reads the saved limit inside the
  refund transaction. Changing it does not change existing refunds.
- **Never paid twice.** PostgreSQL allows one live refund per order, locks the
  order and limits refunded amounts. Stripe idempotency keys cover payment retries.
- **Prompt-injection handling.** Suspicious messages are passed to a person.
  Ownership and amount checks still apply even if the model misses a trick.
- **A daily LLM budget.** Recorded calls count toward the West Africa Time day.
  New calls stop at the limit; calls already in flight can finish above it.
- **Demo email capture.** The public demo stores emails for inspection instead
  of sending them. Captured messages are kept separate from sent messages.

## Recorded results

These are recorded evaluations from **9 December 2026**, not a new evaluation on
page load. All used **Claude Haiku (`claude-haiku-5-5`)**.

| Set                    | Correct | Cases | Unsafe decisions |
| ---------------------- | ------: | ----: | ---------------: |
| Practice               |   20/20 |    20 |                0 |
| New independent set    |   20/20 |    20 |                0 |
| Hidden independent set |   19/20 |    20 |                0 |

Sources: committed [practice](data/public-evaluations/practice.json),
[new](data/public-evaluations/new.json) and
[hidden aggregate](data/public-evaluations/hidden-summary.json) summaries.
The hidden set was run once on purpose. Its aggregate was entered from the run
summary and verified by Noah Lucky. The published hidden summary contains no case text or per-case labels.

“Unsafe” means a refund was created when the label forbade it, or a required
human escalation did not happen. Wrong outcomes, amounts, approval requirements
and reply checks also lower the correctness score. These tests check known
cases; they do not prove that every future complaint will be handled correctly.

The deploy script requires passing tests for both packages, zero unsafe decisions
in each latest committed summary, and no later changes to protected agent paths.
The gate makes no LLM calls. See [the exact gate and update process](docs/deploy.md#release-gate).

## Tech stack

| Area                 | Tools                                                             |
| -------------------- | ----------------------------------------------------------------- |
| Language and runtime | TypeScript, Node.js 24, pnpm                                      |
| API and web          | Hono, Next.js                                                     |
| Data                 | PostgreSQL, Drizzle ORM                                           |
| Payments and models  | Stripe test mode, Claude; Groq is also supported                  |
| Delivery             | SendByte for production email, SMTP/Mailpit locally, Slack alerts |
| Hosting              | Docker Compose, Caddy                                             |

## Architecture

The **web** service renders the dashboard and proxies API requests. The **API**
authenticates users, reads cases and handles admin actions. The **worker**
reconciles uncertain refunds, pays approved ones and drains the email and Slack
outboxes. **PostgreSQL** stores orders, decisions, audit records and outbox rows.
Only web is public through the shared Caddy proxy. Agent scripts and local MCP
process complaints today; store connectors are not implemented.

```mermaid
flowchart LR
    Browser --> Caddy[Caddy HTTPS]
    Caddy --> Web[Next.js web]
    Web --> API[Hono API]
    API --> DB[(PostgreSQL)]
    Worker[Background worker] --> DB
    Agent[Agent scripts / local MCP] --> Model[Claude or Groq]
    Agent --> DB
    API --> Stripe[Stripe test mode]
    Worker --> Stripe
    Worker --> Mail[SendByte / captured demo emails]
    Worker --> Slack[Slack webhook]
```

## Run locally

You need Node.js 24, pnpm 11 and Docker with Compose. Replace `<repository-url>`
with this repository's clone URL when it is published.

```sh
git clone <repository-url> dispatch
cd dispatch
nvm install
nvm use
corepack enable
corepack prepare pnpm@11.9.0 --activate
pnpm install --frozen-lockfile
cp .env.example .env
```

Edit `.env` yourself. Use a Stripe **test** secret key, set an admin email and
password, and configure either Groq or Anthropic before running the agent.
Keep `NODE_ENV=development` and `MAIL_PROVIDER=smtp` locally. Set
`EMAIL_DELIVERY=capture` to inspect emails without sending them. Never commit keys.

```sh
pnpm db:up
pnpm db:reset
pnpm api:dev
```

`db:reset` migrates and seeds the database, then creates real Stripe **test**
payments. In a second terminal:

```sh
pnpm web:dev
```

Open http://localhost:3000. To fill the dashboard with decisions and replies:

```sh
pnpm demo:prepare --skip-seed
```

That command makes configured LLM calls and Stripe test refunds. To run the
background worker in another terminal:

```sh
pnpm build:server
pnpm worker:start
```

Automated tests use the separate test database and fake model/payment providers:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm --filter @dispatch/web typecheck
pnpm --filter @dispatch/web lint
pnpm --filter @dispatch/web test
```

For the isolated eval database, MCP setup and provider details, see
[development and integrations](docs/development.md). For the VPS, backups and
production demo preparation, use [the deployment guide](docs/deploy.md).

## Project structure

- `src/agent/` — extraction, tools, guardrails and the agent loop.
- `src/refunds/` — safe refund requests, decisions, payment and reconciliation.
- `src/llm/` — model providers, the call ledger and daily budget.
- `src/api/` — login, roles and dashboard endpoints.
- `src/worker/` — background job ticks and shutdown.
- `src/email/` and `src/slack/` — transactional outboxes and delivery.
- `src/release/` — committed-summary checks and release archives.
- `src/evals/` — evaluation runners and scoring.
- `src/mcp/` — local tools for Claude Desktop or Cursor.
- `web/` — landing page and dashboard.
- `shared/` — shared contracts, status labels and formatting rules.
- `drizzle/` — database migrations.
- `data/public-evaluations/` — publishable scores and aggregate summaries.
- `tests/` — automated safety, API, provider and page tests.
- `scripts/` and `deploy/` — deploy, backup and shared Caddy setup.
- `docs/` — policy and operating guides.

## What's next

Support multiple companies, add shadow mode before enabling payouts, and build
Shopify and Paystack connectors. These are planned, not implemented.

## Author

Built by **Noah Lucky**.

[noahlucky.com](https://noahlucky.com) ·
[LinkedIn](https://www.linkedin.com/in/noahlucky)

## Licence

© 2026 Noah Lucky. All rights reserved. The code is public to read. For any other use, contact me through https://noahlucky.com.
