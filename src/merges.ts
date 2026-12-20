/** Finds the merges that changed nothing by themselves. */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isMergeByGitHub, type Commit } from './approval.ts';

/** Returns the SHAs of the merges that nobody has to answer for. */
export type CleanMerges = (commits: Commit[]) => Promise<ReadonlySet<string>>;

const run = promisify(execFile);

/**
 * GitHub also signs the merge in which a person solved a conflict on its website, and one that a workflow
 * made through the API with any content. So make each merge again, and compare the result.
 */
export function cleanMerges(url: string, token?: string): CleanMerges {
  return async (commits) => {
    const merges = [...new Map(commits.filter(isMergeByGitHub).map((commit) => [commit.sha, commit])).values()];
    const clean = new Set<string>();
    if (merges.length === 0) return clean;
    const dir = await mkdtemp(join(tmpdir(), 'merges-'));
    const header = token && `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
    // In the environment, because every process on the machine can read the arguments of another.
    const secret = header ? { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: header } : {};
    const git = async (...args: string[]) =>
      (await run('git', ['-C', dir, ...args], { env: { ...process.env, ...secret, GIT_TERMINAL_PROMPT: '0' }, timeout: 120_000, maxBuffer: 2 ** 26 })).stdout.trim();
    try {
      await git('init', '--quiet', '--bare');
      await git('remote', 'add', 'origin', url);
      // Without the content of files. Git fetches what a merge needs.
      await git('fetch', '--quiet', '--no-tags', '--filter=blob:none', 'origin', ...merges.map(({ sha }) => sha));
      for (const { sha } of merges) {
        const [tree, ...parents] = (await git('show', '--no-patch', '--format=%T %P', sha)).split(' ');
        if (parents.length !== 2) continue;
        const again = await git('merge-tree', '--write-tree', '--no-messages', parents[0]!, parents[1]!).catch((err: { code?: unknown }) => {
          if (err.code === 1) return undefined; // a conflict, so a person decided about the result
          throw err;
        });
        if (again === tree) clean.add(sha);
      }
      return clean;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
