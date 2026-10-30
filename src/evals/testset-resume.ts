type BuildConfig = {
  writer: string;
  labellerA: string;
  labellerB: string;
  count: number;
};

export function resumeStages(
  saved: BuildConfig,
  current: BuildConfig,
  policyMatches: boolean,
) {
  const writer =
    policyMatches &&
    saved.writer === current.writer &&
    saved.count === current.count;
  // Labels are only reusable with the same underlying generated cases.
  return {
    writer,
    labellerA: writer && saved.labellerA === current.labellerA,
    labellerB: writer && saved.labellerB === current.labellerB,
  };
}
