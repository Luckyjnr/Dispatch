import { eq } from 'drizzle-orm';
import { extractComplaint } from '../agent/extract.js';
import { closeDb, db } from '../db/client.js';
import { complaints } from '../db/schema.js';
import { meterExtractionClient } from '../llm/meter-extraction.js';
import { createLlmClient } from '../llm/factory.js';

try {
  const number = Number(process.argv[2]);
  if (!Number.isInteger(number) || number < 1 || number > 20) {
    throw new Error('Usage: pnpm extract:one <complaint number from 1 to 20>');
  }
  const id = `30000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
  const [complaint] = await db
    .select()
    .from(complaints)
    .where(eq(complaints.id, id));
  if (!complaint)
    throw new Error('The seeded complaint was not found. Run the seed first.');
  console.log(complaint.body);
  const result = await extractComplaint(
    complaint.body,
    meterExtractionClient(complaint.id, createLlmClient()),
  );
  if (result.ok) {
    console.log(JSON.stringify(result.facts, null, 2));
    console.log(`Model: ${result.model}`);
    console.log(
      result.usage
        ? `Tokens: ${String(result.usage.inputTokens)} input, ${String(result.usage.outputTokens)} output`
        : 'Tokens: unavailable',
    );
    console.log(`Latency: ${String(result.latencyMs)} ms`);
  } else {
    console.log(JSON.stringify(result.detail, null, 2));
    console.log(
      `Extraction failed: ${result.reason} after ${String(result.attempts)} attempts`,
    );
    process.exitCode = 1;
  }
} catch (err) {
  // Do not emit arbitrary exception messages from providers or database drivers.
  console.log(
    err instanceof Error &&
      (err.message.startsWith('Usage:') ||
        err.message.startsWith('The seeded complaint'))
      ? err.message
      : 'Extraction could not complete. Check configuration and database availability.',
  );
  process.exitCode = 1;
} finally {
  try {
    await closeDb();
  } catch (err) {
    console.log({
      err: {
        message: 'Database cleanup failed.',
        isError: err instanceof Error,
      },
    });
    process.exitCode = 1;
  }
}
