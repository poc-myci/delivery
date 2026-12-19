import { describe, expect, it } from 'vitest';
import { parseAllDocuments } from 'yaml';
import type { GitHub } from '../src/github.ts';
import { currentCommit, manifest, record } from '../src/gitops.ts';
import { promote, type Request } from '../src/promotion.ts';

const sha = (digit: string) => digit.repeat(40);
const request: Request = {
  app: { app: 'a', repo: 'org/a', repositoryId: 1, path: '.', image: 'ghcr.io/org/a', environments: ['dev', 'staging', 'prod'], approvers: ['ana', 'ben'] },
  environment: 'prod',
  image: 'ghcr.io/org/a',
  digest: `sha256:${'d'.repeat(64)}`,
  deploy: { port: 8080, path: '/health' },
  commit: sha('2'),
  branch: 'main',
  startedBy: 'cat',
  byHand: false,
  runId: '7',
  runUrl: 'https://run',
  current: sha('1'),
};
const commit = (id: string, login: string) => ({ sha: id, author: { login }, committer: { login }, parents: [{}], commit: { verification: { verified: true } } });
const approvedBy = (login: string) => [{ state: 'approved', user: { login }, environments: [{ name: 'prod' }] }];

/** Answers from a list, and fails for anything that is not on it. */
function fake(answers: Record<string, unknown>) {
  const puts: { path: string; body: any }[] = [];
  const api: GitHub = {
    get: async (path) => {
      if (!(path in answers)) throw new Error(`unexpected request: ${path}`);
      return answers[path] as any;
    },
    find: async (path) => answers[path] as any,
    put: async (path, body) => {
      puts.push({ path, body });
      return { commit: { sha: 'new' } } as any;
    },
  };
  return { api, puts };
}

const RELEASES = '/repos/org/a/git/matching-refs/heads/release/?per_page=100';
const inMain = `/repos/org/a/compare/${sha('2')}...main`;
const history = (overrides: Record<string, unknown> = {}) =>
  fake({
    [`/repos/org/a/compare/${sha('1')}...${sha('2')}`]: { status: 'ahead', total_commits: 2, commits: [commit('x', 'ben'), commit(sha('2'), 'cat')] },
    '/repos/org/a/commits/x/pulls?per_page=100': [],
    [`/repos/org/a/commits/${sha('2')}/pulls?per_page=100`]: [
      { number: 5, user: { login: 'dan' }, merged_at: 'now' },
      { number: 6, user: { login: 'ana' }, merged_at: null },
    ],
    '/repos/org/a/pulls/5/commits?per_page=100&page=1': [commit('y', 'dan'), commit('z', 'eve')],
    '/repos/org/a/actions/runs/7/approvals': approvedBy('ana'),
    [RELEASES]: [],
    [inMain]: { status: 'ahead' },
    ...overrides,
  }).api;

