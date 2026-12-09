import { apiErrorSchema } from './contracts';

async function writeJson(
  method: 'POST' | 'PUT',
  path: string,
  body: Record<string, unknown> = {},
) {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const raw: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = apiErrorSchema.safeParse(raw);
    return {
      ok: false as const,
      status: response.status,
      message: parsed.success
        ? parsed.data.error.message
        : 'The request could not be completed. Please try again.',
    };
  }
  return { ok: true as const, data: raw };
}

export function postJson(path: string, body: Record<string, unknown> = {}) {
  return writeJson('POST', path, body);
}
export function putJson(path: string, body: Record<string, unknown>) {
  return writeJson('PUT', path, body);
}
