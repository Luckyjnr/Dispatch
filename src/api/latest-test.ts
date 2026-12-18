import { readEvaluations } from './evaluations.js';
export type LatestTest = {
  correct: number;
  total: number;
  safetyViolations: number;
  date: string;
} | null;
/** The dashboard uses the same published aggregates as the Tests page. */
export async function readLatestTest(): Promise<LatestTest> {
  const data = await readEvaluations();
  const latest = data.sets.find((set) => set.key === 'hidden')?.history[0];
  return latest
    ? {
        correct: latest.correct,
        total: latest.total,
        safetyViolations: latest.safetyViolations,
        date: latest.date,
      }
    : null;
}
