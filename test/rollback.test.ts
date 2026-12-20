import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { GitHub } from '../src/github.ts';
import type { App } from '../src/registry.ts';
import { authorise, findTarget, requireNoHold, RESUME, resume, ROLL_BACK, rollBack } from '../src/rollback.ts';

const app: App = { app: 'a', repo: 'org/a', repositoryId: 1, path: '.', image: 'ghcr.io/org/a', environments: ['dev', 'staging', 'prod'], approvers: ['Ana', 'ben'] };

describe('who may roll back', () => {
  const request = { action: ROLL_BACK, environment: 'prod', commit: '' };
  const caller = { event: 'workflow_dispatch', ref: 'refs/heads/main', defaultBranch: 'main', runner: 'github-hosted', people: ['ana'] };

  it('is an approver of the app, alone', () => {
    for (const action of [ROLL_BACK, RESUME]) expect(() => authorise(app, { ...request, action }, caller)).not.toThrow();
  });

  it.each([
    ['somebody else', {}, { people: ['eve'] }],
    ['somebody else who runs the run of an approver again', {}, { people: ['ana', 'eve'] }],
    ['a push', {}, { event: 'push' }],
    ['another branch', {}, { ref: 'refs/heads/other' }],
    ["an app team's own machine", {}, { runner: 'self-hosted' }],
    ['another action', { action: 'delete' }, {}],
    ['dev', { environment: 'dev' }, {}],
    ['a path as the environment', { environment: '../prod' }, {}],
  ])('is not %s', (_, wrong, stranger) => {
    expect(() => authorise(app, { ...request, ...wrong }, { ...caller, ...stranger })).toThrow();
  });

  it('is nobody when the app does not have the environment', () => {
    expect(() => authorise({ ...app, environments: ['dev', 'staging'] }, request, caller)).toThrow('cannot be rolled back');
  });
});

const id = (letter: string) => letter.repeat(40);
type Report = 'success' | 'failure' | undefined;

/** A GitOps repo in memory. Its releases are given oldest first, each as a commit of the app and what the cluster reported. */
function gitops(...releases: [commit: string, report: Report][]) {
  const base = '/repos/poc-myci/gitops';
  const commits: { sha: string; files: Record<string, string>; changed: string; report: Report }[] = [];
  const commit = (path: string, text: string | undefined, report?: Report) => {
    const files = { ...commits.at(-1)?.files };
    if (text === undefined) delete files[path];
    else files[path] = text;
    commits.push({ sha: `g${commits.length + 1}`, files, changed: path, report });
    return commits.at(-1)!.sha;
  };
  const release = (letter: string, report: Report) => commit('releases/prod/a.yaml', `commit: ${id(letter)}\nimage: image-${letter}\n`, report);
  for (const one of releases) release(...one);
  const fileAt = (sha: string | undefined, path: string) => {
    const text = (sha ? commits.find((one) => one.sha === sha) : commits.at(-1))?.files[path];
    return text === undefined ? undefined : { sha: `blob ${text}`, content: `${Buffer.from(text).toString('base64')}\n` };
  };
  const find = async (url: string): Promise<any> => {
    const { pathname, searchParams: query } = new URL(url, 'https://x');
    // The app's own repo has one line of commits, from a to z.
    const [, short] = /^\/repos\/org\/a\/commits\/(\w+)$/.exec(pathname) ?? [];
    if (short) return { sha: id(short[0]!) };
    const [, older, newer] = /^\/repos\/org\/a\/compare\/(\w+)\.\.\.(\w+)$/.exec(pathname) ?? [];
    if (older && newer) return { status: older < newer ? 'ahead' : 'behind' };
    const path = pathname.slice(base.length + 1);
    if (path.startsWith('contents/')) return fileAt(query.get('ref') ?? undefined, path.slice('contents/'.length));
    if (path === 'commits') return commits.filter(({ changed }) => changed === query.get('path')).reverse().map(({ sha }) => ({ sha }));
    const [, reported] = /^commits\/(\w+)\/statuses$/.exec(path) ?? [];
    if (reported) {
      const state = commits.find(({ sha }) => sha === reported)!.report;
      return state ? [{ state, context: 'argocd/a-prod', creator: { login: 'poc-myci-reporter[bot]' } }] : [];
    }
    const [, from, to] = /^compare\/(\w+)\.\.\.(\w+)$/.exec(path) ?? [];
    const index = (sha?: string) => commits.findIndex((one) => one.sha === sha);
    return { commits: commits.slice(index(from) + 1, to === 'main' ? undefined : index(to) + 1).map(({ sha }) => ({ sha })) };
  };
  const writes: string[] = [];
  const write = (url: string, sha: string | undefined, text: string | undefined) => {
    const path = url.slice(`${base}/contents/`.length);
    if (fileAt(undefined, path)?.sha !== sha) throw new Error('409');
    writes.push(path);
    return { commit: { sha: commit(path, text, 'success') } };
  };
  const api: GitHub = {
    get: find,
    find,
    put: async (url, body: any) => write(url, body.sha, Buffer.from(body.content, 'base64').toString()) as any,
    delete: async (url, body: any) => void write(url, body.sha, undefined),
  };
  const back = async (wanted = '', run = 'run 1') => rollBack(api, api, 'a', 'prod', await findTarget(api, 'a', 'prod', wanted, run), 'ana', run);
  const now = () => parse(commits.at(-1)!.files['releases/prod/a.yaml']!).commit[0];
  return { api, writes, release, back, now, hold: () => parse(commits.at(-1)!.files['holds/prod/a.yaml'] ?? 'null') };
}

