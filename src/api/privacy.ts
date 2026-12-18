export function hideAddresses(value: string): string {
  return value.replace(
    /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
    '[address hidden]',
  );
}
/** Keep the response shape and dates; redact addresses in every viewer-visible field. */
export function withoutEmailAddresses<T>(value: T): T {
  if (typeof value === 'string') return hideAddresses(value) as T;
  if (value instanceof Date) return value;
  if (Array.isArray(value))
    return value.map((entry: unknown) => withoutEmailAddresses(entry)) as T;
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]: [string, unknown]) => [
        hideAddresses(key),
        withoutEmailAddresses(entry),
      ]),
    ) as T;
  return value;
}
