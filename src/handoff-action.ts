/** The action "handoff": decides whether this run may promote its image, and describes the promotion for signing. */
import { env, input, registry, runAction, setOutputs } from './action.ts';
import { github } from './github.ts';
import { currentRelease } from './gitops.ts';
import { cleanMerges } from './merges.ts';
import type { Deploy } from './plan.ts';
import { promote } from './promotion.ts';
import { findApp } from './registry.ts';
import { requireNoHold } from './rollback.ts';

await runAction('Promotion', async () => {
  const api = github(input('token'), env('GITHUB_API_URL'));
  const app = findApp(registry(), Number(env('GITHUB_REPOSITORY_ID')));
  const environment = input('environment');
  await requireNoHold(api, app, environment, env('GITHUB_SHA'));
  const promotion = await promote(api, {
    app,
    environment,
    image: input('image'),
    digest: input('digest'),
    deploy: JSON.parse(input('deploy')) as Deploy,
    outputs: JSON.parse(input('outputs')) as Record<string, string>,
    commit: env('GITHUB_SHA'),
    branch: env('GITHUB_REF_NAME'),
    startedBy: env('GITHUB_TRIGGERING_ACTOR'),
    runId: env('GITHUB_RUN_ID'),
    runUrl: `${env('GITHUB_SERVER_URL')}/${env('GITHUB_REPOSITORY')}/actions/runs/${env('GITHUB_RUN_ID')}`,
    current: await currentRelease(api, app.app, environment),
  }, cleanMerges(`${env('GITHUB_SERVER_URL')}/${app.repo}`, input('token')));
  console.log(promotion);
  setOutputs({ promotion: JSON.stringify(promotion) });
});
