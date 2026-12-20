import { parse, stringify } from 'yaml';
import type { GitHub } from './github.ts';
import { GITOPS_REPO, pathOf } from './gitops.ts';
import type { App } from './registry.ts';
import { worked } from './restore.ts';
import { InputError } from './schema.ts';

/** What an approver fills in under "Run workflow". */
export interface Request {
  action: string;
  environment: string;
  /** To roll back: the release to go back to, or empty for the last good one. To allow releases again: the commit with the fix. */
  commit: string;
}

/** Who started the run, as GitHub says it. The app team's workflow cannot change this. */
export interface Caller {
  event: string;
  ref: string;
  defaultBranch: string;
  runner: string;
  /** Whoever started the run, and whoever ran it again. */
  people: string[];
}

/** Dev has no rollback: the next push replaces it anyway. */
const ENVIRONMENTS = ['staging', 'prod'];
export const ROLL_BACK = 'roll back';
export const RESUME = 'allow releases again';

/** One approver is enough, even for a change of their own: the release that comes back was approved before. */
export function authorise(app: App, { action, environment }: Request, { event, ref, defaultBranch, runner, people }: Caller): void {
  if (event !== 'workflow_dispatch') throw new InputError(`Only a person can roll back, and this run was started by ${event}.`);
  if (!defaultBranch || ref !== `refs/heads/${defaultBranch}`) throw new InputError('Start this from the default branch.');
  if (runner !== 'github-hosted') throw new InputError('This runs only on machines that GitHub hosts.');
  if (![ROLL_BACK, RESUME].includes(action)) throw new InputError(`"${action}" is not "${ROLL_BACK}" or "${RESUME}".`);
  if (!ENVIRONMENTS.includes(environment) || !(app.environments as string[]).includes(environment)) {
    throw new InputError(`${app.app} cannot be rolled back in "${environment}".`);
  }
  const approvers = app.approvers.map((login) => login.toLowerCase());
  const stranger = people.find((login) => !approvers.includes(login.toLowerCase()));
  if (stranger !== undefined || people.length === 0) {
    throw new InputError(`Only an approver of ${app.app} (${app.approvers.join(', ')}) can do this, and not ${stranger ?? 'nobody'}.`);
  }
}

interface File {
  content: string;
  sha: string;
}

/** Keeps the next release away from an environment after a rollback, or it would bring the bad change back. */
export interface Hold {
  bad: string;
  good: string;
  by: string;
  run: string;
  /**
   * The commit that an approver named as the fix. From then on, a release has to contain it. The hold stays, because
   * once the fix runs, every later release contains it anyway.
   */
  fix?: string;
}

export const holdPathOf = (app: string, environment: string): string => `holds/${environment}/${app}.yaml`;
const url = (path: string): string => `/repos/${GITOPS_REPO}/contents/${path}`;
const parsed = (file: File): any => parse(Buffer.from(file.content, 'base64').toString());

async function holdOf(api: GitHub, app: string, environment: string): Promise<{ file: File; hold: Hold } | undefined> {
  const file = await api.find<File>(url(holdPathOf(app, environment)));
  return file && { file, hold: parsed(file) as Hold };
}

/** Whether a commit of the app is, or has in its history, another one. */
async function contains(api: GitHub, app: App, commit: string, other: string): Promise<boolean> {
  if (commit === other) return true;
  const { status } = await api.get<{ status: string }>(`/repos/${app.repo}/compare/${other}...${commit}`);
  return status === 'ahead' || status === 'identical';
}

/** Throws when an approver has rolled the environment back, and the release does not have the fix that an approver named since. */
export async function requireNoHold(api: GitHub, app: App, environment: string, commit: string): Promise<void> {
  const held = await holdOf(api, app.app, environment);
  if (!held) return;
  const { bad, by, run, fix } = held.hold;
  if (fix) {
    if (await contains(api, app, commit, fix)) return;
    throw new InputError(`${environment} was rolled back from ${bad}, and takes only releases that have the fix ${fix}. This one does not.`);
  }
  throw new InputError(
    `${by} rolled ${environment} back from ${bad}, so it takes no releases: ${run}. Does this release have the fix? Then an approver runs the workflow "delivery" by hand with "${RESUME}" and the commit of the fix, and runs the failed jobs of this run again.`,
  );
}

export interface Target {
  image: string;
  /** The commit of the app. */
  commit: string;
  /** The commit in the GitOps repo that has the release. */
  release: string;
  /** This run has put it back already. */
  done: boolean;
}

