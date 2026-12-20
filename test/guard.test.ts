import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

const release = {
  GITHUB_EVENT_NAME: 'push',
  GITHUB_REF: 'refs/heads/main',
  DEFAULT_BRANCH: 'main',
  CREATED: 'false',
  RUNNER_ENVIRONMENT: 'github-hosted',
  ENVIRONMENTS: '["dev"]',
};
const guard = (env: object) =>
  spawnSync('bash', ['actions/guard/guard.sh'], { encoding: 'utf8', env: { PATH: process.env.PATH, ...release, ...env } });

it('lets a push to the default branch through', () => {
  expect(guard({}).status).toBe(0);
});

it('lets a merge into a release branch through', () => {
  expect(guard({ GITHUB_REF: 'refs/heads/release/login-fix' }).status).toBe(0);
});

it.each([
  ['a release branch that is new', { GITHUB_REF: 'refs/heads/release/x', CREATED: 'true' }],
  ['a branch that only looks like a release branch', { GITHUB_REF: 'refs/heads/my/release/x' }],
  ['a release branch without a name', { GITHUB_REF: 'refs/heads/release/' }],
  ['a tag that looks like a release branch', { GITHUB_REF: 'refs/tags/release/x' }],
  ['a pull request', { GITHUB_EVENT_NAME: 'pull_request' }],
  ['a run started by hand', { GITHUB_EVENT_NAME: 'workflow_dispatch' }],
  ['another branch', { GITHUB_REF: 'refs/heads/other' }],
  ['a tag with the name of the default branch', { GITHUB_REF: 'refs/tags/main' }],
  ['an unknown default branch', { GITHUB_REF: 'refs/heads/', DEFAULT_BRANCH: '' }],
  ["a team's own machine", { RUNNER_ENVIRONMENT: 'self-hosted' }],
  ['an app without environments', { ENVIRONMENTS: '[]' }],
])('refuses %s', (_, env) => {
  const { status, stdout } = guard(env);
  expect(status).toBe(1);
  expect(stdout).toContain('::error');
});
