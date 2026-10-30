## Independent holdout protection

Never open, read, inspect, search, list, or summarize anything inside `evals/holdout/`, in this or future tasks. Do not run the test-set builder unless explicitly authorized. The builder may check whether `evals/holdout/cases.json` exists and write generated artifacts, but must never read existing holdout data. Exclude this directory from repository-wide inspection commands.

Only `docs/refund-policy.md` may supply source material to the independent test-set models. Do not send agent prompts, seed complaints, existing labels, or repository code. Labellers may receive newly writer-generated cases in memory, separately from one another.
