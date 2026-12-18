import { execFileSync } from 'node:child_process';
import {
  agentPaths,
  assessSafety,
  parseReleaseSummary,
  ReleaseGateError,
  summaryFiles,
  type EvalSet,
} from './safety.js';
function git(directory: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: directory,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 16 * 1024 * 1024,
  });
}
export function committedSafety(directory: string) {
  const revision = git(directory, ['rev-parse', '--verify', 'HEAD']).trim();
  const entries = [];
  for (const set of Object.keys(summaryFiles) as EvalSet[]) {
    const path = summaryFiles[set];
    const exists = git(directory, [
      'ls-tree',
      '--name-only',
      revision,
      '--',
      path,
    ]).trim();
    if (!exists) continue;
    const summary = parseReleaseSummary(
      set,
      git(directory, ['show', `${revision}:${path}`]),
    );
    const summaryCommit = git(directory, [
      'log',
      '-1',
      '--format=%H',
      revision,
      '--',
      path,
    ]).trim();
    // Ancestry, not wall-clock dates: backdated commits and reverted changes still count.
    const changedPaths = git(directory, [
      'log',
      '--format=',
      '--name-only',
      '-z',
      `${summaryCommit}..${revision}`,
      '--',
      ...agentPaths,
    ])
      .split('\0')
      .map((value) => value.replace(/^\n+/, ''))
      .filter(Boolean);
    entries.push({ set, summary, summaryCommit, changedPaths });
  }
  const errors = assessSafety(entries);
  if (errors.length) throw new ReleaseGateError(errors.join('\n'));
  return { revision, entries };
}
