import { archiveRelease } from '../release/archive.js';
try {
  const [revision, destination] = process.argv.slice(2);
  if (!revision || !destination || process.argv.length !== 4)
    throw new Error('Invalid archive arguments.');
  archiveRelease(process.cwd(), revision, destination);
} catch (err) {
  console.error(
    {
      err: {
        errorClass:
          err instanceof Error ? err.constructor.name : 'UnknownError',
      },
    },
    'Could not prepare the committed release archive. No files were synced.',
  );
  process.exitCode = 1;
}
