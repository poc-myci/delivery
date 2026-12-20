import { z } from 'zod';
import { parseWith } from './schema.ts';

const Policy = z.strictObject({
  maxChecks: z.number().int().positive(),
  defaultTimeoutMinutes: z.number().int().positive(),
  maxTimeoutMinutes: z.number().int().positive(),
  maxWaiverDays: z.number().int().positive(),
});

export type Policy = z.infer<typeof Policy>;

export const parsePolicy = (yaml: string): Policy => parseWith(Policy, yaml, 'policy/policy.yaml');
