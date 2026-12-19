import { z } from 'zod';
import type { Policy } from './policy.ts';
import { Name, parseWith } from './schema.ts';

const Check = z.strictObject({
  name: Name,
  // A leading dash would make Docker read it as an option.
  image: z.string().regex(/^[a-z0-9][\w.\-/:@]*$/i, 'must be an image name, such as node:22').max(300),
  run: z.string().trim().min(1).max(10_000),
  timeoutMinutes: z.number().int().positive().optional(),
});

const Smoke = z.strictObject({
  port: z.number().int().min(1).max(65_535),
  path: z.string().regex(/^\/[\w.\-/]*$/, 'must start with "/" and contain only letters, digits and . _ - /').max(200),
});

/** Runs in the cluster after every deploy, from the app's own image. */
const PostDeploy = z.strictObject({
  run: z.string().trim().min(1).max(10_000),
  timeoutMinutes: z.number().int().positive().optional(),
});

/**
 * What an app team may write in delivery.yaml. The objects are strict: something that the
 * platform does not support, or decides itself, is an error. Ignoring it would mislead.
 */
const Manifest = z.strictObject({
  checks: z.array(Check).min(1),
  smoke: Smoke,
  postDeploy: PostDeploy.optional(),
});

export type Manifest = z.infer<typeof Manifest>;

export function parseManifest(yaml: string, policy: Policy): Manifest {
  const schema = Manifest.superRefine(({ checks, postDeploy }, ctx) => {
    if (checks.length > policy.maxChecks) {
      ctx.addIssue({ code: 'custom', path: ['checks'], message: `at most ${policy.maxChecks} checks are allowed` });
    }
    if ((postDeploy?.timeoutMinutes ?? 0) > policy.maxTimeoutMinutes) {
      ctx.addIssue({ code: 'custom', path: ['postDeploy', 'timeoutMinutes'], message: `at most ${policy.maxTimeoutMinutes} minutes are allowed` });
    }
    const seen = new Set<string>();
    checks.forEach(({ name, timeoutMinutes = 0 }, i) => {
      if (seen.has(name)) ctx.addIssue({ code: 'custom', path: ['checks', i, 'name'], message: `duplicate name "${name}"` });
      seen.add(name);
      if (timeoutMinutes > policy.maxTimeoutMinutes) {
        ctx.addIssue({ code: 'custom', path: ['checks', i, 'timeoutMinutes'], message: `at most ${policy.maxTimeoutMinutes} minutes are allowed` });
      }
    });
  });
  return parseWith(schema, yaml, 'delivery.yaml');
}
