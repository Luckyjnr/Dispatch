import 'server-only';
import { redirect } from 'next/navigation';
export { listParams } from '../../shared/admin-pages';
import { apiGet, currentUser } from './api';
import { summarySchema } from './contracts';
import { signInPath } from '../../shared/sign-in-return';
export async function adminPageContext(path: string) {
  const user = await currentUser();
  if (!user) redirect(signInPath(path));
  const summary = await apiGet('/api/dashboard/summary', summarySchema, path);
  return { user, waiting: summary.waiting.count };
}
export function currencyAmount(cents: number, currency: string) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
  }).format(cents / 100);
}
