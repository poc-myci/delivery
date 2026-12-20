/** Gives records to the chart that reads them, in the repo clusters. CLUSTERS is the folder with that repo. */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { parseAllDocuments } from 'yaml';
import { recordOf } from '../src/gitops.ts';

const { CLUSTERS } = process.env;
const render = (record: string): any[] =>
  parseAllDocuments(execFileSync('helm', ['template', 'a', `${CLUSTERS}/chart`, '--namespace', 'a-prod', '--values', '-'], { input: record, encoding: 'utf8', stdio: 'pipe' }))
    .map((document) => document.toJS())
    .filter(Boolean);

const promotion = {
  app: 'a',
  environment: 'prod',
  image: 'ghcr.io/poc-myci/a',
  digest: `sha256:${'d'.repeat(64)}`,
  deploy: { port: 8080, path: '/' },
  commit: 'c'.repeat(40),
  authors: [],
  approvers: [],
  run: 'https://github.com/poc-myci/a/actions/runs/1',
};

describe.skipIf(!CLUSTERS)('the chart accepts a record', () => {
  it('without tests', () => {
    expect(render(recordOf(promotion, true)).map(({ kind }) => kind).sort()).toEqual(['ConfigMap', 'Rollout', 'Service', 'Service']);
  });

  it.each(['yes', 'a\nb "c" \'d\' # e', '{{ .Values.app }} {{args.url}}', `${'long '.repeat(40)}`.trim(), '1', 'a: b'])('and keeps the tests %j as they are', (run) => {
    const tested = { ...promotion, deploy: { ...promotion.deploy, postDeploy: { run, timeoutMinutes: 2 } } };
    const find = (kind: string) => render(recordOf(tested, true)).find((document) => document.kind === kind);
    const { args } = find('Rollout').spec.strategy.blueGreen.prePromotionAnalysis;
    expect(args).toContainEqual({ name: 'script', value: run });
    expect(args).toContainEqual({ name: 'seconds', value: '120' });
    expect(find('Job').spec.template.spec.containers[0].command).toEqual(['sh', '-c', run]);
  });

  it.each(['0'.repeat(40), `1e${'2'.repeat(38)}`, '1'.repeat(40)])('of the commit %s', (commit) => {
    const rollout = render(recordOf({ ...promotion, commit }, false)).find(({ kind }) => kind === 'Rollout');
    expect(rollout.metadata.annotations['delivery/commit']).toBe(commit);
  });
});
