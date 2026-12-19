import { describe, expect, it } from 'vitest';
import { approversOf, authorsOf } from '../src/approval.ts';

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
  const commit = (login: string | null, fields: object = {}) => ({
    sha: 'abc', author: login ? { login } : null, committer: login ? { login } : null, parents: [{}], commit: {}, ...fields,
  });
  const merge = { parents: [{}, {}], committer: { login: 'web-flow' }, commit: { verification: { verified: true } } };

  it('are whoever wrote its commits or opened its pull request', () => {
    expect(authorsOf([commit('ana'), commit('ben'), commit('ana')], [{ user: { login: 'cat' } }])).toEqual(['ana', 'ben', 'cat']);
  });

  it('do not include who pressed the merge button', () => {
    expect(authorsOf([commit('ben'), commit('ana', merge)], [])).toEqual(['ben']);
  });

  it.each([
    ['made by hand', { ...merge, committer: { login: 'ana' } }],
    ['that only claims to be from GitHub', { ...merge, commit: { verification: { verified: false } } }],
  ])('include who wrote a merge %s', (_, fields) => {
    expect(authorsOf([commit('ana', fields)], [])).toEqual(['ana']);
  });

  it('must all be known', () => {
    expect(() => authorsOf([commit(null)], [])).toThrow('abc');
  });
});
