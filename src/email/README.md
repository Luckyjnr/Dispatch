# Customer email outbox

Start local infrastructure with `docker compose up -d --wait postgres mailpit`,
apply the migration with `pnpm db:migrate`, then use `pnpm emails:send` to send a
batch. Mailpit's inbox is at http://localhost:8025. `demo:prepare` flushes the
outbox after its agent runs, and approval/rejection API actions also flush it.
Outside production, only localhost, 127.0.0.1 and the Compose service mailpit are allowed.

Producers enqueue inside the same transaction as the saved run or refund
transition. Dedupe keys make those notifications immutable and unique. Manual
refunds can have no complaint, so their email has a nullable complaint foreign
key and gets its recipient from the order's customer.

The sender commits its `SKIP LOCKED` claim before sending. A session advisory lock
on the same dedicated connection protects each claim until its result is saved;
while that database session is alive, other senders cannot claim that email.
Locks are released on disconnect, so a crashed worker does not strand the queue. Errors
store only an allowlisted code, and the fifth failed attempt exhausts retries.

SMTP delivery is at-least-once across crashes: if SMTP accepts a message but the
process dies before saving `sent`, a later attempt can deliver it again. A stable
Message-ID is reused on retries; it is not an exactly-once delivery guarantee.

## Production email (SendByte)

Set `MAIL_PROVIDER=sendbyte`, a verified-domain `MAIL_FROM`, and
`SENDBYTE_API_KEY` in the deployment environment. Production requires a
`sk_live_` key; development and tests require `sk_test_`. SMTP remains the default
for Mailpit, including the existing local-host restriction outside production.
The official SDK is pinned to 0.3.0. Requests have a 10-second timeout and no
SDK retries: the outbox still owns claiming and its five-attempt retry limit.
Only allowlisted error codes are stored. Successful sends save `provider_id`.

Use `pnpm email:test you@example.com` to send one test message. It prints only
success and the provider id, or a safe error code. This makes a real send through
the configured provider; sandbox SendByte keys simulate delivery.

For a public demo, set `MAIL_REDIRECT_TO` to your own inbox. Both transports then
send there and prepend `Demo: originally for <original recipient>` to the body.
The database recipient is unchanged. An empty value disables redirection.

SendByte uses the stable outbox Message-ID as its `idempotency_key` in the JSON
request body. SendByte documents permanent project-scoped deduplication: if a
request was accepted before a crash, retrying the same payload and key returns
the original email rather than creating another. This covers retries and the
send-before-database-commit gap within that project. It does not deduplicate
separate outbox rows, different projects, SMTP sends, or guarantee inbox delivery.
Changing the redirect address, sender, or payload after an accepted send can
produce an idempotency conflict; keep them stable while retrying the queue.

References: [SDK fields and errors](https://docs.sendbyte.africa/sdks/node),
[idempotency contract](https://docs.sendbyte.africa/guides/idempotency).

## Templates and local previews

Run `pnpm email:preview` to write HTML and plain-text examples to
`email-previews/`. Open `email-previews/index.html` in a browser; `-demo.html` examples show
the redirect banner. This command loads no credentials, reads no database, and
sends no email. The output folder is ignored by Git.

All new notifications share the table-based, inline-styled layout in
`templates.ts`. Customer replies retain their original text. Approval messages
include a queue-time summary and a case link; opening it never approves anything.
HTML escapes customer and model text. The only remote image is the 2x PNG logo at `WEB_ORIGIN/email/logo.png`; there are no tracking pixels or third-party images.
Existing queued messages remain unchanged; template changes apply to new emails.
Outbox dedupe keys, stable Message-ID, transport retries and SendByte idempotency
remain unchanged. Previews help inspect the layout; actual rendering can vary
between Gmail, Outlook and Apple Mail, especially their dark-mode settings.

The header PNG exports the landing page's light-background `Brand` mark and
Geist wordmark at 240 × 64, displayed at 120 × 32 with styled alt text. The
layout reuses the landing page's ink, lime, mint, green, page and border colours,
Geist-first font stack, pill buttons and 18px cards. Status text comes from
`shared/status.ts`, using the dashboard's status colours. Each email includes a hidden inbox preheader. Staff approval emails include an Outlook VML button and a visible fallback link.

## Captured public-demo emails

Set `EMAIL_DELIVERY=capture` for the public demo (`DEMO_MODE=true` is required
in production). The existing locked outbox claim records `captured` and
`captured_at` without constructing a provider, incrementing delivery attempts,
or redirecting. Subject, text, HTML and the stored recipient are retained.
Captured emails are never labelled sent. Admins and demo viewers can inspect
them on the case page in an iframe with an empty sandbox; viewer previews hide
email addresses. `MAIL_REDIRECT_TO` still protects real sends in `send` mode.

Set optional `MAIL_REPLY_TO` to a monitored address. SMTP uses `replyTo` and
SendByte's installed SDK uses `reply_to`. Customer emails end with a reply
invitation; only staff approval emails contain an action button and fallback.
