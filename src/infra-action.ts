/**
 * The action "infra": checks, plans or applies the Terraform that an app has in infra/. The app's files are read as
 * data and may only name the platform's modules, so nothing that the app team wrote runs here.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { addSummary, env, input, platformFile as fileOf, registry, runAction, setOutputs } from './action.ts';
import { checkInfra, describePlan, namedIn, outputsOf, platformFile, requireFileNames, roleOf } from './infra.ts';
import type { Deploy } from './plan.ts';
import { findApp } from './registry.ts';
import { InputError } from './schema.ts';

const PARSER = 'tmccombs/hcl2json@sha256:ef5c94eddaf8c364c171f50de7ff22477d68ab787d080e9c43d5c6e0be01af3c'; // 0.6.9
const TERRAFORM = 'hashicorp/terraform@sha256:c2c17884347f9b5f3d71067a3ef1fb736f748979f89b35a2e4b5225735e7fe01'; // 1.11.3
const MAX_BYTES = 100_000;

/** Runs a container, and returns what it prints. */
function docker(args: string[], stdin = ''): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('docker', ['run', '--rm', '--interactive', ...args], { maxBuffer: 2 ** 26 }, (err, stdout, stderr) =>
      err ? reject(new InputError(`The Terraform in infra/ did not work:\n${(stderr || stdout || err.message).slice(-4000)}`)) : resolve(stdout));
    child.stdin!.on('error', () => {}); // it ended before it read everything, and the exit code says why
    child.stdin!.end(stdin);
  });
}

/** Undefined when the app has no infra/. A link must not lead to a file outside the checkout. */
async function readFiles(folder: string): Promise<Record<string, string> | undefined> {
  const stat = lstatSync(folder, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isDirectory()) throw new InputError('infra must be a folder.');
  const names = readdirSync(folder);
  requireFileNames(names);
  return Object.fromEntries(names.map((name) => {
    const file = lstatSync(join(folder, name));
    if (!file.isFile() || file.size > MAX_BYTES) throw new InputError(`infra/${name} must be a file of at most ${MAX_BYTES} bytes.`);
    return [name, readFileSync(join(folder, name), 'utf8')];
  }));
}

/** Proves to AWS which run this is. Terraform exchanges it for the role of this app and environment. */
async function identity(): Promise<string> {
  const response = await fetch(`${env('ACTIONS_ID_TOKEN_REQUEST_URL')}&audience=sts.amazonaws.com`, {
    headers: { authorization: `Bearer ${env('ACTIONS_ID_TOKEN_REQUEST_TOKEN')}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`GitHub gave this job no identity: ${response.status}`);
  const { value } = (await response.json()) as { value: string };
  console.log(`::add-mask::${value}`);
  return value;
}

const digestOf = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');

await runAction('Infrastructure', async () => {
  const app = findApp(registry(), Number(env('GITHUB_REPOSITORY_ID')));
  const mode = input('mode');
  const files = await readFiles(join(env('GITHUB_WORKSPACE'), app.path, 'infra'));

  const named = mode !== 'check' ? [] : Object.values((JSON.parse(input('deploy')) as Deploy).runtime.env ?? {})
    .flatMap((variables) => Object.values(variables ?? {}).flatMap(namedIn));
  if (!files) {
    if (named.length > 0) throw new InputError(`delivery.yaml uses the output "${named[0]}", but the app has no infra/.`);
    setOutputs(mode === 'check' ? { exists: 'false' } : { outputs: '{}' });
    return;
  }
  if (!app.infrastructure) throw new InputError('This app may not have infrastructure yet. Ask the platform team to set "infrastructure: true" in apps/apps.yaml.');

  const parsed: Record<string, Record<string, unknown>> = {};
  for (const [name, text] of Object.entries(files)) parsed[name] = JSON.parse(await docker(['--network', 'none', PARSER], text));
  const declared = checkInfra(parsed);
  const unknown = named.find((name) => !declared.includes(name));
  if (unknown) throw new InputError(`delivery.yaml uses the output "${unknown}", which infra/ does not have.`);

  const environment = mode === 'check' ? app.environments[0]! : input('environment');
  const work = mkdtempSync(join(env('RUNNER_TEMP'), 'infra-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(work, name), text);
  writeFileSync(join(work, 'platform.tf.json'), JSON.stringify(platformFile(app.app, app.repositoryId, environment)));
  writeFileSync(join(work, '.terraform.lock.hcl'), fileOf('policy/terraform.lock.hcl'));
  const container = ['--volume', `${work}:/infra`, '--workdir', '/infra', '--env', 'TF_IN_AUTOMATION=1'];
  const terraform = (...args: string[]) => docker([...container, TERRAFORM, ...args]);

  if (mode === 'check') {
    await terraform('init', '-backend=false', '-input=false', '-lockfile=readonly', '-no-color');
    await terraform('validate', '-no-color');
    setOutputs({ exists: 'true' });
    return;
  }

  const secret = mkdtempSync(join(env('RUNNER_TEMP'), 'identity-'));
  writeFileSync(join(secret, 'token'), await identity());
  container.push('--volume', `${secret}:/identity:ro`, '--env', 'AWS_WEB_IDENTITY_TOKEN_FILE=/identity/token',
    '--env', `AWS_ROLE_ARN=${roleOf(app.repositoryId, environment)}`, '--env', `AWS_ROLE_SESSION_NAME=run-${env('GITHUB_RUN_ID')}`);
  await terraform('init', '-input=false', '-lockfile=readonly', '-no-color');

  const plan = join(work, 'plan');
  const approved = process.env.INPUT_PLAN;
  if (approved) {
    // Another job of the app's run can replace the file, but not the digest.
    if (digestOf(approved) !== input('digest')) throw new InputError('The plan is not the one that was shown to the approver.');
    copyFileSync(approved, plan);
  } else {
    await terraform('plan', '-input=false', '-no-color', '-out=plan');
  }
  const description = describePlan(JSON.parse(await terraform('show', '-json', 'plan')));
  if (mode === 'plan') {
    mkdirSync(join(env('RUNNER_TEMP'), 'plan'));
    copyFileSync(plan, join(env('RUNNER_TEMP'), 'plan', 'plan'));
    setOutputs({ digest: digestOf(plan) });
    addSummary(`### Infrastructure of ${app.app} in ${environment}: what an approval will do\n\n${description}\n`);
    return;
  }
  // Terraform refuses a saved plan when something else changed the infrastructure since.
  await terraform('apply', '-input=false', '-no-color', 'plan');
  setOutputs({ outputs: JSON.stringify(outputsOf(JSON.parse(await terraform('output', '-json')))) });
  addSummary(`### Infrastructure of ${app.app} in ${environment}\n\n${description}\n`);
});
