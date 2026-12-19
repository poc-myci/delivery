import type { Manifest } from './manifest.ts';
import type { Policy } from './policy.ts';
import type { App } from './registry.ts';

export interface Plan {
  app: string;
  image: string;
  path: string;
  environments: App['environments'];
  checks: { name: string; image: string; run: string; timeoutMinutes: number }[];
  smoke: Manifest['smoke'];
}

/** What the workflows will do for an app. Pure: the same inputs always give the same plan. */
export function plan({ app, image, path, environments }: App, { checks, smoke }: Manifest, policy: Policy): Plan {
  return {
    app,
    image,
    path,
    environments,
    checks: checks.map((check) => ({ timeoutMinutes: policy.defaultTimeoutMinutes, ...check })),
    smoke,
  };
}
