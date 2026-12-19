import { approversOf, authorsOf, type Commit, type Review } from './approval.ts';
import type { GitHub } from './github.ts';
import type { App } from './registry.ts';
import { InputError } from './schema.ts';

export const PROTECTED: readonly string[] = ['staging', 'prod'];

export interface Promotion {
  app: string;
  environment: string;
  image: string;
  digest: string;
  commit: string;
  authors: string[];
  /** Empty for an environment that needs no approval. */
  approvers: string[];
  run: string;
}

export interface Request {
  app: App;
  environment: string;
  image: string;
  digest: string;
  commit: string;
  runId: string;
  runUrl: string;
  /** The commit that the environment runs now, if any. */
  current: string | undefined;
}

// GitHub returns at most this many commits for a comparison without paging.
const MAX_COMMITS = 250;
const PAGE = 100;

const tooMany = (hint = ''): InputError =>
  new InputError(`This promotion has more than ${MAX_COMMITS} commits, which is too many to check who wrote them.${hint}`);

/** The whole history, since nothing in it was ever approved for this environment. */
async function history(api: GitHub, { app, commit }: Request): Promise<Commit[]> {
  const commits: Commit[] = [];
  for (let page = 1; ; page++) {
    const batch = await api.get<Commit[]>(`/repos/${app.repo}/commits?sha=${commit}&per_page=${PAGE}&page=${page}`);
    commits.push(...batch);
    if (commits.length > MAX_COMMITS) throw tooMany(' Ask the platform team to set a baseline for this app.');
    if (batch.length < PAGE) return commits;
  }
}

/** Everything that this promotion would add to the environment, and not only the last commit. */
async function changes(api: GitHub, request: Request): Promise<Commit[]> {
  const { app, commit } = request;
  const current = request.current ?? app.baseline;
  if (current === undefined) return history(api, request);
  if (current === commit) return [await api.get<Commit>(`/repos/${app.repo}/commits/${commit}`)];
  const comparison = await api.get<{ status: string; total_commits: number; commits: Commit[] }>(
    `/repos/${app.repo}/compare/${current}...${commit}`,
  );
  if (comparison.status !== 'ahead') {
    throw new InputError(`This run is older than what the environment runs now (${current}). To go back, revert the commit in the GitOps repo.`);
  }
  if (comparison.commits.length !== comparison.total_commits) throw tooMany();
  return comparison.commits;
}

/** Decides whether an image may go to an environment. Throws when it may not. */
export async function promote(api: GitHub, request: Request): Promise<Promotion> {
  const { app, environment, image, digest, commit, runId, runUrl } = request;
  if (!(app.environments as string[]).includes(environment)) throw new InputError(`${app.app} has no environment ${environment}.`);
  if (image !== app.image) throw new InputError(`${image} is not the image of ${app.app}.`);
  if (!/^sha256:[0-9a-f]{64}$/.test(digest)) throw new InputError('The digest is not valid.');

  const commits = await changes(api, request);
  const pulls: { user: { login: string } | null; merged_at: string | null }[] = [];
  for (const { sha } of commits) pulls.push(...(await api.get<typeof pulls>(`/repos/${app.repo}/commits/${sha}/pulls?per_page=100`)));
  const authors = authorsOf(commits, pulls.filter(({ merged_at }) => merged_at !== null));

  const approvers = PROTECTED.includes(environment)
    ? approversOf(environment, app.approvers, authors, await api.get<Review[]>(`/repos/${app.repo}/actions/runs/${runId}/approvals`))
    : [];
  return { app: app.app, environment, image, digest, commit, authors, approvers, run: runUrl };
}
