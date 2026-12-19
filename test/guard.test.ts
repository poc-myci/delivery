import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

const release = {
  GITHUB_EVENT_NAME: 'push',
  GITHUB_REF: 'refs/heads/main',
  RUNNER_ENVIRONMENT: 'github-hosted',
  ENVIRONMENTS: '["dev"]',
};
const guard = (env: object) =>
  spawnSync('bash', ['actions/guard/guard.sh'], { encoding: 'utf8', env: { PATH: process.env.PATH, ...release, ...env } });

it.each([
  ['a push to main', {}],
  ['a push to another branch', { GITHUB_REF: 'refs/heads/feature/x' }],
  ['a run started by hand', { GITHUB_EVENT_NAME: 'workflow_dispatch' }],
])('lets %s through', (_, env) => {
  expect(guard(env).status).toBe(0);
});

it.each([
  ['a pull request', { GITHUB_EVENT_NAME: 'pull_request' }],
  ['a tag with the name of a branch', { GITHUB_REF: 'refs/tags/main' }],
  ['a branch without a name', { GITHUB_REF: 'refs/heads/' }],
  ["a team's own machine", { RUNNER_ENVIRONMENT: 'self-hosted' }],
  ['an app without environments', { ENVIRONMENTS: '[]' }],
])('refuses %s', (_, env) => {
  const { status, stdout } = guard(env);
  expect(status).toBe(1);
  expect(stdout).toContain('::error');
});
