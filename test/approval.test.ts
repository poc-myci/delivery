import { describe, expect, it } from 'vitest';
import { approversOf, authorsOf as authors, type Commit, type MergedPull } from '../src/approval.ts';

const by = (login: string, environment = 'prod', state = 'approved') => ({ state, user: { login }, environments: [{ name: environment }] });

describe('approval', () => {
  it('counts for an approver who did not write the change', () => {
    expect(approversOf('prod', ['ana', 'ben'], ['ben'], [by('ben'), by('ana')])).toEqual(['ana']);
  });

  it.each([
    ['nobody approved, for example because the app team removed the reviewers', []],
    ['the author approved', [by('ben')]],
    ['the author approved, with other capitals', [by('Ben')]],
    ['someone who is not an approver approved', [by('eve')]],
    ['the approval was for another environment', [by('ana', 'staging')]],
    ['the approver refused', [by('ana', 'prod', 'rejected')]],
    ['the account of the approver is gone', [{ ...by('ana'), user: null }]],
  ])('is missing when %s', (_, history) => {
    expect(() => approversOf('prod', ['ana', 'ben'], ['ben'], history)).toThrow('needs approval');
  });
});

describe('the authors of a change', () => {
  const authorsOf = (changes: { commit: Commit; pulls: MergedPull[] }[], ...clean: string[]) => authors(changes, new Set(clean));
  const commit = (login: string | null, fields: object = {}) => ({
    sha: 'abc', author: login ? { login } : null, committer: login ? { login } : null, parents: [{}], commit: { verification: { verified: true } }, ...fields,
  });
  const merge = { parents: [{}, {}], committer: { login: 'web-flow' }, commit: { verification: { verified: true } } };

  const alone = (...commits: ReturnType<typeof commit>[]) => commits.map((one) => ({ commit: one, pulls: [] }));
  const pull = (login: string, ...commits: ReturnType<typeof commit>[]) => ({ user: { login }, commits });

  it('are whoever wrote its commits or opened its pull request', () => {
    expect(authorsOf([...alone(commit('ana'), commit('ana')), { commit: commit('ben'), pulls: [pull('cat')] }])).toEqual(['ana', 'ben', 'cat']);
  });

  it('include everyone who pushed to a pull request that was squashed', () => {
    const squash = commit('ben', { committer: { login: 'web-flow' } });
    expect(authorsOf([{ commit: squash, pulls: [pull('ben', commit('ben'), commit('ana'))] }])).toEqual(['ben', 'ana']);
  });

  it('include who committed under the name of another', () => {
    const borrowed = commit('ben', { committer: { login: 'ana' } });
    expect(authorsOf(alone(borrowed))).toEqual(['ben', 'ana']);
    expect(authorsOf([{ commit: commit('ben'), pulls: [pull('ben', borrowed)] }])).toEqual(['ben', 'ana']);
  });

  it('do not include who merged a pull request', () => {
    expect(authorsOf([{ commit: commit('ana', { ...merge, sha: 'm' }), pulls: [pull('ben', commit('ben'))] }], 'm')).toEqual(['ben']);
    expect(authorsOf([{ commit: commit('ben', { committer: { login: 'ana' } }), pulls: [pull('ben', commit('ben'))] }])).toEqual(['ben']); // a rebase
  });

  it('include who wrote a merge made by hand', () => {
    expect(authorsOf(alone(commit('ana', { ...merge, committer: { login: 'ana' } })))).toEqual(['ana']);
  });

  it('include who solved a conflict on the website of GitHub', () => {
    const solved = commit('ana', { ...merge, sha: 'm' });
    expect(authorsOf([{ commit: commit('ben'), pulls: [pull('ben', commit('ben'), solved)] }])).toEqual(['ben', 'ana']);
    expect(authorsOf([{ commit: commit('ben'), pulls: [pull('ben', commit('ben'), solved)] }], 'm')).toEqual(['ben']);
  });

  describe('that a bot committed', () => {
    const web = { committer: { login: 'web-flow', type: 'User' } };
    const update = commit('dependabot[bot]', web);
    const told = commit('github-actions[bot]', web);

    it('are fine in a pull request that Dependabot opened itself', () => {
      expect(authorsOf([{ commit: update, pulls: [pull('dependabot[bot]', update)] }])).toEqual(['dependabot[bot]']);
    });

    it.each([
      ['another bot', [{ commit: commit('ben'), pulls: [pull('ben', told)] }]],
      ['another bot, in a pull request of Dependabot', [{ commit: update, pulls: [pull('dependabot[bot]', update, told)] }]],
      ['another bot, without a pull request', alone(told)],
      ['another bot, as a merge that changes files', [{ commit: commit('ben'), pulls: [pull('ben', commit('github-actions[bot]', merge))] }]],
      ['another bot, which is named like a person', alone(commit('ben', { author: { login: 'Copilot', type: 'Bot' } }))],
      ['Dependabot, in the pull request of a person', [{ commit: commit('ben'), pulls: [pull('ben', update)] }]],
      ['Dependabot, without a pull request', alone(update)],
    ])('are refused for %s', (_, changes) => {
      expect(() => authorsOf(changes)).toThrow('which person');
    });

    it('do not matter for a merge that changes nothing', () => {
      expect(authorsOf([{ commit: commit('ben'), pulls: [pull('ben', commit('ben'), commit('github-actions[bot]', { ...merge, sha: 'm' }))] }], 'm')).toEqual(['ben']);
    });
  });

  it('must have signed, also in a pull request and for a merge that claims to be from GitHub', () => {
    const unsigned = { commit: { verification: { verified: false } } };
    expect(() => authorsOf(alone(commit('ana', unsigned)))).toThrow('signature');
    expect(() => authorsOf(alone(commit('ana', { ...merge, ...unsigned })))).toThrow('signature');
    expect(() => authorsOf([{ commit: commit('ben'), pulls: [pull('ben', commit('ben', unsigned))] }])).toThrow('signature');
  });

  it('must all be known, also in a pull request that was squashed', () => {
    expect(() => authorsOf(alone(commit(null)))).toThrow('abc');
    expect(() => authorsOf([{ commit: commit('ben'), pulls: [pull('ben', commit(null))] }])).toThrow('abc');
  });
});