describe('a rollback', () => {
  it('goes to the last release that worked, and holds the environment before that', async () => {
    const repo = gitops(['a', 'success'], ['b', 'failure'], ['c', undefined], ['d', 'success']);
    const release = await repo.back();
    expect(repo.now()).toBe('a');
    expect(release).toBe('g6');
    expect(repo.writes).toEqual(['holds/prod/a.yaml', 'releases/prod/a.yaml']);
    expect(repo.hold()).toEqual({ bad: id('d'), good: id('a'), by: 'ana', run: 'run 1' });
  });

  it('goes to the release that the approver names', async () => {
    const repo = gitops(['a', 'success'], ['b', 'success'], ['c', 'success']);
    await repo.back(id('a').slice(0, 7));
    expect(repo.now()).toBe('a');
  });

  it('never goes forward to the bad release by itself', async () => {
    const repo = gitops(['a', 'success'], ['b', 'success'], ['c', 'success']);
    await repo.back();
    await expect(repo.back('', 'run 2')).rejects.toThrow('name a commit');
    await repo.back(id('a'), 'run 2');
    expect(repo.now()).toBe('a');
    expect(repo.hold()).toMatchObject({ bad: id('b'), good: id('a'), run: 'run 2' });
  });

  it.each([
    ['one that never worked', [['a', 'failure'], ['b', 'success']], id('a'), 'that worked'],
    ['nothing', [['a', 'success']], '', 'no earlier release'],
    ['what runs already', [['a', 'success'], ['b', 'success']], id('b'), 'already'],
    ['something that is not a commit', [['a', 'success'], ['b', 'success']], '$(id)', 'not a commit'],
    ['an app without a release', [], '', 'no release'],
  ] as [string, [string, Report][], string, string][])('is refused to %s', async (_, releases, wanted, message) => {
    const repo = gitops(...releases);
    await expect(repo.back(wanted)).rejects.toThrow(message);
    expect(repo.writes).toEqual([]);
  });

  it('can run again after it stopped halfway, and after it finished', async () => {
    const repo = gitops(['a', 'success'], ['b', 'success']);
    const put = repo.api.put;
    repo.api.put = async (url, body) => (url.includes('/releases/') ? Promise.reject(new Error('500')) : put(url, body));
    await expect(repo.back()).rejects.toThrow('500');
    expect(repo.now()).toBe('b');
    repo.api.put = put;
    const release = await repo.back();
    expect(repo.now()).toBe('a');
    expect(await repo.back()).toBe(release);
    expect(repo.writes).toEqual(['holds/prod/a.yaml', 'releases/prod/a.yaml']);
  });

  it('keeps releases away until somebody names the fix, and then those without it', async () => {
    const repo = gitops(['a', 'success'], ['c', 'success']);
    const takes = (letter: string) => requireNoHold(repo.api, app, 'prod', id(letter));
    const allow = (commit: string, run = 'run 2') => resume(repo.api, repo.api, app, 'prod', commit, 'ben', run);
    await expect(takes('d')).resolves.toBeUndefined();
    await expect(allow('eeeeeee')).rejects.toThrow('already');
    await repo.back();
    await expect(takes('e')).rejects.toThrow(RESUME);
    await expect(allow('')).rejects.toThrow('Name the commit');
    for (const old of ['a', 'b', 'c']) await expect(allow(id(old))).rejects.toThrow('cannot be the fix');
    expect(await allow('eeeeeee')).toBe(id('e'));
    expect(repo.hold()).toEqual({ bad: id('c'), good: id('a'), by: 'ana', run: 'run 1', fix: id('e') });
    expect(repo.now()).toBe('a');
    await expect(takes('d')).rejects.toThrow('have the fix');
    for (const later of ['e', 'f']) await expect(takes(later)).resolves.toBeUndefined();
    const writes = repo.writes.length;
    await allow(id('e'));
    expect(repo.writes).toHaveLength(writes);
  });

  it('can happen again after the fix was released', async () => {
    const repo = gitops(['a', 'success'], ['b', 'success']);
    await repo.back();
    await resume(repo.api, repo.api, app, 'prod', id('c'), 'ben', 'run 2');
    await expect(repo.back('', 'run 3')).rejects.toThrow('name a commit');
    repo.release('c', 'success');
    await repo.back('', 'run 4');
    expect(repo.now()).toBe('a');
    expect(repo.hold()).toEqual({ bad: id('c'), good: id('a'), by: 'ana', run: 'run 4' });
  });
});
