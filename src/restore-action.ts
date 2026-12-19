/** The action "restore": after a failed release, puts the last good one back in the GitOps repo. */
import { addSummary, env, input, registry, runAction } from './action.ts';
import { github } from './github.ts';
import { findApp } from './registry.ts';
import { restore } from './restore.ts';

await runAction('Restore', async () => {
  const { app } = findApp(registry(), Number(env('GITHUB_REPOSITORY_ID')));
  const environment = input('environment');
  const client = (token: string) => github(input(token), env('GITHUB_API_URL'));
  const run = `${env('GITHUB_SERVER_URL')}/${env('GITHUB_REPOSITORY')}/actions/runs/${env('GITHUB_RUN_ID')}`;
  const good = await restore(client('token'), client('gitops-token'), app, environment, input('commit'), run);
  addSummary(good ? `### ${app} in ${environment} is back on its last good release\n\nRelease \`${good}\` in the GitOps repo\n` : `### ${app} has no earlier release in ${environment} that worked\n\nThe failed release stays there.\n`);
});
