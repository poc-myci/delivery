/** Runs the built action the way GitHub does. */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const SELF_TEST = '1503183115';
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'plan-'));
  mkdirSync(join(dir, 'repo/test/app'), { recursive: true });
  for (const file of ['output', 'summary']) writeFileSync(join(dir, file), '');
});
afterEach(() => rmSync(dir, { recursive: true }));

const manifest = () => join(dir, 'repo/test/app/delivery.yaml');

function run(repositoryId = SELF_TEST) {
  const { status, stdout } = spawnSync(process.execPath, ['actions/plan/dist/index.mjs'], {
    encoding: 'utf8',
    env: {
      GITHUB_REPOSITORY_ID: repositoryId,
      GITHUB_WORKSPACE: join(dir, 'repo'),
      GITHUB_OUTPUT: join(dir, 'output'),
      GITHUB_STEP_SUMMARY: join(dir, 'summary'),
    },
  });
  return { status, stdout, output: readFileSync(join(dir, 'output'), 'utf8') };
}

it('writes one line per output', () => {
  cpSync('test/app/delivery.yaml', manifest());
  const { status, output } = run();
  expect(status).toBe(0);
  const outputs = Object.fromEntries(output.trimEnd().split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  expect(Object.keys(outputs)).toEqual(['checks', 'smoke', 'deploy', 'environments', 'image', 'path', 'waivers']);
  expect(JSON.parse(outputs.checks!)).toHaveLength(2);
  expect(outputs.path).toBe('test/app');
});

it('keeps a command with several lines inside its own output', () => {
  writeFileSync(manifest(), 'checks:\n  - name: a\n    image: i\n    run: "true\\nimage=evil"\nsmoke: { port: 1, path: / }\n');
  expect(run().output).not.toMatch(/^image=evil/m);
});

it('keeps text from the manifest from reaching GitHub as a command', () => {
  writeFileSync(manifest(), '"x\\n::warning::evil": 1\n');
  const { status, stdout } = run();
  expect(status).toBe(1);
  expect(stdout.trimEnd().split('\n')).toHaveLength(1);
});

it('refuses a link to a file outside the repo', () => {
  writeFileSync(join(dir, 'secret'), 'checks: secret-text');
  symlinkSync(join(dir, 'secret'), manifest());
  const { status, stdout } = run();
  expect(status).toBe(1);
  expect(stdout).toContain('must be a file in this repo');
  expect(stdout).not.toContain('secret-text');
});

it('explains a missing manifest and an unregistered repo', () => {
  expect(run().stdout).toContain('There is no delivery.yaml in test/app');
  expect(run('1').stdout).toContain('not registered');
});
