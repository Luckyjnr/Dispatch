function hasControlCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 32 || code === 127) return true;
  }
  return false;
}
// Used on both sides of sign-in; never pass an untrusted destination to a redirect.
export function safeSignInReturn(value: unknown): string {
  if (typeof value !== 'string') return '/dashboard';
  let decoded = value;
  try {
    for (let i = 0; i < 3; i += 1) {
      if (
        !decoded.startsWith('/') ||
        decoded.startsWith('//') ||
        decoded.includes('\\') ||
        hasControlCharacters(decoded)
      )
        return '/dashboard';
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    }
    const target = new URL(decoded, 'https://dispatch.invalid');
    if (
      target.origin !== 'https://dispatch.invalid' ||
      target.pathname.startsWith('//')
    )
      return '/dashboard';
  } catch {
    return '/dashboard';
  }
  return value;
}
export function signInPath(next: string): string {
  return `/login?${new URLSearchParams({ next: safeSignInReturn(next) }).toString()}`;
}
