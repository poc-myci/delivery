import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { GitHub } from '../src/github.ts';
import { currentRelease, envelopeOf, record, recordOf } from '../src/gitops.ts';
import { promote as decide, type Request } from '../src/promotion.ts';

const promote = (api: GitHub, request: Request) => decide(api, request, async () => new Set());

const sha = (digit: string) => digit.repeat(40);
const request: Request = {
  app: { app: 'a', repo: 'org/a', repositoryId: 1, path: '.', image: 'ghcr.io/org/a', environments: ['dev', 'staging', 'prod'], approvers: ['ana', 'ben'] },
  environment: 'prod',
  image: 'ghcr.io/org/a',
  digest: `sha256:${'d'.repeat(64)}`,
  deploy: { port: 8080, path: '/health', access: { public: false, callers: ['b'] }, runtime: { env: { all: { A: 'a' }, prod: { A: 'p ${terraform.arn}' }, dev: { A: 'd' } } } },
  outputs: { arn: 'arn:x' },
  commit: sha('2'),
  branch: 'main',
  startedBy: 'cat',
  runId: '7',
  runUrl: 'https://run',
  current: { commit: sha('1'), run: 'https://github.com/org/a/actions/runs/5' },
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
    delete: async () => {},
  };
  return { api, puts };
}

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
    ...overrides,
  }).api;

describe('a promotion', () => {
  it('has the settings of its own environment, so that the signature covers them', async () => {
    expect((await promote(history(), request)).deploy).toEqual({ port: 8080, path: '/health', access: { public: false, callers: ['b'] }, replicas: 1, env: { A: 'p arn:x' } });
  });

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

  const compared = (status: string) => history({ [`/repos/org/a/compare/${sha('1')}...${sha('2')}`]: { status, total_commits: 1, commits: [commit(sha('2'), 'cat')] } });

  it('to prod is refused when that already runs something newer', async () => {
    await expect(promote(compared('behind'), request)).rejects.toThrow('older than');
  });

  it('to prod is refused when it would undo a hotfix', async () => {
    await expect(promote(compared('diverged'), request)).rejects.toThrow('with a merge commit');
  });

  describe.each(['dev', 'staging'])('to %s', (environment) => {
    const ask = (fields: object, current: object = {}) => promote(fake({}).api, { ...request, environment, ...fields, current: { ...request.current!, ...current } });

    it('replaces what an older run released, from any branch and without an approval', async () => {
      expect(await ask({ branch: 'try/this' }, { branch: 'main' })).toMatchObject({ branch: 'try/this', startedBy: 'cat', authors: [], approvers: [] });
      expect(await ask({ branch: 'try/this' }, { branch: 'try/that' })).toMatchObject({ branch: 'try/this' });
      expect(await ask({ runId: '5' })).toMatchObject({ environment }); // the same run again
    });

    it.each([['main', 'main'], ['main', 'release/x'], ['main', undefined], ['try/this', 'main'], ['try/this', 'try/that']])('of %s is refused when a newer run released %s', async (branch, other) => {
      await expect(ask({ branch, runId: '4' }, { branch: other })).rejects.toThrow('older than');
    });

    it.each(['main', 'release/x'])('of %s replaces another branch, even when that run is newer', async (branch) => {
      expect(await ask({ branch, runId: '4' }, { branch: 'try/this' })).toMatchObject({ branch });
    });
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
  const promotion = { app: 'a', environment: 'prod', image: 'i', digest: 'sha256:d', deploy: { port: 8080, path: '/health', access: { public: false, callers: [] as string[] }, replicas: 1, env: { A: 'yes' } }, commit: sha('2'), branch: 'main', startedBy: 'cat', authors: [], approvers: ['ana'], run: 'https://run' };
  const path = '/repos/poc-myci/gitops/contents/releases/prod/a.yaml';
  const file = (content: string) => ({ content: Buffer.from(content).toString('base64'), sha: 'old' });

  it('remembers the commit of a release', async () => {
    expect(await currentRelease(fake({ [path]: file(recordOf(promotion, true, 'e')) }).api, 'a', 'prod')).toEqual({ commit: sha('2'), run: 'https://run', branch: 'main' });
    expect(await currentRelease(fake({}).api, 'a', 'prod')).toBeUndefined();
    for (const bad of ['', '{}', 'commit: 2']) await expect(currentRelease(fake({ [path]: file(bad) }).api, 'a', 'prod')).rejects.toThrow('which commit');
  });

  it('says what runs, and not how', () => {
    const postDeploy = { run: 'test "$APP_URL"', timeoutMinutes: 2 };
    const record = { version: 3, app: 'a', environment: 'prod', image: 'i@sha256:d', commit: sha('2'), branch: 'main', startedBy: 'cat', run: 'https://run', port: 8080, path: '/health', first: false, access: { public: false, callers: [] }, replicas: 1, env: { A: 'yes' }, promotion: 'e' };
    expect(parse(recordOf(promotion, false, 'e'))).toEqual(record);
    expect(parse(recordOf({ ...promotion, deploy: { ...promotion.deploy, postDeploy } }, true, 'e'))).toEqual({ ...record, first: true, postDeploy });
  });

  it.each([
    ['nothing', {}, true],
    ['a release', { [path]: file('version: 1') }, false],
  ])('is the first version when the environment has %s: %s', async (_, files, first) => {
    const { api, puts } = fake(files);
    await record(api, promotion, 'e');
    expect(Buffer.from(puts[0]!.body.content as string, 'base64').toString()).toBe(recordOf(promotion, first, 'e'));
  });

  it('gets a commit that replaces only the version that was read', async () => {
    const { api, puts } = fake({ [path]: file('old') });
    expect(await record(api, promotion, 'e')).toEqual({ changed: true, commit: 'new' });
    expect(puts[0]!.body.sha).toBe('old');
    expect(puts[0]!.body.message).toContain('Approved by: ana');
  });

  it.each([true, false])('is left alone when the release is there already, as the first version: %s', async (first) => {
    const { api, puts } = fake({
      [path]: file(recordOf(promotion, first, 'signed in an earlier attempt')),
      '/repos/poc-myci/gitops/commits?path=releases/prod/a.yaml&per_page=1': [{ sha: 'before' }],
    });
    expect(await record(api, promotion, 'e')).toEqual({ changed: false, commit: 'before' });
    expect(puts).toEqual([]);
  });

  it('gets other settings of the same image', async () => {
    const { api } = fake({ [path]: file(recordOf({ ...promotion, deploy: { ...promotion.deploy, env: {} } }, true, 'e')) });
    expect((await record(api, promotion, 'e')).changed).toBe(true);
  });

  it('has the envelope in the form that the cluster hashes', () => {
    const bundle = { mediaType: 'm', dsseEnvelope: { signatures: [{ sig: 's' }], payload: 'p', payloadType: 't' } };
    expect(envelopeOf(`${JSON.stringify(bundle)}\n`)).toBe('{"payload":"p","payloadType":"t","signatures":[{"sig":"s"}]}');
  });
});
