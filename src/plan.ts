import { fillIn } from './infra.ts';
import type { Manifest } from './manifest.ts';
import type { Policy } from './policy.ts';
import type { App } from './registry.ts';

interface Basics {
  port: number;
  path: string;
  postDeploy?: { run: string; timeoutMinutes: number };
}

/** What the GitOps repo has to know about an app, next to its image, for all its environments. */
export interface Deploy extends Basics {
  runtime: NonNullable<Manifest['runtime']>;
}

/** The same for one environment. The platform signs this, and the cluster compares a pod with it. */
export interface Settings extends Basics {
  replicas: number;
  resources?: { cpu: string; memory: string };
  env: Record<string, string>;
}

/** outputs are those of the app's Terraform in this environment. */
export function settingsOf({ runtime, ...basics }: Deploy, environment: string, outputs: Record<string, string>): Settings {
  const { replicas, resources, env } = runtime;
  const name = environment as App['environments'][number];
  return { ...basics, replicas: replicas?.[name] ?? 1, ...(resources && { resources }), env: fillIn({ ...env?.all, ...env?.[name] }, outputs) };
}

export interface Plan {
  app: string;
  image: string;
  path: string;
  environments: App['environments'];
  checks: { name: string; image: string; run: string; timeoutMinutes: number }[];
  smoke: Manifest['smoke'] & { env: Record<string, string> };
  deploy: Deploy;
}

/** What the workflows will do for an app. Pure: the same inputs always give the same plan. */
export function plan({ app, image, path, environments }: App, { checks, smoke, postDeploy, runtime = {} }: Manifest, policy: Policy): Plan {
  return {
    app,
    image,
    path,
    environments,
    checks: checks.map((check) => ({ timeoutMinutes: policy.defaultTimeoutMinutes, ...check })),
    smoke: { ...smoke, env: runtime.env?.all ?? {} }, // it runs in no environment
    deploy: { ...smoke, runtime, ...(postDeploy && { postDeploy: { timeoutMinutes: policy.defaultTimeoutMinutes, ...postDeploy } }) },
  };
}