/** The release to go back to. It worked in this environment before. The caller also checks that this was signed. */
export async function findTarget(api: GitHub, app: string, environment: string, wanted: string, run: string): Promise<Target> {
  if (wanted && !/^[0-9a-f]{7,40}$/.test(wanted)) throw new InputError(`"${wanted}" is not a commit. Use at least 7 of its characters, in lowercase.`);
  const path = pathOf(app, environment);
  const changes = await api.get<{ sha: string }[]>(`/repos/${GITOPS_REPO}/commits?path=${path}&per_page=100`);
  const [latest, ...older] = changes;
  const current = latest && (await api.find<File>(`${url(path)}?ref=${latest.sha}`));
  if (!current) throw new InputError(`${app} has no release in ${environment}.`);
  const now = parsed(current);

  const held = (await holdOf(api, app, environment))?.hold;
  const again = held?.run === run; // a run that failed halfway, and that somebody ran again
  if (again && now.commit === held.good) return { image: now.image, commit: now.commit, release: latest.sha, done: true };
  // After the fix was released, the hold is history.
  if (held && now.commit === held.good && !again && !wanted) throw new InputError(`${environment} was rolled back already, from ${held.bad} to ${held.good}. To go back further, name a commit.`);
  const commit = again ? held.good : wanted;
  if (commit && now.commit.startsWith(commit)) throw new InputError(`${environment} runs ${now.commit} already.`);

  for (const { sha } of older) {
    const file = await api.find<File>(`${url(path)}?ref=${sha}`);
    if (!file) continue;
    const record = parsed(file);
    if (commit ? !String(record.commit).startsWith(commit) : record.commit === now.commit) continue;
    if (await worked(api, app, environment, sha)) return { image: record.image, commit: record.commit, release: sha, done: false };
  }
  throw new InputError(`${app} has no earlier release${commit ? ` of ${commit}` : ''} that worked in ${environment}.`);
}

/** Holds the environment first, so that no release can slip in between. Returns the commit that has the release. */
export async function rollBack(reader: GitHub, writer: GitHub, app: string, environment: string, target: Target, by: string, run: string): Promise<string> {
  if (target.done) return target.release;
  const path = pathOf(app, environment);
  const [current, good, held] = await Promise.all([
    reader.find<File>(url(path)),
    reader.find<File>(`${url(path)}?ref=${target.release}`),
    holdOf(reader, app, environment),
  ]);
  if (!current || !good) throw new Error(`${path} does not exist`);
  const bad: string = parsed(current).commit;
  if (held?.hold.run !== run) {
    const hold: Hold = { bad, good: target.commit, by, run };
    await writer.put(url(holdPathOf(app, environment)), {
      message: `Hold ${app} in ${environment}\n\nBy: ${by}\nRun: ${run}`,
      content: Buffer.from(`# No release of this app reaches ${environment} until an approver allows it again.\n${stringify(hold)}`).toString('base64'),
      ...(held && { sha: held.file.sha }),
    });
  }
  const { commit } = await writer.put<{ commit: { sha: string } }>(url(path), {
    message: `Roll ${app} in ${environment} back\n\nBad: ${bad}\nGood: ${target.commit}\nBy: ${by}\nRun: ${run}`,
    content: Buffer.from(good.content, 'base64').toString('base64'), // without the line breaks that GitHub adds
    sha: current.sha,
  });
  return commit.sha;
}

/** Lets releases reach the environment again, if they have the fix. What runs there does not change. Returns the whole commit ID. */
export async function resume(reader: GitHub, writer: GitHub, app: App, environment: string, wanted: string, by: string, run: string): Promise<string> {
  const held = await holdOf(reader, app.app, environment);
  if (!held) throw new InputError(`${environment} takes releases of ${app.app} already.`);
  if (!/^[0-9a-f]{7,40}$/.test(wanted)) throw new InputError('Name the commit that has the fix, with at least 7 of its characters, in lowercase.');
  const { hold } = held;
  const { sha: fix } = await reader.get<{ sha: string }>(`/repos/${app.repo}/commits/${wanted}`);
  for (const old of [hold.bad, hold.good]) {
    if (await contains(reader, app, old, fix)) throw new InputError(`${fix} cannot be the fix, because ${old} has it already.`);
  }
  if (hold.fix === fix) return fix; // this run was started again
  await writer.put(url(holdPathOf(app.app, environment)), {
    message: `Allow releases of ${app.app} to ${environment} with the fix\n\nFix: ${fix}\nBy: ${by}\nRun: ${run}`,
    content: Buffer.from(`# Only a release of this app with the fix reaches ${environment}.\n${stringify({ ...hold, fix })}`).toString('base64'),
    sha: held.file.sha,
  });
  return fix;
}
