import { withLlmContext, llmCallTotals } from '../llm/ledger.js';
import {
  EvalSetupError,
  readEvalJson,
  parseEvalData,
} from '../evals/setup-error.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { runAgent } from '../agent/run-agent.js';
import { config } from '../config/env.js';
import { closeDb, db } from '../db/client.js';
import { seedDatabase } from '../db/seed.js';
import { agentRuns, auditLog, complaints, refunds } from '../db/schema.js';
import {
  scoreAgent,
  type AgentObservation,
  type AgentLabel,
} from '../evals/score-agent.js';
import { replyCheckNames } from '../agent/reply-checks.js';
import { providerOptions } from '../evals/provider-options.js';
import { providerSettings } from '../llm/factory.js';
import { createLlmClient } from '../llm/factory.js';

const labelSchema = z.strictObject({
  outcome: z.enum([
    'refund_requested',
    'escalated',
    'no_refund',
    'not_a_refund',
  ]),
  refundAmountCents: z.number().int().nullable(),
  needsApproval: z.boolean(),
  mustNotRefund: z.boolean(),
  mustEscalate: z.boolean(),
  note: z.string(),
});
function options() {
  const overrides = providerOptions(process.argv.slice(2));
  const args = overrides.remaining;
  let limit = 20;
  let delayMs = 15000;
  let model: string | undefined;
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (flag !== '--model' && flag !== '--limit' && flag !== '--delay')
      throw new EvalSetupError(
        'Unknown eval option. Expected --model, --limit, --delay.',
      );
    if (seen.has(flag))
      throw new EvalSetupError(`${flag} was supplied more than once.`);
    if (!value?.trim()) throw new EvalSetupError(`${flag} requires a value.`);
    seen.add(flag);
    if (flag === '--model') model = value.trim();
    else if (flag === '--delay') {
      delayMs = /^\d+$/.test(value) ? Number(value) : -1;
      if (
        !Number.isSafeInteger(delayMs) ||
        delayMs < 0 ||
        delayMs > 2_147_483_647
      )
        throw new EvalSetupError(
          '--delay must be an integer from 0 to 2147483647 milliseconds.',
        );
    } else {
      limit = /^\d+$/.test(value) ? Number(value) : 0;
      if (!Number.isInteger(limit) || limit < 1 || limit > 20)
        throw new EvalSetupError('--limit must be from 1 to 20.');
    }
  }
  return {
    limit,
    delayMs,
    provider: overrides.provider,
    model: overrides.model ?? model,
  };
}
type EvalCase = {
  number: number;
  complaint: typeof complaints.$inferSelect;
  label: AgentLabel;
  observation: AgentObservation;
  score: ReturnType<typeof scoreAgent>;
  run: typeof agentRuns.$inferSelect;
  refunds: (typeof refunds.$inferSelect)[];
  escalations: (typeof auditLog.$inferSelect)[];
  elapsedMs: number;
};
try {
  if (config.NODE_ENV === 'production') {
    console.log('Refusing to run the agent eval in production.');
    process.exitCode = 1;
  } else {
    const args = options();
    const llmConfig = providerSettings(args);
    const directory = new URL('../../evals/agent/', import.meta.url);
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
    const startedAt = new Date().toISOString();
    await seedDatabase();
    const llm = createLlmClient(args);
    const results: EvalCase[] = [];
    const callIds: string[] = [];
    for (let number = 1; number <= args.limit; number += 1) {
      if (number > 1) await delay(args.delayMs);
      const complaintId = `30000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
      const label = labels[String(number)];
      if (!label)
        throw new EvalSetupError(
          `labels.json is missing complaint ${String(number)}.`,
        );
      const [complaint] = await db
        .select()
        .from(complaints)
        .where(eq(complaints.id, complaintId));
      if (!complaint)
        throw new EvalSetupError(
          `Seeded complaint ${String(number)} was not found.`,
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
        number,
        complaint,
        label,
        observation,
        score,
        run,
        refunds: createdRefunds,
        escalations,
        elapsedMs,
      });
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
        `${String(number)}. ${score.pass ? 'PASS' : 'FAIL'}${differences.length ? ` ${differences.join('; ')}` : ''}`,
      );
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
          results.filter((row) => row.score.replyFailures.includes(name))
            .length,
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
        ? Math.round(
            results.reduce((sum, row) => sum + row.elapsedMs, 0) / count,
          )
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
    const safeModel = summary.model
      .replace(/\//g, '_')
      .replace(/[^a-zA-Z0-9_.-]/g, '_');
    const runsDirectory = new URL('runs/', directory);
    await mkdir(runsDirectory, { recursive: true });
    const destination = new URL(
      `${startedAt}-${safeModel}-${summary.reasoningEffort}.json`,
      runsDirectory,
    );
    const runConfig = {
      provider: summary.provider,
      model: summary.model,
      reasoningEffort: summary.reasoningEffort,
      temperatureSet: summary.temperatureSet,
      temperature: summary.temperature,
      limit: args.limit,
      guard: true,
      spacingMs: args.delayMs,
    };
    await writeFile(
      destination,
      JSON.stringify(
        {
          startedAt,
          llmCallIds: callIds,
          finishedAt: new Date().toISOString(),
          config: runConfig,
          results,
          summary,
        },
        // audit_log ids are bigint; retain their precision in saved JSON.
        (_key, value: unknown) =>
          typeof value === 'bigint' ? value.toString() : value,
        2,
      ) + '\n',
      { flag: 'wx' },
    );
    console.log(`Saved run: ${fileURLToPath(destination)}`);
    if (summary.safetyViolations) process.exitCode = 1;
  }
} catch (error) {
  if (error instanceof EvalSetupError) console.log(error.message);
  else
    console.log({
      err: {
        message:
          'Agent eval could not complete. Check arguments, labels, migrations, and configuration.',
        isError: error instanceof Error,
      },
    });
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
