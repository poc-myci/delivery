/** The action "record": writes a signed promotion to the GitOps repo. */
import { readFileSync } from 'node:fs';
import { addSummary, env, input, runAction, setOutputs } from './action.ts';
import { github } from './github.ts';
import { envelopeOf, record } from './gitops.ts';
import type { Promotion } from './promotion.ts';

await runAction('Promotion', async () => {
  const promotion = JSON.parse(input('promotion')) as Promotion;
  const { changed, commit } = await record(github(input('token'), env('GITHUB_API_URL')), promotion, envelopeOf(readFileSync(input('bundle'), 'utf8')));
  setOutputs({ commit });
  const { app, environment, digest, approvers } = promotion;
  addSummary(`### ${app} → ${environment}\n\n${changed ? 'Sent' : 'Already there'}: \`${digest}\`${approvers.length ? `, approved by ${approvers.join(', ')}` : ''}\n`);
});
