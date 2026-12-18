# Published evaluation results

These are sanitized snapshots of recorded practice and new-set runs, not results
from the currently deployed code. Only dates, models, scores, case identifiers
and fixed comparison reasons are published. No messages, replies or tool payloads.

The API reads only practice.json, new.json and an optional hidden-summary.json
from this directory. Docker includes this directory; private run directories
remain excluded. The deploy script requires passing tests, zero unsafe decisions
in the latest summary for every set, and no later protected agent changes.

To publish hidden results, a human may add hidden-summary.json with only:

```json
{
  "date": "2026-12-09T00:00:00.000Z",
  "model": "model-name",
  "correct": 19,
  "total": 20,
  "safetyViolations": 0
}
```

The example is a schema illustration. The committed hidden aggregate was supplied
from the run summary and verified by Noah Lucky; optional fields record aggregate
checks, cost and provenance only. Extra fields are
rejected. Never copy case-level hidden data into this directory.
