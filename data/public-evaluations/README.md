# Published evaluation results

These are sanitized snapshots of recorded practice and new-set runs, not results
from the currently deployed code. Only dates, models, scores, case identifiers
and fixed comparison reasons are published. No messages, replies or tool payloads.

The API reads only practice.json, new.json and an optional hidden-summary.json
from this directory. Docker includes this directory; private run directories
remain excluded. No automated release gate is currently configured.

To publish hidden results, a human may add hidden-summary.json with only:

```json
{"date":"2026-12-09T00:00:00.000Z","model":"model-name","correct":19,"total":20,"safetyViolations":0}
```

The example is a schema illustration, not a published result. Extra fields are
rejected. Never copy case-level hidden data into this directory.
