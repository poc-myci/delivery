/** The action "plan": reads delivery.yaml from the app's checkout and tells the workflow what to run. */
import { appendFileSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { parseManifest } from './manifest.ts';
import { plan, type Plan } from './plan.ts';
import { parsePolicy } from './policy.ts';
import { findApp, parseRegistry } from './registry.ts';
import { InputError } from './schema.ts';

// This file runs from actions/plan/dist, in a checkout of the platform repo at one commit.
const PLATFORM = join(import.meta.dirname, '../../..');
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

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** JSON has no line breaks, so a value cannot add an output of its own. */
const outputs = ({ checks, smoke, environments, image, path }: Plan): string =>
  Object.entries({ checks: JSON.stringify(checks), smoke: JSON.stringify(smoke), environments: JSON.stringify(environments), image, path })
    .map(([name, value]) => `${name}=${value}\n`)
    .join('');

const summary = ({ app, checks, environments }: Plan): string => `### Plan for ${app}

| | |
| --- | --- |
| Checks | ${checks.map(({ name }) => name).join(', ')} |
| Then | build, scan, smoke test |
| Environments | ${environments.join(' → ') || 'none'} |
`;

/** Keeps the whole message in one annotation. Without this, a line in it could be read as a command. */
const escape = (text: string): string => text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

try {
  const policy = parsePolicy(readFileSync(join(PLATFORM, 'policy/policy.yaml'), 'utf8'));
  const app = findApp(parseRegistry(readFileSync(join(PLATFORM, 'apps/apps.yaml'), 'utf8')), Number(env('GITHUB_REPOSITORY_ID')));
  const result = plan(app, parseManifest(readManifest(env('GITHUB_WORKSPACE'), app.path), policy), policy);
  appendFileSync(env('GITHUB_OUTPUT'), outputs(result));
  appendFileSync(env('GITHUB_STEP_SUMMARY'), summary(result));
} catch (err) {
  const message = err instanceof InputError ? err.message : `The platform failed, not your app: ${(err as Error).stack}`;
  console.log(`::error title=Plan::${escape(message)}`);
  process.exitCode = 1;
}
