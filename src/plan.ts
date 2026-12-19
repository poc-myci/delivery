import type { Manifest } from './manifest.ts';
import type { Policy } from './policy.ts';
import type { App } from './registry.ts';

/** What the GitOps repo has to know about an app, next to its image. */
export interface Deploy {
  port: number;
  path: string;
  postDeploy?: { run: string; timeoutMinutes: number };
}

export interface Plan {
  app: string;
  image: string;
  path: string;
  environments: App['environments'];
  checks: { name: string; image: string; run: string; timeoutMinutes: number }[];
  smoke: Manifest['smoke'];
  deploy: Deploy;
}

/** What the workflows will do for an app. Pure: the same inputs always give the same plan. */
export function plan({ app, image, path, environments }: App, { checks, smoke, postDeploy }: Manifest, policy: Policy): Plan {
  return {
    app,
    image,
    path,
    environments,
    checks: checks.map((check) => ({ timeoutMinutes: policy.defaultTimeoutMinutes, ...check })),
    smoke,
    deploy: { ...smoke, ...(postDeploy && { postDeploy: { timeoutMinutes: policy.defaultTimeoutMinutes, ...postDeploy } }) },
  };
}
