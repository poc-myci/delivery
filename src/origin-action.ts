/** The action "origin": says whether this commit may go to prod, before anybody is asked to approve it. */
import { addSummary, env, input, runAction, setOutputs } from './action.ts';
import { github } from './github.ts';
import { originOf } from './origin.ts';

await runAction('Origin', async () => {
  const origin = await originOf(github(input('token'), env('GITHUB_API_URL')), env('GITHUB_REPOSITORY'), env('GITHUB_SHA'));
  setOutputs({ prod: String(origin !== undefined) });
  addSummary(origin ? `### May go to prod\n\nThe commit is in \`${origin}\`.\n` : '### Stops before prod\n\nThe commit is not in `main` or a `release/` branch.\n');
});
