import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanMerges } from '../src/merges.ts';

const dir = mkdtempSync(join(tmpdir(), 'merges-test-'));
const git = (...args: string[]) =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
const write = (name: string, content: string) => {
  writeFileSync(join(dir, name), content);
  git('add', '-A');
};
const commit = (): string => {
  git('commit', '-qm', 'x');
  return git('rev-parse', 'HEAD');
};
const byGitHub = (sha: string) => ({ sha, author: { login: 'ana' }, committer: { login: 'web-flow' }, parents: [{}, {}], commit: { verification: { verified: true } } });

describe('a merge by GitHub', () => {
  const merges: Record<string, string> = {};

  beforeAll(() => {
    git('init', '-qb', 'main');
    git('config', 'uploadpack.allowAnySHA1InWant', 'true'); // as GitHub does
    git('config', 'uploadpack.allowFilter', 'true');
    write('a', '1\n2\n3\n4\n5\n');
    commit();
    git('checkout', '-qb', 'theirs');
    write('a', '1\n2\n3\n4\nfive\n');
    commit();
    git('checkout', '-q', 'main');
    write('a', 'one\n2\n3\n4\n5\n');
    const base = commit();

    git('merge', '-q', '--no-commit', 'theirs');
    merges.clean = commit();

    git('reset', '-q', '--hard', base);
    git('merge', '-q', '--no-commit', 'theirs');
    write('b', 'hidden');
    merges.more = commit();

    git('reset', '-q', '--hard', base);
    write('a', '1\n2\n3\n4\n5!\n');
    commit();
    try {
      git('merge', '-q', '--no-commit', 'theirs');
    } catch {} // the conflict
    write('a', '1\n2\n3\n4\nsolved\n');
    merges.solved = commit();
    git('checkout', '-q', '--detach');
    for (const [name, sha] of Object.entries(merges)) git('branch', `keep-${name}`, sha);
  });
  afterAll(() => rmSync(dir, { recursive: true }));

  it('is clean only when the same merge gives the same files', async () => {
    const clean = await cleanMerges(`file://${dir}`)(Object.values(merges).map(byGitHub));
    expect([...clean]).toEqual([merges.clean]);
  });

  it('is never clean when a person made it', async () => {
    expect(await cleanMerges(`file://${dir}`)([{ ...byGitHub(merges.clean!), committer: { login: 'ana' } }])).toEqual(new Set());
  });

  it('stops the promotion when it cannot be checked', async () => {
    await expect(cleanMerges(`file://${dir}`)([byGitHub('0'.repeat(40))])).rejects.toThrow();
  });
});
