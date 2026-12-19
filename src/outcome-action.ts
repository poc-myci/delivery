/** The action "outcome": waits until the cluster says how a deploy went, and describes a success for signing. */
import { setTimeout as sleep } from 'node:timers/promises';
import { addSummary, env, input, registry, runAction, setOutputs } from './action.ts';
import { github } from './github.ts';
import { outcome } from './proof.ts';
import { findApp } from './registry.ts';
import { InputError } from './schema.ts';

const PAUSE_MS = 10_000;

await runAction('Deploy', async () => {
  const api = github(input('token'), env('GITHUB_API_URL'));
  const { app } = findApp(registry(), Number(env('GITHUB_REPOSITORY_ID')));
  const environment = input('environment');
  const commit = input('commit');
  const deadline = Date.now() + Number(input('minutes')) * 60_000;
  for (;;) {
    const result = await outcome(api, app, environment, commit);
    if (result === 'success') break;
    if (result === 'failure') {
      setOutputs({ failed: 'true' }); // and not only a cluster that did not answer
      throw new InputError(`${app} did not become healthy in ${environment}, or its tests after the deploy failed. Argo CD in that cluster has the details.`);
    }
    if (Date.now() > deadline) throw new InputError(`The cluster of ${environment} did not report in time. Check that it runs, and then run the failed jobs again.`);
    await sleep(PAUSE_MS);
  }
  const run = `${env('GITHUB_SERVER_URL')}/${env('GITHUB_REPOSITORY')}/actions/runs/${env('GITHUB_RUN_ID')}`;
  setOutputs({ success: JSON.stringify({ app, environment, commit: env('GITHUB_SHA'), gitops: commit, run }) });
  addSummary(`### ${app} works in ${environment}\n`);
});
