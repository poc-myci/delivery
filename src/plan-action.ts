/** The action "plan": reads delivery.yaml from the app's checkout and tells the workflow what to run. */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { addSummary, env, platformFile, registry, runAction, setOutputs } from './action.ts';
import { parseManifest } from './manifest.ts';
import { plan, type Plan } from './plan.ts';
import { parsePolicy } from './policy.ts';
import { findApp } from './registry.ts';
import { InputError } from './schema.ts';
import { activeWaivers } from './waivers.ts';

const MAX_MANIFEST_BYTES = 100_000;

/** The checkout is app code, so a link in it must not lead to a file outside it. */
function readManifest(workspace: string, path: string): string {
  let file: string;
  try {
    file = realpathSync(join(workspace, path, 'delivery.yaml'));
  } catch {
    throw new InputError(`There is no delivery.yaml in ${path === '.' ? 'the root of the repo' : path}.`);
  }
  const stat = statSync(file);
  if (!file.startsWith(realpathSync(workspace) + sep) || !stat.isFile()) throw new InputError('delivery.yaml must be a file in this repo.');
  if (stat.size > MAX_MANIFEST_BYTES) throw new InputError('delivery.yaml is too large.');
  return readFileSync(file, 'utf8');
}

const summary = ({ app, checks, environments, deploy }: Plan, waivers: string[]): string => `### Plan for ${app}

| | |
| --- | --- |
| Checks | ${checks.map(({ name }) => name).join(', ')} |
| Also | build, scan, smoke test |
| Vulnerabilities that the scan leaves out | ${waivers.join(', ') || 'none'} |
| Environments | ${environments.join(' → ') || 'none'} |
| Settings | ${environments.map((name) => {
  const { replicas, env } = deploy.runtime;
  return `${name}: ${replicas?.[name] ?? 1} × with ${Object.keys({ ...env?.all, ...env?.[name] }).join(', ') || 'no variables'}`;
}).join('<br>') || 'none'} |
| Who may call it | ${[...(deploy.access.public ? ['users, through the ingress gateway'] : []), ...deploy.access.callers].join(', ') || 'nobody but its own tests'} |
| After each deploy | ${deploy.postDeploy ? 'post-deployment tests' : 'nothing'} |
`;

await runAction('Plan', () => {
  const policy = parsePolicy(platformFile('policy/policy.yaml'));
  const apps = registry();
  const app = findApp(apps, Number(env('GITHUB_REPOSITORY_ID')));
  const result = plan(app, parseManifest(readManifest(env('GITHUB_WORKSPACE'), app.path), policy), policy, apps);
  const waivers = activeWaivers(app, policy, new Date().toISOString().slice(0, 10));
  const { checks, smoke, deploy, environments, image, path } = result;
  setOutputs({ checks: JSON.stringify(checks), smoke: JSON.stringify(smoke), deploy: JSON.stringify(deploy), environments: JSON.stringify(environments), image, path, waivers: waivers.join(' ') });
  addSummary(summary(result, waivers));
});
