import { z } from 'zod';
import type { Context } from 'hono';

export class ApiError extends Error {
  constructor(
    public readonly status: 400 | 401 | 403 | 404 | 409 | 415 | 429 | 500,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
export function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new ApiError(
      400,
      'INVALID_ARGUMENTS',
      'Check the request fields and try again.',
    );
  return parsed.data;
}
export async function jsonBody<T>(
  c: Context,
  schema: z.ZodType<T>,
): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json<unknown>();
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    throw new ApiError(
      400,
      'INVALID_JSON',
      'The request body must be valid JSON.',
    );
  }
  return validate(schema, raw);
}
export function query<T>(c: Context, schema: z.ZodType<T>): T {
  const values = c.req.queries();
  if (Object.values(values).some((value) => value.length !== 1))
    throw new ApiError(
      400,
      'INVALID_ARGUMENTS',
      'Send each query field only once.',
    );
  return validate(schema, c.req.query());
}
