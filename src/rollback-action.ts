/** The action "rollback": lets an approver put an earlier release back. Without a token for the GitOps repo, it only looks. */
import { readFileSync } from 'node:fs';
import { addSummary, env, input, registry, runAction, setOutputs } from './action.ts';
import { github } from './github.ts';
import { findApp } from './registry.ts';
import { authorise, findTarget, RESUME, resume, rollBack, type Request } from './rollback.ts';

await runAction('Rollback', async () => {
  const app = findApp(registry(), Number(env('GITHUB_REPOSITORY_ID')));
  // From GitHub, and not from the app's workflow, which could pass on something else than the person chose.
  const event = JSON.parse(readFileSync(env('GITHUB_EVENT_PATH'), 'utf8'));
  const { action = '', environment = '', commit = '' } = event.inputs ?? {};
  const request: Request = { action, environment, commit: commit.trim() };
  const people = [...new Set([env('GITHUB_ACTOR'), env('GITHUB_TRIGGERING_ACTOR')])];
  authorise(app, request, {
    event: env('GITHUB_EVENT_NAME'),
    ref: env('GITHUB_REF'),
    defaultBranch: event.repository?.default_branch,
    runner: env('RUNNER_ENVIRONMENT'),
    people,
  });

  const run = `${env('GITHUB_SERVER_URL')}/${env('GITHUB_REPOSITORY')}/actions/runs/${env('GITHUB_RUN_ID')}`;
  const reader = github(input('token'), env('GITHUB_API_URL'));
  const token = process.env['INPUT_GITOPS-TOKEN'];
  const writer = token ? github(token, env('GITHUB_API_URL')) : undefined;
  const by = people.join(', ');

  if (request.action === RESUME) {
    if (!writer) return;
    const fix = await resume(reader, writer, app, environment, request.commit, by, run);
    addSummary(`### ${environment} takes releases of ${app.app} again, if they have \`${fix}\`\n\nWhat runs there has not changed. Release the fix now, or run the failed jobs of its release again.\n`);
    return;
  }
  const target = await findTarget(reader, app.app, environment, request.commit, run);
  if (!writer) {
    setOutputs({ image: target.image, commit: target.commit, app: app.app });
    return;
  }
  // What was checked in between has to be what comes back.
  if (target.commit !== input('commit')) throw new Error(`The release to go back to changed from ${input('commit')} to ${target.commit}`);
  setOutputs({ release: await rollBack(reader, writer, app.app, environment, target, by, run) });
  addSummary(`### ${app.app} in ${environment} goes back to \`${target.commit}\`\n\nNo release reaches ${environment} until an approver runs this workflow with "${RESUME}" and the commit of the fix.\n`);
});
