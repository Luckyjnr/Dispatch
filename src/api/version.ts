/** Health never echoes arbitrary environment data, paths, keys or revision files. */
export function publicVersion(value: string | undefined): string | null {
  return value && /^(?:[a-f0-9]{7,12}|[a-f0-9]{40})$/.test(value)
    ? value.slice(0, 12)
    : null;
}
