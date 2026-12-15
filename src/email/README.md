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