describe('a promotion', () => {
  it('names the authors of every change since the current release, and who approved', async () => {
    expect(await promote(history(), request)).toMatchObject({ authors: ['ben', 'cat', 'dan', 'eve'], approvers: ['ana'], commit: sha('2') });
  });

  it('is refused when the approver wrote an earlier change that is not released yet', async () => {
    const api = history({ '/repos/org/a/actions/runs/7/approvals': approvedBy('ben') });
    await expect(promote(api, request)).rejects.toThrow('needs approval');
  });

  it('is refused when the approver pushed to a pull request that was squashed', async () => {
    const api = history({ '/repos/org/a/pulls/5/commits?per_page=100&page=1': [commit('y', 'dan'), commit('z', 'ana')] });
    await expect(promote(api, request)).rejects.toThrow('needs approval');
  });

  it('is refused when a pull request has more commits than GitHub lists', async () => {
    const page = (n: number, length: number) => ({ [`/repos/org/a/pulls/5/commits?per_page=100&page=${n}`]: Array.from({ length }, () => commit('y', 'dan')) });
    await expect(promote(history({ ...page(1, 100), ...page(2, 100), ...page(3, 50) }), request)).rejects.toThrow('too many');
  });

  it.each(['behind', 'diverged'])('is refused when the run is %s', async (status) => {
    const api = history({ [`/repos/org/a/compare/${sha('1')}...${sha('2')}`]: { status, total_commits: 0, commits: [] } });
    await expect(promote(api, request)).rejects.toThrow('older than');
  });

  it('is refused when GitHub does not return all its commits', async () => {
    const api = history({ [`/repos/org/a/compare/${sha('1')}...${sha('2')}`]: { status: 'ahead', total_commits: 300, commits: [commit('x', 'ben')] } });
    await expect(promote(api, request)).rejects.toThrow('too many');
  });

  describe('that is the first to its environment', () => {
    const first = { ...request, current: undefined };
    const page = (n: number) => `/repos/org/a/commits?sha=${sha('2')}&per_page=100&page=${n}`;

    it('checks who wrote the whole history', async () => {
      const api = history({ [page(1)]: [commit(sha('2'), 'cat'), commit('x', 'ana')] });
      await expect(promote(api, first)).rejects.toThrow('needs approval');
    });

    it('starts at the baseline, if the app has one', async () => {
      const app = { ...request.app, baseline: sha('1') };
      expect((await promote(history(), { ...first, app })).authors).toEqual(['ben', 'cat', 'dan', 'eve']);
    });

    it('skips what a newer baseline accepts', async () => {
      const compare = (from: string, to: string, commits: object[]) => ({ [`/repos/org/a/compare/${from}...${to}`]: { status: 'ahead', total_commits: commits.length, commits } });
      const api = history({ ...compare(sha('1'), sha('3'), []), ...compare(sha('3'), sha('2'), [commit(sha('2'), 'cat')]) });
      expect((await promote(api, { ...request, app: { ...request.app, baseline: sha('3') } })).authors).toEqual(['cat', 'dan', 'eve']);
    });

    it('is refused when the history is too long', async () => {
      const full = Array.from({ length: 100 }, () => commit('x', 'ben'));
      const api = history({ [page(1)]: full, [page(2)]: full, [page(3)]: full });
      await expect(promote(api, first)).rejects.toThrow('set a baseline');
    });
  });

  describe('from a branch', () => {
    const compare = `/repos/org/a/compare/${sha('1')}...${sha('2')}`;
    const unmerged = { [inMain]: { status: 'diverged' } };

    it('is refused for prod when the commit is in no protected branch', async () => {
      await expect(promote(history(unmerged), request)).rejects.toThrow('release/ branch');
      const release = { [RELEASES]: [{ ref: 'refs/heads/release/1', object: { sha: 'r' } }], [`/repos/org/a/compare/${sha('2')}...r`]: { status: 'behind' } };
      await expect(promote(history({ ...unmerged, ...release }), request)).rejects.toThrow('release/ branch');
    });

    it('may go to prod when the commit is in a release branch', async () => {
      const release = { [RELEASES]: [{ ref: 'refs/heads/release/1', object: { sha: 'r' } }], [`/repos/org/a/compare/${sha('2')}...r`]: { status: 'identical' } };
      expect(await promote(history({ ...unmerged, ...release }), request)).toMatchObject({ origin: 'release/1', approvers: ['ana'] });
    });

    it.each(['dev', 'staging'])('may replace another branch in %s', async (environment) => {
      expect(await promote(fake({ [compare]: { status: 'diverged' } }).api, { ...request, environment })).toMatchObject({ environment, branch: 'main', startedBy: 'cat' });
    });

    it('may go back to an older commit in dev only when a person asks', async () => {
      const { api } = fake({ [compare]: { status: 'behind' } });
      await expect(promote(api, { ...request, environment: 'dev' })).rejects.toThrow('older than');
      expect(await promote(api, { ...request, environment: 'dev', byHand: true })).toMatchObject({ environment: 'dev' });
    });
  });

  it.each(['dev', 'staging'])('to %s needs no approval', async (environment) => {
    const api = history({ '/repos/org/a/actions/runs/7/approvals': [] });
    expect((await promote(api, { ...request, environment })).approvers).toEqual([]);
  });

  it.each([
    ['an environment that the app does not have', { app: { ...request.app, environments: ['dev' as const] } }],
    ["another app's image", { image: 'ghcr.io/org/b' }],
    ['something that is not a digest', { digest: 'latest' }],
  ])('is refused for %s', async (_, fields) => {
    await expect(promote(history(), { ...request, ...fields })).rejects.toThrow();
  });
});

