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
  deploy: { port: 8080, path: '/', access: { public: true, callers: ['b', 'c'] }, replicas: 2, resources: { cpu: '100m', memory: '128Mi' }, env: { A: 'yes', B: 'a "b" <c> {{ .Values.app }}' } },
  commit: 'c'.repeat(40),
  branch: 'feature/"a" #b',
  startedBy: 'ana',
  authors: [],
  approvers: [],
  run: 'https://github.com/poc-myci/a/actions/runs/1',
};

const envelope = '{"payload":"e30=","signatures":[{"sig":"a+/="}]}';

describe.skipIf(!CLUSTERS)('the chart accepts a record', () => {
  it('without tests', () => {
    const kinds = render(recordOf(promotion, true, envelope)).map(({ kind }) => kind);
    expect(kinds).toEqual(expect.arrayContaining(['ConfigMap', 'Rollout', 'Service']));
    expect(kinds).not.toContain('Job');
  });

  it.each(['yes', 'a\nb "c" \'d\' # e', '{{ .Values.app }} {{args.url}}', `${'long '.repeat(40)}`.trim(), '1', 'a: b'])('and keeps the tests %j as they are', (run) => {
    const tested = { ...promotion, deploy: { ...promotion.deploy, postDeploy: { run, timeoutMinutes: 2 } } };
    const find = (kind: string) => render(recordOf(tested, true, envelope)).find((document) => document.kind === kind);
    expect(find('Job').spec.template.metadata.annotations['delivery/promotion']).toBe(envelope);
    const { blueGreen, canary } = find('Rollout').spec.strategy;
    const { args } = blueGreen?.prePromotionAnalysis ?? canary.steps.find(({ analysis }: any) => analysis).analysis;
    expect(args).toContainEqual({ name: 'script', value: run });
    expect(args).toContainEqual({ name: 'seconds', value: '120' });
    expect(find('Job').spec.template.spec.containers[0].command).toEqual(['sh', '-c', run]);
  });

  it('with the settings and the signed promotion as they are', () => {
    const { replicas, template } = render(recordOf(promotion, false, envelope)).find(({ kind }) => kind === 'Rollout').spec;
    expect(replicas).toBe(2);
    expect(template.metadata.annotations['delivery/promotion']).toBe(envelope);
    expect(template.spec.containers[0].env).toEqual([{ name: 'A', value: 'yes' }, { name: 'B', value: 'a "b" <c> {{ .Values.app }}' }]);
    expect(template.spec.containers[0].resources).toEqual({ requests: { cpu: '100m', memory: '128Mi' }, limits: { memory: '128Mi' } });
  });

  it('with its callers as they were signed', () => {
    const list = (access: typeof promotion.deploy.access) => {
      const made = render(recordOf({ ...promotion, deploy: { ...promotion.deploy, access } }, false, envelope));
      const policy = made.find(({ kind, metadata }) => kind === 'AuthorizationPolicy' && metadata.name === 'callers');
      return { signed: made.find(({ kind }) => kind === 'ReplicaSet').spec.template.metadata.annotations['delivery/callers'], open: policy?.spec.rules[0].from[0].source.principals };
    };
    const callers = ['prod.poc-myci/ns/ingress/sa/ingress-istio', 'prod.poc-myci/ns/b-prod/sa/b', 'prod.poc-myci/ns/c-prod/sa/c'];
    expect(list(promotion.deploy.access)).toEqual({ signed: callers.join(','), open: callers });
    expect(list({ public: false, callers: [] })).toEqual({ signed: '', open: undefined });
  });

  it.each(['0'.repeat(40), `1e${'2'.repeat(38)}`, '1'.repeat(40)])('of the commit %s', (commit) => {
    const rollout = render(recordOf({ ...promotion, commit }, false, envelope)).find(({ kind }) => kind === 'Rollout');
    expect(rollout.metadata.annotations).toMatchObject({ 'delivery/commit': commit, 'delivery/branch': promotion.branch, 'delivery/started-by': 'ana' });
  });
});
