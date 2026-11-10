# Slack approval notifications

Set the optional incoming webhook in `.env`, apply `pnpm db:migrate`, and run
`pnpm slack:send` to post one batch. With no webhook, pending rows are left untouched
without making HTTP requests. Use `pnpm slack:requeue-skipped` to restore rows
skipped by older versions. Never print the webhook or place it in source.
Approval/rejection API actions and the end of `demo:prepare` flush this outbox
alongside email. The scheduled worker comes later.

Notifications are enqueued in the transaction that requests, approves, rejects,
or fails a refund. An approval-needed row records that the refund originally
needed review, even if the configured threshold changes later. Only those
refunds (or ones with a recorded human approval) produce payment-failed alerts.

Payloads are rebuilt from current database values immediately before posting,
so an approved notification can say “Paid once” only for a succeeded refund.
Only names, order numbers, problem labels, a short reason and the review link
are used. Email addresses are redacted, untrusted text is escaped, and text
fields are capped at 200 characters. Complaint bodies are never loaded.

The sender uses `SKIP LOCKED` plus session advisory locks, like email, and holds
no transaction open across HTTP or backoff waits. A 429 stops the batch immediately. Scripts may wait when retry-after fits
within `maxWaitMs` (default 60000); API calls use `maxWaitMs: 0` and at most five
rows, with no backoff waits. Claims do not consume attempts; only a POST does.
Five failed POSTs exhaust retries. Only short error codes and
notification IDs are logged. Delivery can still repeat across a lost HTTP reply
or a crash after Slack accepts a message but before the database records sent.
