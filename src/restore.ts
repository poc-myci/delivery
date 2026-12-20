import type { GitHub } from './github.ts';
import { GITOPS_REPO, pathOf } from './gitops.ts';
import { outcome } from './proof.ts';
import { InputError } from './schema.ts';

interface File {
  content: string;
  sha: string;
}

/** How far back to look. A team with more failures in a row needs a person. */
const MAX_RELEASES = 20;

/**
 * After a failed release, lets the GitOps repo name the newest release before it that worked.
 * Returns that release, or undefined when there is none. Users are on it already if Argo Rollouts
 * refused the switch. "reader" reads the reports of the cluster, and "writer" may change the GitOps repo.
 */
export async function restore(reader: GitHub, writer: GitHub, app: string, environment: string, failed: string, run: string): Promise<string | undefined> {
  const path = pathOf(app, environment);
  const at = (ref: string) => reader.find<File>(`/repos/${GITOPS_REPO}/contents/${path}?ref=${ref}`);
  const changes = await reader.get<{ sha: string }[]>(`/repos/${GITOPS_REPO}/commits?path=${path}&per_page=100`);
  if (changes[0]?.sha !== failed) throw new InputError(`Nothing was put back, because ${environment} has a newer release of ${app} already.`);
  const current = await at(failed);
  if (!current) throw new Error(`${path} does not exist at ${failed}`);

  for (const { sha } of changes.slice(1, MAX_RELEASES + 1)) {
    if (!(await worked(reader, app, environment, sha))) continue;
    const good = await at(sha);
    if (!good || good.sha === current.sha) continue;
    // GitHub refuses the write when the file is no longer the one that failed.
    await writer.put(`/repos/${GITOPS_REPO}/contents/${path}`, {
      message: `Put ${app} in ${environment} back to its last good release\n\nFailed: ${failed}\nGood: ${sha}\nRun: ${run}`,
      content: Buffer.from(good.content, 'base64').toString('base64'), // without the line breaks that GitHub adds
      sha: current.sha,
    });
    return sha;
  }
  return undefined;
}

/** Whether a release in the history of the GitOps repo worked. */
export async function worked(reader: GitHub, app: string, environment: string, sha: string): Promise<boolean> {
  try {
    return (await outcome(reader, app, environment, sha)) === 'success';
  } catch (err) {
    if (err instanceof InputError) return false; // a newer release replaced it before it was checked
    throw err;
  }
}
