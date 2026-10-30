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
  relabel = false,
) {
  const writer =
    (policyMatches || relabel) &&
    saved.writer === current.writer &&
    saved.count === current.count;
  // Labels are only reusable with the same underlying generated cases.
  return {
    writer,
    labellerA: writer && !relabel && saved.labellerA === current.labellerA,
    labellerB: writer && !relabel && saved.labellerB === current.labellerB,
  };
}
