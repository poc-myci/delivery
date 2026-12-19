import { expect, it } from 'vitest';
import type { GitHub } from '../src/github.ts';
import { outcome } from '../src/proof.ts';

const says = (state: string, context = 'argocd/a-dev', login = 'poc-myci-reporter[bot]') => ({ state, context, creator: { login } });

/** The commits of the GitOps repo, oldest first. "mine" is the release, and the app's file changes in "newer" too. */
function gitops(commits: string[], statuses: Record<string, object[]>) {
  const changes = commits.filter((sha) => sha !== 'other').reverse();
  const after = commits.slice(commits.indexOf('mine') + 1);
  const answers: Record<string, unknown> = {
    'commits?path=environments/dev/a.yaml&per_page=100': changes.map((sha) => ({ sha })),
    'compare/mine...main': { commits: after.map((sha) => ({ sha })) },
    'compare/mine...newer': { commits: after.slice(0, after.indexOf('newer') + 1).map((sha) => ({ sha })) },
  };
  for (const sha of commits) answers[`commits/${sha}/statuses?per_page=100`] = statuses[sha] ?? [];
  return { get: async (path: string) => answers[path.replace('/repos/poc-myci/gitops/', '')] } as GitHub;
}
const check = (commits: string[], statuses: Record<string, object[]>) => outcome(gitops(commits, statuses), 'a', 'dev', 'mine');

it.each([
  ['a success', ['mine'], { mine: [says('success')] }, 'success'],
  ['a failure', ['mine'], { mine: [says('failure')] }, 'failure'],
  ['the latest report', ['mine'], { mine: [says('failure'), says('success')] }, 'failure'],
  ['nothing yet', ['mine'], {}, 'waiting'],
  ['a report on a later commit for another app', ['mine', 'other'], { other: [says('success')] }, 'success'],
  ['no report by somebody else', ['mine'], { mine: [says('success', 'argocd/a-dev', 'eve')] }, 'waiting'],
  ['no report about another environment', ['mine'], { mine: [says('success', 'argocd/a-staging')] }, 'waiting'],
  ['a success before a newer release', ['mine', 'newer'], { mine: [says('success')], newer: [says('failure')] }, 'success'],
  ['nothing yet, while a newer release is waiting too', ['mine', 'newer'], {}, 'waiting'],
])('a deploy has %s', async (_, commits, statuses, expected) => {
  expect(await check(commits, statuses)).toBe(expected);
});

it('does not take the success of a newer release for its own', async () => {
  await expect(check(['mine', 'newer'], { newer: [says('success')] })).rejects.toThrow('newer release');
});

it('refuses a commit that is not a release of the app', async () => {
  await expect(check(['newer'], {})).rejects.toThrow('not a recent release');
});
