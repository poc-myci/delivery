import { parse } from 'yaml';
import { z } from 'zod';

export const Name = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/, 'must be lowercase letters, digits and dashes, at most 50');

/** An error that the reader can fix. Its message is shown without a stack trace. */
export class InputError extends Error {
  override name = 'InputError';
}

export function parseWith<T extends z.ZodType>(schema: T, yaml: string, file: string): z.infer<T> {
  let raw: unknown;
  try {
    raw = parse(yaml);
  } catch (err) {
    throw new InputError(`${file} is not valid YAML: ${(err as Error).message}`);
  }
  const result = schema.safeParse(raw);
  if (!result.success) throw new InputError(`${file} is not valid:\n${z.prettifyError(result.error)}`);
  return result.data;
}
