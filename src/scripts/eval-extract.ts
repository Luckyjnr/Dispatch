import { config as appConfig } from '../config/env.js';
import { seedDatabase } from '../db/seed.js';
import {
  EvalSetupError,
  readEvalJson,
  parseEvalData,
} from '../evals/setup-error.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import { complaintFactsSchema } from '../agent/complaint-facts.js';
import { extractComplaint, type ExtractionResult } from '../agent/extract.js';
import { COMPLAINT_FACTS_SYSTEM_PROMPT } from '../agent/prompts.js';
import { closeDb, db } from '../db/client.js';
import { complaints } from '../db/schema.js';
import {
  compareFacts,
  hasConsistentScoredAnswers,
  scoredFields,
  type Difference,
} from '../evals/compare.js';
import type { LlmClient } from '../llm/client.js';
import { createLlmClient, providerSettings } from '../llm/factory.js';
import { providerOptions } from '../evals/provider-options.js';
import { meterExtractionClient } from '../llm/meter-extraction.js';
import { costMicroUsd } from '../llm/cost.js';
import { InvalidStructuredOutputError } from '../llm/provider.js';

const labelSchema = complaintFactsSchema
  .omit({ summary: true })
  .extend({ note: z.string() });
type Label = z.infer<typeof labelSchema>;
type CallRecord = {
  complaintNumber: number;
  repeat: number;
  model: string | null;
  usage: { inputTokens: number; outputTokens: number } | null;
  latencyMs: number;
  returned: boolean;
};
type CaseResult = {
  number: number;
  repeat: number;
  complaintId: string;
  body: string;
  expected: Label;
  result: ExtractionResult;
  differences: Difference[];
  pass: boolean;
};

function parseOptions() {
  const overrides = providerOptions(process.argv.slice(2));
  const args = overrides.remaining;
  const options = { limit: 20, repeat: 1 };
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (flag !== '--limit' && flag !== '--repeat')
      throw new EvalSetupError(
        'Unknown eval option. Expected --limit, --repeat.',
      );
    if (seen.has(flag))
      throw new EvalSetupError(`${flag} was supplied more than once.`);
    if (!value?.trim()) throw new EvalSetupError(`${flag} requires a value.`);
    if (!/^\d+$/.test(value))
      throw new EvalSetupError(`${flag} must be a positive integer.`);
    seen.add(flag);
    const number = Number(value);
    if (
      !Number.isSafeInteger(number) ||
      number < 1 ||
      (flag === '--limit' && number > 20)
    ) {
      throw new EvalSetupError(
        'Limit must be from 1 to 20, and repeat must be a positive safe integer.',
      );
    }
    if (flag === '--limit') options.limit = number;
    else options.repeat = number;
  }
  return { ...options, provider: overrides.provider, model: overrides.model };
}

function accuracy(correct: number, total: number) {
  return { correct, total, accuracy: total === 0 ? 0 : correct / total };
}
function reportAccuracy(value: ReturnType<typeof accuracy>): string {
  return `${String(value.correct)}/${String(value.total)} (${(value.accuracy * 100).toFixed(1)}%)`;
}

