import { expect, it } from 'vitest';
import type { GitHub } from '../src/github.ts';
import { restore } from '../src/restore.ts';

const base = '/repos/poc-myci/gitops';
const path = 'environments/prod/a.yaml';
type Release = [sha: string, report: 'success' | 'failure' | undefined, content?: string];

/** A GitOps repo with the releases of one app, newest first. */
function gitops(releases: Release[]) {
  const puts: { url: string; body: Record<string, string> }[] = [];
  const answer = (url: string): unknown => {
    if (url === `${base}/commits?path=${path}&per_page=100`) return releases.map(([sha]) => ({ sha }));
    const [, sha] = /\/commits\/(\w+)\/statuses/.exec(url) ?? [];
    if (sha) {
      const state = releases.find(([one]) => one === sha)![1];
      return state ? [{ state, context: 'argocd/a-prod', creator: { login: 'poc-myci-reporter[bot]' } }] : [];
    }
    const [, from, to] = /\/compare\/(\w+)\.\.\.(\w+)/.exec(url) ?? [];
    if (from) return { commits: to === 'main' ? [] : [{ sha: to }] };
    const [, ref] = /\?ref=(\w+)/.exec(url) ?? [];
    const found = releases.find(([one]) => one === ref);
    const content = found?.[2] ?? `release ${ref}`;
    return found && { sha: `blob of ${content}`, content: `${Buffer.from(content).toString('base64')}\n` };
  };
  const reader = { get: async (url: string) => answer(url), find: async (url: string) => answer(url) } as GitHub;
  const writer = { put: async (url: string, body: object) => void puts.push({ url, body: body as Record<string, string> }) } as unknown as GitHub;
  return { puts, run: () => restore(reader, writer, 'a', 'prod', 'failed', 'https://run') };
}

it('puts back the newest release that worked', async () => {
  const { puts, run } = gitops([['failed', 'failure'], ['good', 'success'], ['older', 'success']]);
  expect(await run()).toBe('good');
  expect(puts).toHaveLength(1);
  expect(puts[0]!.url).toBe(`${base}/contents/${path}`);
  expect(puts[0]!.body).toMatchObject({ sha: 'blob of release failed', content: Buffer.from('release good').toString('base64') });
  expect(puts[0]!.body.message).toContain('Good: good');
});

it.each<[string, Release[]]>([
  ['that failed', [['bad', 'failure']]],
  ['that nobody reported on', [['silent', undefined]]],
  ['that is the same as the failed one', [['same', 'success', 'release failed']]],
])('skips a release %s', async (_, between) => {
  expect(await gitops([['failed', 'failure'], ...between, ['good', 'success']]).run()).toBe('good');
});

it('changes nothing when no release worked', async () => {
  const { puts, run } = gitops([['failed', 'failure'], ['bad', 'failure']]);
  expect(await run()).toBeUndefined();
  expect(puts).toEqual([]);
});

it('leaves a newer release alone', async () => {
  const { puts, run } = gitops([['newer', undefined], ['failed', 'failure'], ['good', 'success']]);
  await expect(run()).rejects.toThrow('newer release');
  expect(puts).toEqual([]);
});
