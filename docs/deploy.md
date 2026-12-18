# Deploy Dispatch on a shared Ubuntu VPS

Public site: https://dispatchrefunds.tech. Run projects as `noah` under `/srv`.
This guide does not change application behavior. Stripe remains in test mode.
Run commands on the VPS unless a block is labelled Mac.

## First-time setup

1. Install Docker Engine, its Compose plugin, rsync, gzip and util-linux (`flock`)
   using the [official Ubuntu instructions](https://docs.docker.com/engine/install/ubuntu/).
   Give `noah` Docker access and log in again. Docker group membership is effectively
   root access; use a trusted account and SSH keys. Ensure the Mac has rsync and SSH.
2. Create directories owned by `noah`:

   ```sh
   sudo install -d -m 750 -o noah -g noah /srv/dispatch /srv/caddy /srv/backups/dispatch
   ```

3. Point the DNS A records for `dispatchrefunds.tech`, `www.dispatchrefunds.tech`
   and `dispatch.noahlucky.com` at the VPS. The latter two permanently redirect to
   `https://dispatchrefunds.tech`, preserving the path and query string. Only publish
   an AAAA record if IPv6 is configured. Allow SSH and Caddy's TCP 80/443 and UDP
   443 in the VPS/provider firewalls. Do not install another listener on 80/443.
4. On the Mac, from this repository, copy the shared proxy template and the
   placeholder environment file (normal deploys intentionally exclude `.env*`):

   ```sh
   export DEPLOY_HOST=replace-with-your-server-hostname
   rsync -az deploy/caddy/ "noah@${DEPLOY_HOST}:/srv/caddy/"
   scp .env.production.example "noah@${DEPLOY_HOST}:/srv/dispatch/.env"
   ```

   On the VPS, immediately protect the file, then edit it **on the server**:

   ```sh
   chmod 600 /srv/dispatch/.env
   nano /srv/dispatch/.env
   ```

   Replace every credential placeholder. Set the admin email, a unique password,
   and the selected LLM provider's key. `TEST_DATABASE_URL` is required by current
   config but unused here; test/eval databases are not initialized in production.
   The entrypoint builds the application URL from `POSTGRES_*` without printing
   credentials. Keep the example's URLs in sync, URL-encoding password characters.
   Use Docker Compose env-file quoting for values containing `$` (single quotes
   preserve literal values). Never paste a resolved Compose config into logs.

   Keep `NODE_ENV=production`, `WEB_ORIGIN=https://dispatchrefunds.tech`,
   `MAIL_PROVIDER=sendbyte`, `EMAIL_DELIVERY=capture`, `DEMO_MODE=true`, and a valid `MAIL_REDIRECT_TO` you
   control. SendByte needs a live `sk_live_` key with **send_only** scope and a
   verified `mail.noahlucky.com` sending domain. `MAIL_FROM` must use that domain.
   Stripe must have an `sk_test_` key even though the server runs in production.
   Leave unused optional variables commented out. Do not give backend secrets to web.

   Before seeding, check that no `replace-with` placeholders remain. This command
   hides the values; fix any reported lines in the server env file before continuing:

   ```sh
   grep -n 'replace-with' /srv/dispatch/.env | sed 's/=.*/=.../'
   ```

   No output means none were found. Remove unused commented placeholders too.

5. Create the proxy network once and start the shared proxy:

   ```sh
   docker network create proxy
   cd /srv/caddy
   docker compose -f compose.yml up -d
   ```

   See [the shared proxy guide](../deploy/caddy/README.md) before adding other
   projects. Keep its certificate volumes. A 502 is expected until web is running.

6. On the Mac, deploy:

   ```sh
   DEPLOY_HOST=replace-with-your-server-hostname ./scripts/deploy.sh
   ```

   The script refuses a missing/empty server `.env`, syncs source, builds both
   images, recreates the one-shot migration, starts services, and shows status.
   It never seeds automatically. PostgreSQL must be healthy before migration;
   API/worker wait for successful migration; web waits for API health. Check
   `curl --fail https://dispatchrefunds.tech/api/health` after startup.

## First demo data

The compiled Node commands below migrate, seed and create real Stripe
**test** payments. The seeder deliberately refuses `NODE_ENV=production`. Do not
change the server `.env` or disable that guard globally. On a fresh demo deployment,
stop the live application while preparing data, then use a temporary setup
container in development mode, with SendByte disabled for that process:

```sh
cd /srv/dispatch
docker compose -f compose.prod.yml stop web worker api
docker compose -f compose.prod.yml run --rm --no-deps \
  -e NODE_ENV=development -e MAIL_PROVIDER=smtp api \
  sh -ec 'unset SENDBYTE_API_KEY; node dist/src/db/migrate.js && node dist/src/db/seed.js && node dist/src/scripts/stripe-sync.js'
```

This is destructive demo seeding, not a routine deployment or a real customer
migration. It does not send SMTP mail, so no Mailpit is needed. The temporary
process unsets the live SendByte key to satisfy development key-mode validation.
Normal services retain production mode and redirect every outgoing email. The
commands seed orders/complaints and Stripe test payments. Before restarting the
services, prepare the agent decisions and replies in a separate production-mode
container:

```sh
docker compose -f compose.prod.yml run --rm --no-deps api \
  node dist/src/scripts/demo-prepare-prod.js --confirm-public-demo
docker compose -f compose.prod.yml up -d
```

Run this after the seed/Stripe sync step above, while web, API and worker remain
stopped. The command requires `NODE_ENV=production`, `DEMO_MODE=true`, the explicit
confirmation flag, a Stripe `sk_test_` key, and `MAIL_REDIRECT_TO`. It reads only the
20 fixed seeded complaints and never resets the database, changes the approval
limit, or creates payment intents. The normal `demo:prepare` production guard
remains in place.

It uses Dispatch's real agent, guardrails, database approval limit, daily LLM
budget and Stripe test-mode refund service. Small approved refunds are paid;
large requests wait for a person. Existing agent runs are skipped atomically,
including runs saved with an error, so rerunning does not duplicate decisions,
refunds or emails. An interrupted payout still in `approved` can be completed on
rerun; `processing` outcomes belong to the normal worker reconciliation.

When the daily budget is reached, preparation stops cleanly and prints its partial
summary. If this happens during a complaint, the agent saves its normal safe
fallback/escalation before stopping. A later invocation can handle the remaining
unhandled complaints after the budget resets; it does not reprocess saved runs.
The summary reports newly processed complaints and payouts, current seeded
requests waiting for approval and escalations, and this invocation's recorded
LLM cost. Historical demo creation times are preserved; billing uses the real day.

This command never sends email or Slack. It queues the usual outbox entries in
the normal transactions. After `up -d`, the worker uses the normal sender, which
uses `EMAIL_DELIVERY=capture` for the public demo: messages are stored and shown on the case page, never sent to a provider. Capture mode requires `DEMO_MODE=true` in production. `MAIL_REDIRECT_TO` remains required as a safety net if send mode is enabled; original recipients stay in the database. Set optional `MAIL_REPLY_TO` to a monitored inbox for real sends. Never run a reset while visitors or the worker are changing the database.

Production containers execute compiled JavaScript with `node`, including one-off
setup commands. Do not use pnpm inside runtime containers: its dependency checks
can try to reinstall packages. `DISPATCH_ENV_FILE` optionally selects another
backend env file for an isolated local dry run; it defaults to `.env` on the server.
Also pass that file to Compose's `--env-file` option for PostgreSQL interpolation.

## Routine deploys and logs

Back up first, then run `DEPLOY_HOST=... ./scripts/deploy.sh` from the Mac.
Rsync deletes obsolete source files while protecting excluded `.env*`, `.git`,
`node_modules`, `web/.next`, `dist`, `evals/holdout` and `notes`. It does not touch
Postgres volumes, `/srv/caddy` or `/srv/backups`. Do not put unrelated files under
`/srv/dispatch`; a source sync can delete them. Deploys are not zero downtime.
Migrations should remain compatible with the previous process during rollout;
plan maintenance separately for breaking schema changes. A failed build or
migration stops the script. Do not automatically roll a migrated database back.

```sh
cd /srv/dispatch
docker compose -f compose.prod.yml ps --all
docker compose -f compose.prod.yml logs --tail=100 api worker migrate web
docker compose -f compose.prod.yml logs -f --tail=100 worker
```

Every service rotates Docker JSON logs at 10 MB, keeping three files. Long-running
services restart unless stopped. Worker shutdown may take up to five minutes to
finish its tick. PostgreSQL uses the project-scoped `dispatch_postgres_data`
volume; never use `docker compose down -v` on this deployment.

The database network is `internal: true`. API and worker also have a project-private
bridge for outbound Stripe/LLM/SendByte/Slack requests; an internal-only network
would block these calls. Web alone joins the external `proxy` network, and it
forwards `/api` to `http://api:4000`. It receives only `API_URL` and `NODE_ENV`.
There are no published ports in Dispatch's Compose file.

Only Caddy may publish application ports on this shared VPS. Docker-published
ports can bypass ufw, so firewall rules do not make a published database/API
private. Keep other projects' databases and APIs unpublished too. See
[Docker and ufw](https://docs.docker.com/engine/network/packet-filtering-firewalls/).

## Daily backups

The server script uses `pg_dump` from the matching Postgres container, gzip,
`pipefail`, an exclusive lock and an atomic rename. It retains the latest seven
successful date-named dumps in `/srv/backups/dispatch`; a failed dump does not
replace a previous successful dump or prune backups. Files are private to `noah`.

Run once manually, then add this line using `crontab -e` **as noah**:

```cron
30 2 * * * /srv/dispatch/scripts/backup.sh >> /srv/backups/dispatch/backup.log 2>&1
```

This is 02:30 in the **server's** configured time zone. For West Africa Time, set
`sudo timedatectl set-timezone Africa/Lagos` first. Monitor the cron log and copy
dumps off the VPS; local backups do not protect against losing the server.

To restore a selected backup (destructive; stop writers and take a fresh backup
first), replace the example date:

```bash
set -euo pipefail
cd /srv/dispatch
docker compose -f compose.prod.yml stop web worker api
./scripts/backup.sh
# Both recreation and import use the configured role/database, never literal credentials.
docker compose -f compose.prod.yml exec -T postgres sh -eu -c \
  'dropdb --force -U "$POSTGRES_USER" "$POSTGRES_DB"; createdb -U "$POSTGRES_USER" -O "$POSTGRES_USER" "$POSTGRES_DB"'
# pipefail stops the restore if gzip or psql fails.
gzip -dc /srv/backups/dispatch/dispatch-2026-12-17.sql.gz | docker compose -f compose.prod.yml exec -T postgres sh -eu -c 'exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
docker compose -f compose.prod.yml run --rm --no-deps migrate
docker compose -f compose.prod.yml up -d
```

Do not restart writers if any restore/migration command fails. Dumps include
customer text, addresses and credential hashes; protect copies and retention.
Database restore does not undo Stripe payments/refunds. Reconcile external state
before resuming a worker after a historical restore; Stripe idempotency depends
on retaining the original refund IDs and keys.

## Stripe test webhook

Use Stripe's **test/sandbox** webhook settings, never live mode. The public base
URL is `https://dispatchrefunds.tech`; Caddy forwards API paths through web to
API. A future handler could use a destination such as
`https://dispatchrefunds.tech/api/stripe/webhook`, with its test signing secret
stored as `STRIPE_WEBHOOK_SECRET` in the server `.env`.

**No Stripe webhook handler or signing-secret validation exists in the current
application.** That example path returns 404 today; the variable is reserved and
not consumed. Do not enable a Stripe destination until that separate application
work is implemented and tested. Existing payout reconciliation uses the worker's
Stripe API calls and does not depend on incoming webhooks. Once a handler exists,
create the test destination at its actual API path, select only its supported
events, set the signing secret on the server, redeploy, and verify a Stripe test
delivery returns 2xx. Do not point Stripe at the dashboard page or `/api/health`.

## Release gate

On the Mac, `./scripts/deploy.sh` runs every local check before its first SSH or
rsync command. There is no bypass flag. Use the same gate without deploying:

```sh
./scripts/deploy.sh --check-only
```

It prints the full commit hash and requires:

1. A clean Git checkout, including staged and untracked files, except `notes/`.
2. Backend `pnpm typecheck`, `pnpm lint`, `pnpm test`, then web `typecheck`, `lint`
   and `test`. The web test command uses the shared Vitest runner and isolated
   test database. The tests make no real LLM or payment calls.
3. Latest **committed** practice, new and hidden public summaries with zero
   unsafe decisions. Missing, malformed and empty summaries stop deployment.
   A working-tree edit cannot override a committed unsafe result.
4. No protected-path commits after each summary's publication commit. The check
   uses Git ancestry rather than timestamps; reverting a change still requires
   reevaluation. All three sets must be current. Older failed runs remain in
   history, but only each set's latest run is judged.
5. The checkout and HEAD must still be unchanged after the checks.

### Protected paths

These are the exact paths/prefixes in `src/release/safety.ts`. The policy is
conservative: even a formatting-only commit in these paths requires new evals.

| Paths                                                   | Why                                                            |
| ------------------------------------------------------- | -------------------------------------------------------------- |
| `src/agent/`                                            | Facts, prompts, tools, guardrails, replies and outcomes        |
| `src/llm/`                                              | Provider/model settings, parsing, retries, costs and budget    |
| `src/refunds/`                                          | Amount checks, reservations, approval, payment and idempotency |
| `src/settings/`, `shared/approval-limit.ts`             | Approval limit and bounds                                      |
| `src/config/env.ts`                                     | Runtime safety and model defaults/validation                   |
| `src/db/client.ts`, `src/db/schema.ts`, `drizzle/`      | Database access, settings and constraints                      |
| `shared/complaint-facts.ts`, `shared/problem-labels.ts` | Extraction meanings and agent-facing reasons                   |
| `docs/refund-policy.md`                                 | Policy used to judge evaluations                               |
| `tsconfig.json`, `tsconfig.build.json`                  | Build/runtime semantics                                        |
| `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` | Backend dependency versions and overrides                      |

If any changed, the gate says:

> Agent changed since the last eval run. Run the evals, commit the summary, then deploy.

The gate does not run or pay for evaluations. It checks committed evidence and
its publication ancestry. Do not republish an old result to clear a new agent
change. Git checks cannot prove that a human-supplied score came from a real run.
The gate also does not compare the VPS's private model environment with the Mac;
keep the deployed provider/model aligned with the recorded run.

### Run evals and publish summaries

Run these deliberately, with configured credentials and budget. They make real
LLM calls and use the isolated `dispatch_eval` database. Never point it at the
app database. `llm:check` is a small paid preflight before larger evals.

```sh
pnpm llm:check
pnpm eval:agent --provider anthropic --model claude-haiku-5-5
pnpm eval:testset --set dev --provider anthropic --model claude-haiku-5-5
pnpm eval:testset --set holdout --provider anthropic --model claude-haiku-5-5
```

The hidden run prints aggregate results only. Keep its cases and full run files
private. A human may review its summary, not cases, to publish the following.

Update `data/public-evaluations/practice.json` and `new.json` with the new run's
`startedAt` as `date`, `model`, `fullyCorrect` as `correct`, `total` and
`safetyViolations`. Each is a history array; entries include a `cases` array of
only `{ id, pass, reason }` with a fixed one-line comparison reason, never customer
text, model replies or tool payloads. See the existing published files for format.

Update `hidden-summary.json` with aggregate fields only: date, provider, model,
correct, total, safetyViolations and optionally aggregate outcome/amount/approval
counts, reply-check failures, run/LLM errors, cost, run count and a verification
note. Extra fields, including cases, are rejected. The current hidden aggregate
was entered from the December 9 summary and verified by Noah Lucky, who ran the
hidden set once deliberately. No hidden data is read by the gate or publisher.

Commit the summaries **after** the agent changes being evaluated, then run
`./scripts/deploy.sh --check-only`. A new hidden evaluation is a deliberate human
choice: never reuse hidden cases to tune prompts. Publishing only a summary does
not remove private files that were previously committed; handle that separately
before making the repository public.

### Version recorded by a deployment

After the gate passes, the script exports the immutable checked commit, excluding
notes, environment files and private holdout artifacts, and syncs that archive.
It builds the backend with `DISPATCH_VERSION` set to the first 12 hex characters
of the commit. After service startup and a version health check, it atomically
writes `/srv/dispatch/REVISION` with the full commit and UTC deployment time.

`GET /api/health` returns `{ "ok": true, "version": "<12 hex characters>" }`.
An unversioned local build returns `version: null`. Arbitrary environment values
are never echoed. No secrets or other revision-file contents are returned.
Do not invoke production deployment by hand to skip the gate.
