import { z } from 'zod';
import { InputError, Name, parseWith } from './schema.ts';

/** In promotion order. */
export const ENVIRONMENTS = ['dev', 'staging', 'prod'] as const;

const App = z
  .strictObject({
    app: Name,
    repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
    repositoryId: z.number().int().positive(),
    path: z.string().regex(/^[\w-]+(\/[\w-]+)*$/, 'must be a relative directory').default('.'),
    image: z.string().regex(/^ghcr\.io\/[a-z0-9-]+\/[a-z0-9-]+$/),
    environments: z.array(z.enum(ENVIRONMENTS)),
    approvers: z.array(z.string().min(1)),
    baseline: z.string().regex(/^[0-9a-f]{40}$/, 'must be a full commit ID').optional(),
  })
  .superRefine(({ environments, approvers }, ctx) => {
    if (environments.some((name, i) => name !== ENVIRONMENTS[i])) {
      ctx.addIssue({ code: 'custom', path: ['environments'], message: `must follow the order ${ENVIRONMENTS.join(', ')}, without gaps` });
    }
    if (environments.length > 1 && approvers.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['approvers'], message: 'staging and prod need at least one approver' });
    }
  });

const Registry = z.strictObject({ apps: z.array(App) }).superRefine(({ apps }, ctx) => {
  for (const field of ['app', 'repo', 'repositoryId', 'image'] as const) {
    const seen = new Set<string | number>();
    apps.forEach((app, i) => {
      if (seen.has(app[field])) ctx.addIssue({ code: 'custom', path: ['apps', i, field], message: `${app[field]} is used twice` });
      seen.add(app[field]);
    });
  }
});

export type App = z.infer<typeof App>;

export const parseRegistry = (yaml: string): App[] => parseWith(Registry, yaml, 'apps/apps.yaml').apps;

export function findApp(apps: App[], repositoryId: number): App {
  const app = apps.find((candidate) => candidate.repositoryId === repositoryId);
  if (!app) throw new InputError(`The repo with ID ${repositoryId} is not registered. Add it to apps/apps.yaml in the delivery repo.`);
  return app;
}
