# Dispatch: notes for coding agents

Read this file and `notes/roadmap.md` before every task. The roadmap says what is done and what comes next.

## What Dispatch is

An AI refunds agent for an online shop, built as a portfolio project for AI Engineer roles.
A customer complaint comes in. The agent reads it, looks up the order, and either refunds it,
sends it to a person for approval, or escalates it. A web dashboard shows every complaint,
what the agent decided and each step it took.

Stack: TypeScript, Node 24, pnpm 11, Postgres 17 (Docker) with Drizzle, Hono API, Next.js 16.4.5
web app in `web/`, Stripe in test mode, Groq (OpenAI-compatible, `openai/gpt-oss-20b`) as the LLM,
Mailpit for local email, Slack incoming webhook for alerts, Vitest.

## The rules that never change

1. The LLM suggests, code decides. The model never decides money amounts or outcomes.
   Money limits live in code and the database, never in a prompt.
2. Refunds over `APPROVAL_THRESHOLD_CENTS` (50000 = $500) wait for a person to approve.
3. Never refund twice. Postgres enforces it: partial unique index (one live refund per order),
   CHECK amount_refunded <= amount_total, SELECT ... FOR UPDATE, lock order then refund,
   atomic claim with `UPDATE ... WHERE status='approved' RETURNING`, Stripe idempotency keys.
4. Stripe test mode only. `STRIPE_SECRET_KEY` must start with `sk_test_`.
5. Secrets live only in `.env`, typed by the human. Never print, log or commit them,
   and never put them in prompts, tests or fixtures. Log errors as class and code, never full messages
   that could contain secrets or customer data.
6. Customer text is untrusted. Never `dangerouslySetInnerHTML`. Escape customer text for Slack
   (`& < >`). No customer email addresses in Slack.
7. Side effects (emails, Slack) go through an outbox table written in the same transaction as the
   change, then a sender posts them with retries and a dedupe key.
8. Pin exact dependency versions at least 2 weeks old. Never bypass pnpm `minimumReleaseAge`.
9. Every change: run `pnpm typecheck`, `pnpm lint`, `pnpm test`, then commit with a
   conventional message (feat:, fix:, chore:, docs:).
   Whenever web/ or a Dockerfile changes, verify with `docker compose -f compose.prod.yml build`
   before reporting a successful build; a local Next build alone is not sufficient.
10. Keep explanations in plain, simple English.

## Where things are

- `src/refunds/` refund service (request, approve, reject, execute, payout, reconcile), Stripe gateway
- `src/agent/` agent loop (max 8 steps), tools (lookup-order, request-refund, escalate-to-human),
  prompts, complaint facts, guardrail
- `src/llm/` LLM client and config
- `src/api/` Hono API, sessions (httpOnly cookie `dispatch_session`), roles admin/viewer, CSRF Origin check
- `src/email/`, `src/slack/` outboxes and senders
- `src/evals/`, `evals/` evaluation sets and scoring (practice, independent test set, hidden holdout)
- `web/` Next.js dashboard (landing, login, dashboard, inbox, complaint detail)
- `docs/refund-policy.md` the refund policy (source of truth for labels)
- `notes/` roadmap, interview notes, scripts

## Running it locally

```
docker compose up -d --wait postgres mailpit
pnpm db:reset          # migrate, seed, sync Stripe test payments
pnpm api:dev           # API
pnpm web:dev           # web app (other terminal)
pnpm demo:prepare      # run the agent on the seeded complaints
pnpm emails:send       # Mailpit at http://localhost:8025
pnpm slack:send
```

## Independent holdout protection

Never open, read, inspect, search, list, or summarize anything inside `evals/holdout/`, in this or future tasks. Do not run the test-set builder unless explicitly authorized. The builder may check whether `evals/holdout/cases.json` exists and write generated artifacts, but must never read existing holdout data. Exclude this directory from repository-wide inspection commands.

Only `docs/refund-policy.md` may supply source material to the independent test-set models. Do not send agent prompts, seed complaints, existing labels, or repository code. Labellers may receive newly writer-generated cases in memory, separately from one another.
