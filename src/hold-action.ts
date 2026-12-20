/** The action "hold": stops a release before anybody is asked to approve it, when the environment takes none after a rollback. */
import { env, input, registry, runAction } from './action.ts';
import { github } from './github.ts';
import { findApp } from './registry.ts';
import { requireNoHold } from './rollback.ts';

await runAction('Promotion', async () => {
  const app = findApp(registry(), Number(env('GITHUB_REPOSITORY_ID')));
  await requireNoHold(github(input('token'), env('GITHUB_API_URL')), app, input('environment'), env('GITHUB_SHA'));
});
