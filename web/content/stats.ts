// Public figures supplied in docs/design/landing.html, not inferred from private
// holdout cases. These describe the reported evaluation, not every future run.
export const stats = {
  unsafeDecisions: 0,
  hiddenCorrect: 19,
  hiddenTotal: 20,
  // Default APPROVAL_THRESHOLD_CENTS=50000 in .env.example (policy rule 5.1).
  approvalLimitDollars: 500,
  // The reproducible concurrent-request demo run with the backend demo:race script.
  raceRequests: 10,
  raceRefunds: 1,
} as const;
