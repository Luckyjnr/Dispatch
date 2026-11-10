# Slack approval notifications

Set the optional incoming webhook in `.env`, apply `pnpm db:migrate`, and run
`pnpm slack:send` to post one batch. With no webhook, pending rows become skipped
without making HTTP requests. Never print the webhook or place it in source.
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
no transaction open across HTTP or backoff waits. Retry-after waits are capped
at 60 seconds. Five failed attempts exhaust retries. Only short error codes and
notification IDs are logged. Delivery can still repeat across a lost HTTP reply
or a crash after Slack accepts a message but before the database records sent.
