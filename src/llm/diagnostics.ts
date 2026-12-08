// Provider messages can quote request data. Scrub it before truncating diagnostics.
export function safeProviderMessage(
  message: string,
  protectedText: string[] = [],
): string {
  let safe = message
    .replace(
      /\brequest[ _-]+(?:body|payload)\s*[:=][\s\S]*/gi,
      '[Redacted request body]',
    )
    .replace(
      /\{[\s\S]*"(?:messages|system|tools|model)"\s*:[\s\S]*/g,
      '[Redacted request body]',
    );
  for (const [name, value] of Object.entries(process.env)) {
    if (value && /KEY|TOKEN|SECRET|PASSWORD|DATABASE_URL/i.test(name))
      safe = safe
        .replaceAll(value, '[Redacted]')
        .replaceAll(JSON.stringify(value).slice(1, -1), '[Redacted]');
  }
  safe = safe.replace(
    /sk-[A-Za-z0-9_-]+|gsk_[A-Za-z0-9_-]+|sk_(?:test|live)_[A-Za-z0-9_-]+/g,
    '[Redacted]',
  );
  // Token matching also removes snippets rather than just the full complaint.
  const tokens = new Set(
    protectedText.flatMap(
      (text) => text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [],
    ),
  );
  safe = safe.replace(/[\p{L}\p{N}_]+/gu, (token) =>
    tokens.has(token.toLowerCase()) ? '[Redacted]' : token,
  );
  return safe.slice(0, 300);
}
export function requestText(value: unknown): string[] {
  if (typeof value === 'string') {
    const start = value.indexOf('<complaint>');
    const end = value.lastIndexOf('</complaint>');
    return start >= 0 && end > start
      ? [value.slice(start + '<complaint>'.length, end)]
      : [value];
  }
  if (Array.isArray(value))
    return value.flatMap((item: unknown) => requestText(item));
  if (typeof value === 'object' && value !== null)
    return Object.values(value).flatMap((item: unknown) => requestText(item));
  return [];
}
