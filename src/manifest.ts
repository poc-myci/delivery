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

const perEnvironment = <T extends z.ZodType>(value: T) => ({ dev: value.optional(), staging: value.optional(), prod: value.optional() });
// No line breaks and the like, which the smoke test could not pass on.
const Variables = z.record(z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'must be uppercase letters, digits and underscores'), z.string().regex(/^\P{Cc}*$/u, 'must be one line').max(1000));
const amount = (unit: string) => z.string().regex(new RegExp(`^[1-9]\\d{0,5}${unit}$`), `must be a whole number and ${unit}, such as 100${unit}`);

/** How the app runs. The approval of a release covers it. It is public, so nothing in it may be secret. */
const Runtime = z.strictObject({
  replicas: z.strictObject(perEnvironment(z.number().int().min(1))).optional(),
  resources: z.strictObject({ cpu: amount('m'), memory: amount('Mi') }).optional(),
  env: z.strictObject({ all: Variables.optional(), ...perEnvironment(Variables) }).optional(),
});

/** Who may call the app, in every environment. Without it, only its own tests may. */
const Access = z.strictObject({
  public: z.boolean().optional(),
  callers: z.array(Name).max(50).optional(),
});

/**
 * What an app team may write in delivery.yaml. The objects are strict: something that the
 * platform does not support, or decides itself, is an error. Ignoring it would mislead.
 */
const Manifest = z.strictObject({
  checks: z.array(Check).min(1),
  smoke: Smoke,
  postDeploy: PostDeploy.optional(),
  access: Access.optional(),
  runtime: Runtime.optional(),
});

export type Manifest = z.infer<typeof Manifest>;

export function parseManifest(yaml: string, policy: Policy): Manifest {
  const schema = Manifest.superRefine(({ checks, postDeploy, runtime = {} }, ctx) => {
    if (checks.length > policy.maxChecks) {
      ctx.addIssue({ code: 'custom', path: ['checks'], message: `at most ${policy.maxChecks} checks are allowed` });
    }
    if ((postDeploy?.timeoutMinutes ?? 0) > policy.maxTimeoutMinutes) {
      ctx.addIssue({ code: 'custom', path: ['postDeploy', 'timeoutMinutes'], message: `at most ${policy.maxTimeoutMinutes} minutes are allowed` });
    }
    const limit = (path: string[], value: number, max: number, unit: string) => {
      if (value > max) ctx.addIssue({ code: 'custom', path: ['runtime', ...path], message: `at most ${max}${unit} is allowed` });
    };
    for (const [environment, count] of Object.entries(runtime.replicas ?? {})) limit(['replicas', environment], count ?? 0, policy.maxReplicas, '');
    limit(['resources', 'cpu'], Number.parseInt(runtime.resources?.cpu ?? '0'), policy.maxCpuMillicores, 'm');
    limit(['resources', 'memory'], Number.parseInt(runtime.resources?.memory ?? '0'), policy.maxMemoryMi, 'Mi');
    const { env = {} } = runtime;
    for (const [environment, variables] of Object.entries(env)) limit(['env', environment], Object.keys(variables ?? {}).length, policy.maxVariables, ' variables');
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
