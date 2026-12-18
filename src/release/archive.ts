import { execFileSync } from 'node:child_process';
export function releaseFiles(paths: string[]): string[] {
  return paths.filter(
    (path) =>
      path &&
      !path.startsWith('notes/') &&
      !path.startsWith('evals/holdout/') &&
      !path.split('/').some((part) => part.startsWith('.env')),
  );
}
/** Archive an immutable commit, never the changing working directory or private artifacts. */
export function archiveRelease(
  directory: string,
  revision: string,
  destination: string,
) {
  if (!/^[a-f0-9]{40}$/.test(revision))
    throw new Error('Invalid release revision.');
  const paths = execFileSync(
    'git',
    ['ls-tree', '-r', '-z', '--name-only', revision],
    { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  ).split('\0');
  const files = releaseFiles(paths);
  if (!files.length) throw new Error('The release contains no source files.');
  execFileSync(
    'git',
    [
      'archive',
      '--format=tar',
      `--output=${destination}`,
      revision,
      '--',
      ...files,
    ],
    { cwd: directory, stdio: ['ignore', 'ignore', 'ignore'] },
  );
}
