import { parse, stringify } from 'yaml';
import type { GitHub } from './github.ts';
import type { Promotion } from './promotion.ts';

export const GITOPS_REPO = 'poc-myci/gitops';
/** The form of a record. The chart in the repo clusters refuses one that it does not know. */
const VERSION = 1;

export const pathOf = (app: string, environment: string): string => `releases/${environment}/${app}.yaml`;

interface File {
  content: string;
  sha: string;
}

const read = (api: GitHub, app: string, environment: string): Promise<File | undefined> =>
  api.find<File>(`/repos/${GITOPS_REPO}/contents/${pathOf(app, environment)}`);

const textOf = (file: File): string => Buffer.from(file.content, 'base64').toString();

/** What an environment runs now. */
export interface Current {
  commit: string;
  /** The URL of the run that released it. */
  run: string;
}

/** Undefined before the first promotion. */
export async function currentRelease(api: GitHub, app: string, environment: string): Promise<Current | undefined> {
  const file = await read(api, app, environment);
  if (!file) return undefined;
  const { commit, run } = parse(textOf(file)) ?? {};
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) throw new Error(`${pathOf(app, environment)} does not say which commit it runs`);
  return { commit, run: String(run) };
}

/**
 * What an environment should run. The chart in the repo clusters decides how.
 * "first" is for the chart: Argo Rollouts does not test the first version, which has nothing to replace.
 */
export function recordOf({ app, environment, image, digest, deploy, commit, run }: Promotion, first: boolean): string {
  const { port, path, postDeploy } = deploy;
  const record = { version: VERSION, app, environment, image: `${image}@${digest}`, commit, run, port, path, first, ...(postDeploy && { postDeploy }) };
  // Helm reads YAML 1.1, where a plain "yes" is not a text.
  return `# Written by the delivery platform. To roll back, run the workflow "delivery" of the app by hand.\n${stringify(record, { version: '1.1', lineWidth: 0 })}`;
}

/** Returns the commit that has the release. GitHub refuses the write when the file has changed since it was read. */
export async function record(api: GitHub, promotion: Promotion): Promise<{ changed: boolean; commit: string }> {
  const { app, environment, digest, approvers, run } = promotion;
  const file = await read(api, app, environment);
  const content = recordOf(promotion, !file);
  const path = pathOf(app, environment);
  // A first release that runs again is still the first, so that it cannot get past its tests.
  if (file && [content, recordOf(promotion, true)].includes(textOf(file))) {
    const [latest] = await api.get<{ sha: string }[]>(`/repos/${GITOPS_REPO}/commits?path=${path}&per_page=1`);
    if (!latest) throw new Error(`${path} has no history`);
    return { changed: false, commit: latest.sha };
  }
  const { commit } = await api.put<{ commit: { sha: string } }>(`/repos/${GITOPS_REPO}/contents/${path}`, {
    message: `Release ${app} to ${environment}\n\nDigest: ${digest}\nApproved by: ${approvers.join(', ') || 'nobody, not needed'}\nRun: ${run}`,
    content: Buffer.from(content).toString('base64'),
    ...(file && { sha: file.sha }),
  });
  return { changed: true, commit: commit.sha };
}
