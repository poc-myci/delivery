import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

const release = {
  GITHUB_EVENT_NAME: 'push',
  GITHUB_REF: 'refs/heads/main',
  DEFAULT_BRANCH: 'main',
  CREATED: 'false',
  RUNNER_ENVIRONMENT: 'github-hosted',
  ENVIRONMENTS: '["dev"]',
  ENVIRONMENT: '',
  ACTION: '',
  UNTIL: '',
};
const byHand = { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/other', ACTION: 'release this branch', UNTIL: 'staging' };
const guard = (env: object) =>
  spawnSync('bash', ['actions/guard/guard.sh'], { encoding: 'utf8', env: { PATH: process.env.PATH, ...release, ...env } });

it('lets a push to the default branch through', () => {
  expect(guard({}).status).toBe(0);
});

it('lets a merge into a release branch through', () => {
  expect(guard({ GITHUB_REF: 'refs/heads/release/login-fix' }).status).toBe(0);
});

it.each(['dev', 'staging'])('lets a person release any branch to %s', (environment) => {
  expect(guard({ ...byHand, UNTIL: environment, ENVIRONMENT: 'dev' }).status).toBe(0);
});

it('lets a push into prod', () => {
  expect(guard({ ENVIRONMENT: 'prod' }).status).toBe(0);
});

it.each([
  ['a branch that a person sends to prod', { ...byHand, UNTIL: 'prod' }],
  ['the default branch that a person sends to prod', { ...byHand, GITHUB_REF: 'refs/heads/main', UNTIL: 'prod' }],
  ['a job for prod in a run for staging', { ...byHand, ENVIRONMENT: 'prod' }],
  ['a tag that a person releases', { ...byHand, GITHUB_REF: 'refs/tags/x' }],
  ['a rollback, which releases nothing', { ...byHand, ACTION: 'roll back' }],
  ['a release branch that is new', { GITHUB_REF: 'refs/heads/release/x', CREATED: 'true' }],
  ['a branch that only looks like a release branch', { GITHUB_REF: 'refs/heads/my/release/x' }],
  ['a release branch without a name', { GITHUB_REF: 'refs/heads/release/' }],
  ['a tag that looks like a release branch', { GITHUB_REF: 'refs/tags/release/x' }],
  ['a pull request', { GITHUB_EVENT_NAME: 'pull_request' }],
  ['a run started by hand, without a choice', { GITHUB_EVENT_NAME: 'workflow_dispatch' }],
  ['a push to another branch', { GITHUB_REF: 'refs/heads/other' }],
  ['a tag with the name of the default branch', { GITHUB_REF: 'refs/tags/main' }],
  ['an unknown default branch', { GITHUB_REF: 'refs/heads/', DEFAULT_BRANCH: '' }],
  ["a team's own machine", { RUNNER_ENVIRONMENT: 'self-hosted' }],
  ['an app without environments', { ENVIRONMENTS: '[]' }],
])('refuses %s', (_, env) => {
  const { status, stdout } = guard(env);
  expect(status).toBe(1);
  expect(stdout).toContain('::error');
});
