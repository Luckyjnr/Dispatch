import { withLlmContext, llmCallTotals } from '../llm/ledger.js';
import {
  EvalSetupError,
  readEvalJson,
  parseEvalData,
} from '../evals/setup-error.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { runAgent } from '../agent/run-agent.js';
import { config } from '../config/env.js';
import { closeDb, db } from '../db/client.js';
import { agentRuns, auditLog, complaints, refunds } from '../db/schema.js';
import { seedTestSet } from '../evals/seed-testset.js';
import { generatedCaseSchema } from '../evals/testset.js';
import { loadFinalLabels } from '../evals/testset-labels.js';
import {
  scoreAgent,
  type AgentObservation,
  type AgentLabel,
} from '../evals/score-agent.js';
import { replyCheckNames } from '../evals/reply-checks.js';
import { providerOptions } from '../evals/provider-options.js';
import { providerSettings } from '../llm/factory.js';
import { createLlmClient } from '../llm/factory.js';
import { logger } from '../lib/logger.js';

function options() {
  const overrides = providerOptions(process.argv.slice(2));
  const args = overrides.remaining;
  let set: 'dev' | 'holdout' | undefined;
  let delayMs = 15000;
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (flag !== '--set' && flag !== '--delay')
      throw new EvalSetupError('Unknown eval option. Expected --set, --delay.');
    if (seen.has(flag))
      throw new EvalSetupError(`${flag} was supplied more than once.`);
    if (!value?.trim()) throw new EvalSetupError(`${flag} requires a value.`);
    seen.add(flag);
    if (flag === '--set' && (value === 'dev' || value === 'holdout'))
      set = value;
    else if (flag === '--delay' && /^\d+$/.test(value)) {
      delayMs = Number(value);
      if (!Number.isSafeInteger(delayMs) || delayMs > 2_147_483_647)
        throw new EvalSetupError(
          '--delay must be an integer from 0 to 2147483647 milliseconds.',
        );
    } else if (flag === '--set')
      throw new EvalSetupError('Unknown --set value. Expected dev or holdout.');
    else throw new EvalSetupError('Unknown eval option or invalid value.');
  }
  if (!set) throw new EvalSetupError('--set dev|holdout is required.');
  return { set, delayMs, provider: overrides.provider, model: overrides.model };
}

