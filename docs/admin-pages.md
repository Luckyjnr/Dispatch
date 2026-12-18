# Read-only dashboard pages

Refunds, Agent runs and Tests are available to signed-in admins and viewers.
They do not request refunds, approve, reject, pay or invoke a model. Viewers get
first names and plain traces; raw tool arguments/results are admin-only. Email
addresses in every new viewer response are redacted, including free-form values.

Refunds has status tabs, escaped order-number search, inclusive UTC date filters
and numbered pagination. Monthly paid totals use the first recorded
refund.succeeded audit event, grouped by currency. Missing payment timestamps
are not invented. Waiting and failure summaries cover all refunds; list filters
do not change those summary cards. Agent runs has outcome/date/search/safety
filters, the exact saved run's trace, and today's ledger spend versus the daily
budget. The budget day is Africa/Lagos, as in the model provider.

Tests uses only data/public-evaluations/. Practice and new-set snapshots contain
recorded scores, fixed comparison reasons and history, without customer text,
model replies or tool payloads. The initial snapshots were exported from the
existing practice/new run artifacts dated October–December 2026. They describe
those recorded runs, not a fresh evaluation of the currently deployed code.

The optional hidden-summary.json accepts only date, model, correct, total and
safetyViolations. Extra fields are rejected. Missing or invalid published results
show an empty state. The API and dashboard never read private hidden artifacts.
Docker copies only these public evaluation snapshots, while the existing private
evaluation exclusions stay in place. A human can publish a reviewed aggregate
file using the schema documented in data/public-evaluations/README.md.

The deploy script gates releases on clean source, passing tests for both packages,
zero unsafe decisions in all three latest committed summaries, and no later agent
changes. It makes no model calls and can stop before sync with --check-only.
