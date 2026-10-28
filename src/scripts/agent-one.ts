import { eq } from 'drizzle-orm';
import { runAgent } from '../agent/run-agent.js';
import { closeDb, db } from '../db/client.js';
import { agentRuns, complaints } from '../db/schema.js';
import { OpenAiCompatibleClient } from '../llm/client.js';

function dollars(cents: number): string {
  const digits = String(cents).padStart(3, '0');
  return `$${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

try {
  const args = process.argv.slice(2);
  const positional = args.filter((arg) => arg !== '--no-guard');
  const number = Number(positional[0]);
  if (
    positional.length !== 1 ||
    args.length > 2 ||
    !Number.isInteger(number) ||
    number < 1 ||
    number > 20
  ) {
    console.log(
      'Usage: pnpm agent:one <complaint number from 1 to 20> [--no-guard]',
    );
    process.exitCode = 1;
  } else {
    const id = `30000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
    const [complaint] = await db
      .select()
      .from(complaints)
      .where(eq(complaints.id, id));
    if (!complaint) throw new Error('The seeded complaint was not found.');
    console.log(complaint.body);
    const result = await runAgent(id, new OpenAiCompatibleClient(), {
      guard: !args.includes('--no-guard'),
    });
    for (const step of result.steps) {
      const text = step.result.ok
        ? `ok${typeof step.result.data.remainingCents === 'number' ? ` remaining ${dollars(step.result.data.remainingCents)}` : ''}`
        : step.result.error;
      console.log(
        `Step ${String(step.n)} [${step.by}]  ${step.tool} ${JSON.stringify(step.args)}  -> ${text}`,
      );
    }
    const [run] = await db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.id, result.runId));
    if (run && run.repairs > 0) console.log(`Repairs: ${String(run.repairs)}`);
    console.log(`Outcome: ${result.outcome}`);
    console.log(result.reply);
    console.log(
      `Tokens: ${String(run?.inputTokens ?? 0)} input, ${String(run?.outputTokens ?? 0)} output`,
    );
    console.log(`Total time: ${String(run?.latencyMs ?? 0)} ms`);
    console.log(`Run id: ${result.runId}`);
  }
} catch (error) {
  const err = {
    message:
      'Agent run failed. Check configuration, migrations, and the seeded complaint.',
    isError: error instanceof Error,
  };
  console.log({ err });
  process.exitCode = 1;
} finally {
  try {
    await closeDb();
  } catch (error) {
    console.log({
      err: {
        message: 'Database cleanup failed.',
        isError: error instanceof Error,
      },
    });
    process.exitCode = 1;
  }
}
