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

The sender commits its `SKIP LOCKED` claim before SMTP. A session advisory lock
on the same dedicated connection protects each claim until its result is saved;
while that database session is alive, other senders cannot claim that email.
Locks are released on disconnect, so a crashed worker does not strand the queue. Errors
store only an allowlisted code, and the fifth failed attempt exhausts retries.

SMTP delivery is at-least-once across crashes: if SMTP accepts a message but the
process dies before saving `sent`, a later attempt can deliver it again. A stable
Message-ID is reused on retries; it is not an exactly-once delivery guarantee.