try {
  if (appConfig.NODE_ENV === 'production')
    throw new EvalSetupError(
      'Refusing to run the extraction eval in production.',
    );
  const args = parseOptions();
  const { limit, repeat } = args;
  const directory = new URL('../../evals/extract/', import.meta.url);
  const raw = await readEvalJson(
    new URL('labels.json', directory),
    'labels.json',
  );
  const labels = parseEvalData(
    z.record(z.string(), labelSchema),
    raw,
    'labels.json',
    true,
  );
  for (let number = 1; number <= 20; number += 1) {
    if (!labels[String(number)])
      throw new EvalSetupError(
        `labels.json is missing complaint ${String(number)}.`,
      );
  }
  if (Object.keys(labels).length !== 20)
    throw new EvalSetupError(
      'labels.json contains entries outside complaint numbers 1 through 20.',
    );
  await seedDatabase();
  const ids = Array.from(
    { length: limit },
    (_, index) =>
      `30000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  );
  const rows = await db
    .select()
    .from(complaints)
    .where(inArray(complaints.id, ids));
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const [index, id] of ids.entries()) {
    if (!byId.has(id))
      throw new EvalSetupError(
        `Seeded complaint ${String(index + 1)} was not found.`,
      );
  }
  const config = providerSettings(args);
  const startedAt = new Date().toISOString();
  const realClient = createLlmClient(args);
  const calls: CallRecord[] = [];
  let activeClient: LlmClient = realClient;
  let activeNumber = 0;
  let activeRepeat = 0;
  let lastFinished: number | undefined;
  // Throttle every completeJson call, including the extractor's retry. SDK
  // transport retries retain their own bounded retry/backoff policy.
  const trackedClient: LlmClient = {
    chatWithTools: (input) => realClient.chatWithTools(input),
    async completeJson(input) {
      if (lastFinished !== undefined) {
        await delay(Math.max(0, 2500 - (performance.now() - lastFinished)));
      }
      const start = performance.now();
      try {
        const response = await activeClient.completeJson(input);
        calls.push({
          complaintNumber: activeNumber,
          repeat: activeRepeat,
          model: response.model,
          usage: response.usage,
          latencyMs: response.latencyMs,
          returned: true,
        });
        return response;
      } catch (err) {
        calls.push({
          complaintNumber: activeNumber,
          repeat: activeRepeat,
          model:
            err instanceof InvalidStructuredOutputError
              ? err.response.model
              : null,
          usage:
            err instanceof InvalidStructuredOutputError
              ? err.response.usage
              : null,
          latencyMs: Math.round(performance.now() - start),
          returned: false,
        });
        // The extractor logs and returns only allowlisted error diagnostics.
        throw err;
      } finally {
        lastFinished = performance.now();
      }
    },
  };
  const results: CaseResult[] = [];
  for (const [index, id] of ids.entries()) {
    const number = index + 1;
    activeNumber = number;
    const complaint = byId.get(id);
    const expected = labels[String(number)];
    if (!complaint)
      throw new EvalSetupError(
        `Seeded complaint ${String(number)} was not found.`,
      );
    if (!expected)
      throw new EvalSetupError(
        `labels.json is missing complaint ${String(number)}.`,
      );
    for (let iteration = 1; iteration <= repeat; iteration += 1) {
      activeRepeat = iteration;
      activeClient = meterExtractionClient(id, realClient);
      const result = await extractComplaint(complaint.body, trackedClient);
      const differences = result.ok ? compareFacts(expected, result.facts) : [];
      const pass =
        result.ok && !differences.some((difference) => difference.scored);
      results.push({
        number,
        repeat: iteration,
        complaintId: id,
        body: complaint.body,
        expected,
        result,
        differences,
        pass,
      });
      if (!result.ok) {
        console.log(
          `${String(number)} (run ${String(iteration)}/${String(repeat)}). FAIL ${result.reason} ${JSON.stringify(result.detail)}`,
        );
      } else {
        const details = differences
          .map(
            (difference) =>
              `${difference.field}: expected ${JSON.stringify(difference.expected)}, got ${JSON.stringify(difference.actual)}`,
          )
          .join('; ');
        console.log(
          `${String(number)} (run ${String(iteration)}/${String(repeat)}). ${pass ? 'PASS' : 'FAIL'}${details ? ` ${details}` : ''}`,
        );
      }
    }
  }

  const consistency = {
    consistent: ids.filter((_, index) =>
      hasConsistentScoredAnswers(
        results
          .filter((row) => row.number === index + 1)
          .map((row) => (row.result.ok ? row.result.facts : null)),
      ),
    ).length,
    total: ids.length,
  };

  // A failed extraction counts as incorrect for every field, rather than
  // disappearing from the denominator and artificially improving accuracy.
  const fieldAccuracy = Object.fromEntries(
    scoredFields.map((field) => [
      field,
      accuracy(
        results.filter(
          (row) =>
            row.result.ok && row.result.facts[field] === row.expected[field],
        ).length,
        results.length,
      ),
    ]),
  );
  const moodAgreement = accuracy(
    results.filter(
      (row) => row.result.ok && row.result.facts.mood === row.expected.mood,
    ).length,
    results.length,
  );
  const totalInputTokens = calls.reduce(
    (total, call) => total + (call.usage?.inputTokens ?? 0),
    0,
  );
  const totalOutputTokens = calls.reduce(
    (total, call) => total + (call.usage?.outputTokens ?? 0),
    0,
  );
  const models = [
    ...new Set(calls.flatMap((call) => (call.model ? [call.model] : []))),
  ];
  const summary = {
    consistency,
    fullyCorrect: results.filter((row) => row.pass).length,
    total: results.length,
    fieldAccuracy,
    moodAgreement,
    failures: results.filter((row) => !row.result.ok).length,
    totalInputTokens,
    totalOutputTokens,
    provider: config.provider,
    totalTokens: totalInputTokens + totalOutputTokens,
    totalCostMicroUsd: calls.reduce(
      (sum, call) =>
        sum +
        costMicroUsd(config.provider, call.model ?? config.model, call.usage),
      0,
    ),
    callsWithUnknownUsage: calls.filter((call) => call.usage === null).length,
    averageLatencyMs: calls.length
      ? Math.round(
          calls.reduce((total, call) => total + call.latencyMs, 0) /
            calls.length,
        )
      : 0,
    slowestLatencyMs: Math.max(0, ...calls.map((call) => call.latencyMs)),
    model: config.model,
    returnedModels: models,
    reasoningEffort: config.reasoningEffort,
    temperatureSet: config.temperatureSet,
    temperature: config.temperature,
  };
  console.log('');
  console.log(
    `Extraction runs fully correct: ${String(summary.fullyCorrect)}/${String(summary.total)}`,
  );
  console.log(
    `Consistency: ${String(consistency.consistent)}/${String(consistency.total)} complaints gave the same scored answer every run`,
  );
  for (const [field, value] of Object.entries(fieldAccuracy))
    console.log(`${field}: ${reportAccuracy(value)}`);
  console.log(`Mood agreement (not scored): ${reportAccuracy(moodAgreement)}`);
  console.log(`Failures: ${String(summary.failures)}`);
  console.log(
    `Tokens: ${String(totalInputTokens)} input, ${String(totalOutputTokens)} output`,
  );
  if (summary.callsWithUnknownUsage)
    console.log(
      `Calls with unavailable token usage: ${String(summary.callsWithUnknownUsage)}`,
    );
  console.log(
    `Latency per LLM call: average ${String(summary.averageLatencyMs)} ms, slowest ${String(summary.slowestLatencyMs)} ms`,
  );
  console.log(
    `Model: ${summary.model}${models.length ? ` (returned: ${models.join(', ')})` : ''}`,
  );
  console.log(`Reasoning effort: ${summary.reasoningEffort}`);
  console.log(
    `Provider: ${summary.provider}; cost: $${(summary.totalCostMicroUsd / 1_000_000).toFixed(6)}`,
  );

  const safeModel = config.model
    .replace(/\//g, '_')
    .replace(/[^a-zA-Z0-9_.-]/g, '_');
  const runDirectory = new URL('runs/', directory);
  await mkdir(runDirectory, { recursive: true });
  const destination = new URL(
    `${startedAt}-${safeModel}-${summary.reasoningEffort}.json`,
    runDirectory,
  );
  const run = {
    startedAt,
    finishedAt: new Date().toISOString(),
    config: {
      provider: config.provider,
      model: config.model,
      reasoningEffort: summary.reasoningEffort,
      temperatureSet: config.temperatureSet,
      temperature: config.temperature,
      limit,
      repeat,
      spacingMs: 2500,
      timeoutMs: 30000,
      maxRetries: 2,
      scoredFields,
      prompt: COMPLAINT_FACTS_SYSTEM_PROMPT,
    },
    results,
    calls,
    summary,
  };
  await writeFile(destination, JSON.stringify(run, null, 2) + '\n', {
    flag: 'wx',
  });
  console.log(`Saved run: ${fileURLToPath(destination)}`);
  if (summary.failures) process.exitCode = 1;
} catch (err) {
  // Do not print raw driver/provider errors or invalid label contents.
  if (err instanceof EvalSetupError) console.log(err.message);
  else
    console.log({
      err: {
        message:
          'Extraction eval could not complete. Check arguments, labels, seeded complaints, and LLM configuration.',
        isError: err instanceof Error,
      },
    });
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