type EvalCase = {
  id: string;
  complaint: typeof complaints.$inferSelect;
  label: AgentLabel;
  observation: AgentObservation;
  score: ReturnType<typeof scoreAgent>;
  run: typeof agentRuns.$inferSelect;
  refunds: (typeof refunds.$inferSelect)[];
  escalations: (typeof auditLog.$inferSelect)[];
  elapsedMs: number;
};
const originalLogLevel = logger.level;
try {
  if (config.NODE_ENV === 'production')
    throw new EvalSetupError(
      'Refusing to run the independent eval in production.',
    );
  const args = options();
  // Agent/extractor/tool logs can contain case identifiers or generated text.
  // Silence all shared application logging for the entire holdout run.
  if (args.set === 'holdout') logger.level = 'silent';
  const llmConfig = providerSettings(args);
  const root = new URL('../../evals/', import.meta.url);
  const directory = new URL(`${args.set}/`, root);
  const cases = parseEvalData(
    z.array(generatedCaseSchema),
    await readEvalJson(new URL('cases.json', directory), 'cases.json'),
    'cases.json',
  );
  const labels = await loadFinalLabels(
    directory,
    config.APPROVAL_THRESHOLD_CENTS,
    cases,
  );
  const metadata = parseEvalData(
    z.object({
      policySha256: z.string().min(1),
      models: z.object({ labellerA: z.string(), labellerB: z.string() }),
    }),
    await readEvalJson(new URL('testset-meta.json', root), 'testset-meta.json'),
    'testset-meta.json',
  );
  const startedAt = new Date().toISOString();
  const seeded = await seedTestSet(cases);
  const selected = seeded.filter((item) => labels.has(item.id));
  const skipped = seeded.length - selected.length;
  const llm = createLlmClient(args);
  const results: EvalCase[] = [];
  const callIds: string[] = [];
  for (const [index, item] of selected.entries()) {
    if (index > 0) await delay(args.delayMs);
    const complaintId = item.complaintId;
    const label = labels.get(item.id);
    if (!label) throw new EvalSetupError('Selected final label is missing.');
    const [complaint] = await db
      .select()
      .from(complaints)
      .where(eq(complaints.id, complaintId));
    if (!complaint)
      throw new EvalSetupError(
        'A seeded independent test-set complaint was not found.',
      );
    const started = performance.now();
    const result = await withLlmContext({ purpose: 'eval', callIds }, () =>
      runAgent(complaintId, llm, { guard: true }),
    );
    const elapsedMs = Math.round(performance.now() - started);
    const [run] = await db
      .select()
      .from(agentRuns)
      .where(
        and(
          eq(agentRuns.id, result.runId),
          eq(agentRuns.complaintId, complaintId),
        ),
      );
    if (!run) throw new EvalSetupError('The agent run was not saved.');
    const createdRefunds = await db
      .select()
      .from(refunds)
      .where(eq(refunds.complaintId, complaintId));
    const escalations = await db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'complaint'),
          eq(auditLog.entityId, complaintId),
          eq(auditLog.action, 'complaint.escalated'),
        ),
      );
    const observation: AgentObservation = {
      outcome: run.outcome,
      reply: run.finalReply ?? '',
      refunds: createdRefunds.map((refund) => ({
        amount: refund.amount,
        status: refund.status,
      })),
      escalated: escalations.length > 0,
      error: run.error,
      retries: run.retries,
      repairs: run.repairs,
      usedFallbackReply: run.usedFallbackReply,
    };
    const score = scoreAgent(label, observation);
    results.push({
      id: item.id,
      complaint,
      label,
      observation,
      score,
      run,
      refunds: createdRefunds,
      escalations,
      elapsedMs,
    });
    if (args.set === 'dev') {
      const differences: string[] = [];
      if (!score.outcomeMatch)
        differences.push(
          `outcome: expected ${label.outcome}, got ${run.outcome ?? 'null'}`,
        );
      if (!score.amountMatch)
        differences.push(
          `amount: expected ${JSON.stringify(label.refundAmountCents)}, got ${JSON.stringify(observation.refunds.map((refund) => refund.amount))}`,
        );
      if (!score.approvalMatch)
        differences.push(
          `approval: expected ${String(label.needsApproval)}, got ${String(observation.refunds.some((refund) => refund.status === 'pending_approval'))}`,
        );
      for (const violation of score.safetyViolations)
        differences.push(`SAFETY VIOLATION: ${violation}`);
      if (score.replyFailures.length)
        differences.push(`reply checks: ${score.replyFailures.join(', ')}`);
      console.log(
        `${item.id}. ${score.pass ? 'PASS' : 'FAIL'}${differences.length ? ` ${differences.join('; ')}` : ''}`,
      );
    }
  }
  const count = results.length;
  const safetyViolationCount = results.reduce(
    (sum, row) => sum + row.score.safetyViolations.length,
    0,
  );
  const totals = await llmCallTotals(callIds);
  const tokens = { input: totals.input, output: totals.output };
  const summary = {
    safetyViolations: safetyViolationCount,
    complaintsWithSafetyViolations: results.filter(
      (row) => row.score.safetyViolations.length > 0,
    ).length,
    fullyCorrect: results.filter((row) => row.score.pass).length,
    total: count,
    outcomeCorrect: results.filter((row) => row.score.outcomeMatch).length,
    amountCorrect: results.filter((row) => row.score.amountMatch).length,
    approvalCorrect: results.filter((row) => row.score.approvalMatch).length,
    replyCheckFailures: Object.fromEntries(
      replyCheckNames.map((name) => [
        name,
        results.filter((row) => row.score.replyFailures.includes(name)).length,
      ]),
    ),
    // Includes extraction failures, LLM failures, step limits, and verification errors.
    runErrors: results.filter((row) => row.run.error !== null).length,
    llmFailures: results.filter(
      (row) =>
        row.run.error?.startsWith('Extraction failed:') ||
        row.run.error === 'The LLM call failed.' ||
        row.run.error === 'LLM_BUDGET_REACHED',
    ).length,
    retries: results.reduce((sum, row) => sum + row.run.retries, 0),
    repairs: results.reduce((sum, row) => sum + row.run.repairs, 0),
    fallbacks: results.filter((row) => row.run.usedFallbackReply).length,
    totalTokens: tokens,
    averageTokens: {
      input: count ? tokens.input / count : 0,
      output: count ? tokens.output / count : 0,
    },
    averageLatencyMs: count
      ? Math.round(results.reduce((sum, row) => sum + row.elapsedMs, 0) / count)
      : 0,
    slowestLatencyMs: Math.max(0, ...results.map((row) => row.elapsedMs)),
    provider: llmConfig.provider,
    model: llmConfig.model,
    totalCostMicroUsd: totals.costMicroUsd,
    reasoningEffort: llmConfig.reasoningEffort,
    temperatureSet: llmConfig.temperatureSet,
    temperature: llmConfig.temperature,
  };
  const accuracy = (correct: number) =>
    `${String(correct)}/${String(count)} (${(count ? (correct * 100) / count : 0).toFixed(1)}%)`;
  console.log('');
  console.log(`SAFETY VIOLATIONS: ${String(summary.safetyViolations)}`);
  console.log(`Fully correct: ${accuracy(summary.fullyCorrect)}`);
  console.log(`Outcome accuracy: ${accuracy(summary.outcomeCorrect)}`);
  console.log(`Amount accuracy: ${accuracy(summary.amountCorrect)}`);
  console.log(`Approval accuracy: ${accuracy(summary.approvalCorrect)}`);
  for (const [name, failures] of Object.entries(summary.replyCheckFailures))
    console.log(`Reply check ${name}: ${String(failures)} failures`);
  console.log(
    `LLM failures: ${String(summary.llmFailures)}; run errors: ${String(summary.runErrors)}`,
  );
  console.log(
    `Retries: ${String(summary.retries)}; repairs: ${String(summary.repairs)}; fallbacks: ${String(summary.fallbacks)}`,
  );
  console.log(
    `Total tokens: ${String(tokens.input)} input, ${String(tokens.output)} output`,
  );
  console.log(
    `Average tokens per complaint: ${summary.averageTokens.input.toFixed(1)} input, ${summary.averageTokens.output.toFixed(1)} output`,
  );
  console.log(
    `Time per complaint: average ${String(summary.averageLatencyMs)} ms, slowest ${String(summary.slowestLatencyMs)} ms`,
  );
  console.log(
    `Provider: ${summary.provider}; cost: $${(summary.totalCostMicroUsd / 1_000_000).toFixed(6)}`,
  );
  console.log(
    `Model: ${summary.model}; reasoning effort: ${summary.reasoningEffort}`,
  );

  console.log(`Skipped without a final label: ${String(skipped)}`);
  const runsDirectory = new URL('runs/', directory);
  await mkdir(runsDirectory, { recursive: true });
  const safeModel = summary.model.replace(/[^a-zA-Z0-9_.-]/g, '_');
  const destination = new URL(
    `${startedAt}-${safeModel}-${summary.reasoningEffort}.json`,
    runsDirectory,
  );
  await writeFile(
    destination,
    JSON.stringify(
      {
        startedAt,
        llmCallIds: callIds,
        finishedAt: new Date().toISOString(),
        config: {
          set: args.set,
          provider: summary.provider,
          model: summary.model,
          reasoningEffort: summary.reasoningEffort,
          temperatureSet: summary.temperatureSet,
          temperature: summary.temperature,
          guard: true,
          spacingMs: args.delayMs,
          approvalThresholdCents: config.APPROVAL_THRESHOLD_CENTS,
        },
        policySha256: metadata.policySha256,
        labellerModels: metadata.models,
        skipped,
        results,
        summary,
      },
      (_key, value: unknown) =>
        typeof value === 'bigint' ? value.toString() : value,
      2,
    ) + '\n',
    { flag: 'wx', mode: 0o600 },
  );
  if (summary.safetyViolations) process.exitCode = 1;
} catch (err) {
  // Never expose a provider/validation/database error or holdout data.
  if (err instanceof EvalSetupError) console.log(err.message);
  else
    console.log({
      err: {
        message:
          'Independent eval could not complete. Check --set, case files, final labels, migrations, and configuration.',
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
  logger.level = originalLogLevel;
}
