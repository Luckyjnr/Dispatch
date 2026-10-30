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

export function resumeRelabelStages(
  saved: {
    config: BuildConfig;
    mode?: 'build' | 'relabel';
    casesHash?: string;
    policySha256: string;
  },
  current: BuildConfig,
  casesHash: string,
  policySha256: string,
) {
  const matches =
    saved.mode === 'relabel' &&
    saved.casesHash === casesHash &&
    saved.policySha256 === policySha256;
  return {
    writer: false,
    labellerA: matches && saved.config.labellerA === current.labellerA,
    labellerB: matches && saved.config.labellerB === current.labellerB,
  };
}
