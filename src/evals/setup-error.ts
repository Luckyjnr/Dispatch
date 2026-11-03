import { readFile } from 'node:fs/promises';
import { z } from 'zod';

// Only messages written by our setup checks may be printed without redaction.
export class EvalSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvalSetupError';
  }
}

export async function readEvalJson(file: URL, name: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      err.code === 'ENOENT'
    ) {
      throw new EvalSetupError(`${name} was not found.`);
    }
    throw err;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    throw new EvalSetupError(`${name} is not valid JSON.`);
  }
}

export function parseEvalData<T>(
  schema: z.ZodType<T>,
  raw: unknown,
  name: string,
  complaintLabels = false,
): T {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const fields = new Set<string>();
  function collect(value: unknown) {
    if (typeof value !== 'object' || value === null) return;
    if (
      'properties' in value &&
      typeof value.properties === 'object' &&
      value.properties !== null
    ) {
      Object.keys(value.properties).forEach((key) => fields.add(key));
    }
    for (const child of Object.values(value)) {
      if (Array.isArray(child)) child.forEach(collect);
      else collect(child);
    }
  }
  collect(z.toJSONSchema(schema));
  const path = issue?.path ?? [];
  const field = path.find(
    (part): part is string => typeof part === 'string' && fields.has(part),
  );
  const complaint =
    complaintLabels &&
    typeof path[0] === 'string' &&
    /^(?:[1-9]|1\d|20)$/.test(path[0])
      ? ` for complaint ${path[0]}`
      : '';
  let value: unknown = raw;
  for (const part of path) {
    value =
      typeof value === 'object' && value !== null && typeof part !== 'symbol'
        ? (value as Record<string | number, unknown>)[part]
        : undefined;
  }
  const missing = value === undefined;
  throw new EvalSetupError(
    field
      ? `${name} ${missing ? 'is missing' : 'has an invalid'} ${field}${complaint}.`
      : `${name} has an invalid structure${complaint}.`,
  );
}
