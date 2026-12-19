import type { GitHub } from './github.ts';
import { GITOPS_REPO, pathOf } from './gitops.ts';
import { InputError } from './schema.ts';

/** Who may say how a deploy went: the GitHub App that Argo CD reports through. */
const REPORTER = 'poc-myci-reporter[bot]';

interface Status {
  state: string;
  context: string;
  creator: { login: string } | null;
}

export type Outcome = 'success' | 'failure' | 'waiting';

/**
 * How the deploy went that a commit in the GitOps repo asked for. Argo CD reports the commit that it
 * saw, which can be a later one for another app. So every commit counts until the app's file changes.
 */
export async function outcome(api: GitHub, app: string, environment: string, commit: string): Promise<Outcome> {
  const reported = async (sha: string): Promise<Outcome> => {
    // GitHub lists the newest first.
    const statuses = await api.get<Status[]>(`/repos/${GITOPS_REPO}/commits/${sha}/statuses?per_page=100`);
    const latest = statuses.find(({ context, creator }) => context === `argocd/${app}-${environment}` && creator?.login === REPORTER);
    if (!latest || latest.state === 'pending') return 'waiting';
    return latest.state === 'success' ? 'success' : 'failure';
  };

  const changes = await api.get<{ sha: string }[]>(`/repos/${GITOPS_REPO}/commits?path=${pathOf(app, environment)}&per_page=100`);
  const index = changes.findIndex(({ sha }) => sha === commit);
  if (index === -1) throw new InputError(`${commit} is not a recent release of ${app} to ${environment}.`);
  const next = changes[index - 1]?.sha;

  const { commits } = await api.get<{ commits: { sha: string }[] }>(`/repos/${GITOPS_REPO}/compare/${commit}...${next ?? 'main'}`);
  for (const sha of [commit, ...commits.map((one) => one.sha).filter((one) => one !== next)]) {
    const result = await reported(sha);
    if (result !== 'waiting') return result;
  }
  if (next && (await reported(next)) !== 'waiting') {
    throw new InputError(`A newer release replaced this one in ${environment} before it was checked. Continue with that release.`);
  }
  return 'waiting';
}
