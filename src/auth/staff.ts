import type { db } from '../db/client.js';
import { users } from '../db/schema.js';
export async function staffDirectory(reader: Pick<typeof db, 'select'>) {
  const rows = await reader
    .select({ email: users.email, name: users.displayName })
    .from(users);
  return new Map(rows.map((row) => [row.email.toLowerCase(), row.name]));
}
export function staffName(
  identity: string | null,
  directory: ReadonlyMap<string, string>,
): string | null {
  if (!identity) return null;
  return (
    directory.get(identity.toLowerCase()) ??
    (identity.includes('@') ? 'Team member' : identity)
  );
}
function staffText(
  value: string,
  directory: ReadonlyMap<string, string>,
): string {
  for (const [email, name] of directory) {
    const pattern = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    value = value.replace(new RegExp(pattern, 'gi'), () => name);
  }
  return value;
}
export function withoutStaffEmails(
  value: unknown,
  directory: ReadonlyMap<string, string>,
): unknown {
  if (typeof value === 'string') return staffText(value, directory);
  if (Array.isArray(value))
    return value.map((entry: unknown) => withoutStaffEmails(entry, directory));
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]: [string, unknown]) => [
        staffText(key, directory),
        withoutStaffEmails(entry, directory),
      ]),
    );
  return value;
}