describe('the GitOps repo', () => {
  const promotion = { app: 'a', environment: 'prod', image: 'i', digest: 'sha256:d', deploy: { port: 8080, path: '/health' }, commit: sha('2'), branch: 'feature/x', startedBy: 'cat', authors: [], approvers: ['ana'], run: 'https://run' };
  const path = '/repos/poc-myci/gitops/contents/environments/prod/a.yaml';
  const file = (content: string) => ({ content: Buffer.from(content).toString('base64'), sha: 'old' });

  it('remembers the commit of a release', async () => {
    expect(await currentCommit(fake({ [path]: file(manifest(promotion, true)) }).api, 'a', 'prod')).toBe(sha('2'));
    const before = '---\nkind: Deployment\nmetadata: { annotations: { delivery/commit: "' + sha('3') + '" } }';
    expect(await currentCommit(fake({ [path]: file(before) }).api, 'a', 'prod')).toBe(sha('3'));
    expect(await currentCommit(fake({}).api, 'a', 'prod')).toBeUndefined();
    await expect(currentCommit(fake({ [path]: file('{}') }).api, 'a', 'prod')).rejects.toThrow('which commit');
  });

  const tested = { ...promotion, deploy: { ...promotion.deploy, postDeploy: { run: 'test "$APP_URL"', timeoutMinutes: 2 } } };
  const documents = (...args: Parameters<typeof manifest>) => parseAllDocuments(manifest(...args)).map((document) => document.toJS());

  it('tests a new version from the same image before users reach it', () => {
    expect(documents(promotion, false).map(({ kind }) => kind)).toEqual(['Service', 'Service', 'Rollout', 'ConfigMap']);
    const waves = documents(promotion, false).map(({ metadata }) => Number(metadata.annotations?.['argocd.argoproj.io/sync-wave'] ?? 0));
    expect(waves).toEqual([0, 0, 1, 2]); // the last one makes Argo CD wait for the Rollout
    expect(documents(promotion, false)[2].spec.strategy.blueGreen).toEqual({ activeService: 'a', previewService: 'a-preview' });
    const [, , rollout, , job] = documents(tested, false);
    expect(job).toBeUndefined();
    const { templates, args } = rollout.spec.strategy.blueGreen.prePromotionAnalysis;
    expect(templates).toEqual([{ templateName: 'post-deploy', clusterScope: true }]);
    expect(Object.fromEntries(args.map(({ name, value }: { name: string; value: string }) => [name, value]))).toEqual({
      image: rollout.spec.template.spec.containers[0].image,
      script: 'test "$APP_URL"',
      url: expect.stringContaining('http://a-preview:'),
      seconds: '120',
    });
  });

  it('tests the first version after the deploy, and gives the tests an end', () => {
    const [, , rollout, , job] = documents(tested, true);
    const pod = job.spec.template;
    expect(pod.spec.containers[0]).toMatchObject({ image: rollout.spec.template.spec.containers[0].image, command: ['sh', '-c', 'test "$APP_URL"'] });
    expect(pod.spec).toMatchObject({ restartPolicy: 'Never', activeDeadlineSeconds: 120 });
    expect(pod.metadata.labels).not.toHaveProperty('app');
    for (const { spec } of [pod, rollout.spec.template]) expect(spec.containers[0].securityContext).toMatchObject({ runAsNonRoot: true });
  });

  it('gives a release with the same image new pods, because only those are tested', () => {
    const pods = (commit: string) => documents({ ...tested, commit }, false)[2].spec.template;
    expect(pods(sha('1'))).not.toEqual(pods(sha('2')));
  });

  it.each([
    ['nothing', {}, true],
    ['a Deployment', { [path]: file('kind: Deployment') }, true],
    ['a Rollout', { [path]: file('kind: Rollout') }, false],
  ])('is the first version when the environment has %s: %s', async (_, files, first) => {
    const { api, puts } = fake(files);
    await record(api, tested);
    expect(Buffer.from(puts[0]!.body.content as string, 'base64').toString()).toBe(manifest(tested, first));
  });

  it('gets a commit that replaces only the version that was read', async () => {
    const { api, puts } = fake({ [path]: file('old') });
    expect(await record(api, promotion)).toEqual({ changed: true, commit: 'new' });
    expect(puts[0]!.body.sha).toBe('old');
    expect(puts[0]!.body.message).toContain('Approved by: ana');
  });

  it.each([true, false])('is left alone when the release is there already, as the first version: %s', async (first) => {
    const { api, puts } = fake({
      [path]: file(manifest(tested, first)),
      '/repos/poc-myci/gitops/commits?path=environments/prod/a.yaml&per_page=1': [{ sha: 'before' }],
    });
    expect(await record(api, tested)).toEqual({ changed: false, commit: 'before' });
    expect(puts).toEqual([]);
  });
});
