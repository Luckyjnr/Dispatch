import { z } from 'zod';
import {
  evaluationSummarySchema,
  publicEvaluationHistorySchema,
} from '../../shared/admin-pages.js';

export const agentPaths = [
  'src/agent/', // Extraction, prompts, tools, guardrails, replies and outcome rules.
  'src/llm/', // Model/provider settings, output parsing, retries, prices and budget.
  'src/refunds/', // Amount checks, reservations, approvals, claims and idempotency.
  'src/settings/', // The saved approval threshold and its bounds.
  'src/config/env.ts', // Model and safety defaults/validation.
  'src/db/client.ts', // Database selection and access.
  'src/db/schema.ts', // Refund constraints and saved settings.
  'drizzle/', // Database migrations can change money-safety constraints.
  'shared/complaint-facts.ts', // Extraction contract and field meanings.
  'shared/approval-limit.ts', // Approval threshold bounds.
  'shared/problem-labels.ts', // Reasons used by agent replies and tools.
  'docs/refund-policy.md', // Policy used to label evaluations.
  'package.json', // Backend dependencies can change provider or tool behavior.
  'pnpm-lock.yaml', // Exact versions, including provider SDKs and Zod.
  'pnpm-workspace.yaml', // Dependency overrides and install policy.
  'tsconfig.json', // TypeScript build/runtime semantics.
  'tsconfig.build.json', // Production TypeScript build settings.
] as const;
export const summaryFiles = {
  practice: 'data/public-evaluations/practice.json',
  new: 'data/public-evaluations/new.json',
  hidden: 'data/public-evaluations/hidden-summary.json',
} as const;
export type EvalSet = keyof typeof summaryFiles;
export type ReleaseSummary = z.infer<typeof evaluationSummarySchema>;
export class ReleaseGateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReleaseGateError';
  }
}
export function affectsAgent(path: string): boolean {
  return agentPaths.some((protectedPath) =>
    protectedPath.endsWith('/')
      ? path.startsWith(protectedPath)
      : path === protectedPath,
  );
}
export function parseReleaseSummary(
  set: EvalSet,
  text: string,
): ReleaseSummary {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    throw new ReleaseGateError(
      `The committed ${set} eval summary is not valid JSON.`,
    );
  }
  const parsed =
    set === 'hidden'
      ? evaluationSummarySchema.safeParse(raw)
      : publicEvaluationHistorySchema.safeParse(raw);
  if (!parsed.success)
    throw new ReleaseGateError(
      `The committed ${set} eval summary has an invalid structure.`,
    );
  const latest = Array.isArray(parsed.data)
    ? parsed.data.toSorted((a, b) => b.date.localeCompare(a.date))[0]
    : parsed.data;
  if (!latest || latest.total < 1)
    throw new ReleaseGateError(
      `The committed ${set} eval summary has no evaluated cases.`,
    );
  return latest;
}
export function assessSafety(
  entries: {
    set: EvalSet;
    summary: ReleaseSummary;
    changedPaths: readonly string[];
  }[],
): string[] {
  const errors: string[] = [];
  for (const set of Object.keys(summaryFiles) as EvalSet[]) {
    const entry = entries.find((value) => value.set === set);
    if (!entry) {
      errors.push(
        `Missing committed ${set} eval summary: ${summaryFiles[set]}.`,
      );
      continue;
    }
    if (entry.summary.safetyViolations > 0)
      errors.push(
        `The latest ${set} eval has ${String(entry.summary.safetyViolations)} unsafe decisions. Deployment stopped.`,
      );
    if (
      entry.changedPaths.some(affectsAgent) &&
      !errors.includes(
        'Agent changed since the last eval run. Run the evals, commit the summary, then deploy.',
      )
    )
      errors.push(
        'Agent changed since the last eval run. Run the evals, commit the summary, then deploy.',
      );
  }
  return errors;
}
