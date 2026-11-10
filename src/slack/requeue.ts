import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { slackNotifications } from '../db/schema.js';
export async function requeueSkippedSlack(): Promise<number> {
  const rows = await db
    .update(slackNotifications)
    .set({ status: 'pending', attempts: 0, lastErrorCode: null, sentAt: null })
    .where(eq(slackNotifications.status, 'skipped'))
    .returning({ id: slackNotifications.id });
  return rows.length;
}
