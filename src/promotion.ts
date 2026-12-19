import { approversOf, authorsOf, type Commit, type MergedPull, type Review } from './approval.ts';
import type { GitHub } from './github.ts';
import { originOf } from './origin.ts';
import type { Deploy } from './plan.ts';
import type { App } from './registry.ts';
import { InputError } from './schema.ts';

export const PROTECTED: readonly string[] = ['prod'];

export interface Promotion {
  app: string;
  environment: string;
  image: string;
  digest: string;
  deploy: Deploy;
  commit: string;
  /** The branch that the release started from, and who started it. */
  branch: string;
  startedBy: string;
  /** The protected branch that has the commit. Only checked for prod. */
  origin?: string;
  /** Only checked for an environment that needs approval. */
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
  deploy: Deploy;
  commit: string;
  branch: string;
  startedBy: string;
  /** Started by a person and not by a push, so it may also go back to an older commit. */
  byHand: boolean;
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
  let current = request.current ?? app.baseline;
  // An older release can be followed by commits that the baseline accepts as they are.
  if (request.current && app.baseline && request.current !== app.baseline) {
    const { status } = await api.get<{ status: string }>(`/repos/${app.repo}/compare/${request.current}...${app.baseline}`);
    if (status === 'ahead') current = app.baseline;
  }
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

/** Everyone who had a hand in what this promotion would add. */
async function authors(api: GitHub, request: Request): Promise<string[]> {
  const { app } = request;
  const commits = await changes(api, request);
  const merged = new Map<number, MergedPull>(); // one pull request can hold many of the commits
  const changed: { commit: Commit; pulls: MergedPull[] }[] = [];
  for (const commit of commits) {
    const pulls: MergedPull[] = [];
    const found = await api.get<{ number: number; user: { login: string } | null; merged_at: string | null }[]>(
      `/repos/${app.repo}/commits/${commit.sha}/pulls?per_page=100`,
    );
    for (const { number, user, merged_at } of found) {
      if (merged_at === null) continue;
      const pull = merged.get(number) ?? { user, commits: await pushedTo(api, app.repo, number) };
      merged.set(number, pull);
      pulls.push(pull);
    }
    changed.push({ commit, pulls });
  }
  return authorsOf(changed);
}

/** The commits that were pushed to a pull request, even when a squash replaced them. */
async function pushedTo(api: GitHub, repo: string, number: number): Promise<Commit[]> {
  const commits: Commit[] = [];
  for (let page = 1; ; page++) {
    const batch = await api.get<Commit[]>(`/repos/${repo}/pulls/${number}/commits?per_page=${PAGE}&page=${page}`);
    commits.push(...batch);
    // GitHub never lists more than this, and does not say when it left some out.
    if (commits.length >= MAX_COMMITS) throw new InputError(`Pull request #${number} has ${MAX_COMMITS} commits or more, which is too many to check who wrote them.`);
    if (batch.length < PAGE) return commits;
  }
}

/** Decides whether an image may go to an environment. Throws when it may not. */
export async function promote(api: GitHub, request: Request): Promise<Promotion> {
  const { app, environment, image, digest, deploy, commit, branch, startedBy, runId, runUrl } = request;
  if (!(app.environments as string[]).includes(environment)) throw new InputError(`${app.app} has no environment ${environment}.`);
  if (image !== app.image) throw new InputError(`${image} is not the image of ${app.app}.`);
  if (!/^sha256:[0-9a-f]{64}$/.test(digest)) throw new InputError('The digest is not valid.');

  const promotion = { app: app.app, environment, image, digest, deploy, commit, branch, startedBy, run: runUrl };
  if (!PROTECTED.includes(environment)) {
    // Branches may replace each other here. But a slow run must not undo a newer push.
    if (request.current && !request.byHand) {
      const comparison = await api.find<{ status: string }>(`/repos/${app.repo}/compare/${request.current}...${commit}`);
      if (comparison?.status === 'behind') throw new InputError(`This run is older than what the environment runs now (${request.current}).`);
    }
    return { ...promotion, authors: [], approvers: [] };
  }

  const origin = await originOf(api, app.repo, commit);
  if (!origin) throw new InputError(`Commit ${commit} is not in main or a release/ branch, so it may not go to ${environment}.`);
  const writers = await authors(api, request);
  const reviews = await api.get<Review[]>(`/repos/${app.repo}/actions/runs/${runId}/approvals`);
  return { ...promotion, origin, authors: writers, approvers: approversOf(environment, app.approvers, writers, reviews) };
}
