/** The action "authorship": tells a pull request early when its commits could not be promoted later. */
import { readFileSync } from 'node:fs';
import { env, input, runAction } from './action.ts';
import { peopleOf, type Commit } from './approval.ts';
import { github } from './github.ts';

await runAction('Authorship', async () => {
  const { base, head } = JSON.parse(readFileSync(env('GITHUB_EVENT_PATH'), 'utf8')).pull_request as Record<'base' | 'head', { sha: string }>;
  const api = github(input('token'), env('GITHUB_API_URL'));
  const { commits } = await api.get<{ commits: Commit[] }>(`/repos/${env('GITHUB_REPOSITORY')}/compare/${base.sha}...${head.sha}`);
  console.log(`Written by ${peopleOf(commits).join(', ')}`);
});
