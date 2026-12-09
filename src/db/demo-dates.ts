import { AsyncLocalStorage } from 'node:async_hooks';
const day = 24 * 60 * 60 * 1000;
const hour = 60 * 60 * 1000;
const demoTime = new AsyncLocalStorage<Date>();
// Scope historical creation times to demo work. Billing, locks, retry ages and
// actual delivery timestamps always retain their real clocks.
export function withDemoTime<T>(at: Date, work: () => Promise<T>): Promise<T> {
  if (!Number.isFinite(at.getTime()) || at.getTime() > Date.now())
    throw new Error('Demo timestamps must not be in the future.');
  return demoTime.run(at, work);
}
export function demoCreatedAt(): Date | undefined {
  return demoTime.getStore();
}
export function demoDates(now: Date) {
  const nowMs = now.getTime();
  const today = Math.floor((nowMs + hour) / day) * day - hour; // Africa/Lagos.
  // Complaint 6 follows the already-paid refund, which is three days old.
  const ages = [6, 5, 4, 4, 3, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 0, 0, 0, 0];
  const complaints = ages.map((age, index) => {
    const start = today - age * day;
    const end = age === 0 ? nowMs : start + 20 * hour;
    const window = Math.min(6 * hour, end - start);
    const group = ages.filter((value) => value === age).length;
    const position =
      ages.slice(0, index).filter((value) => value === age).length + 1;
    return new Date(end - window + (window * position) / (group + 1));
  });
  return {
    createdAt: new Date(nowMs - 8 * day),
    refundedAt: new Date(nowMs - 3 * day),
    complaints,
  };
}
