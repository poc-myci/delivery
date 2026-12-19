import { parseAllDocuments, stringify } from 'yaml';
import type { GitHub } from './github.ts';
import type { Promotion } from './promotion.ts';

export const GITOPS_REPO = 'poc-myci/gitops';
const COMMIT = 'delivery/commit';
/** In a later wave than the Deployment, so that Argo CD finishes a sync only once the app is healthy. */
const LAST = { 'argocd.argoproj.io/sync-wave': '1' };

export const pathOf = (app: string, environment: string): string => `environments/${environment}/${app}.yaml`;

interface File {
  content: string;
  sha: string;
}

const read = (api: GitHub, app: string, environment: string): Promise<File | undefined> =>
  api.find<File>(`/repos/${GITOPS_REPO}/contents/${pathOf(app, environment)}`);

/** The commit that an environment runs now. Undefined before the first promotion. */
export async function currentCommit(api: GitHub, app: string, environment: string): Promise<string | undefined> {
  const file = await read(api, app, environment);
  if (!file) return undefined;
  const documents = parseAllDocuments(Buffer.from(file.content, 'base64').toString()).map((document) => document.toJS());
  const commit: unknown = documents.find((document) => document?.kind === 'Deployment')?.metadata?.annotations?.[COMMIT];
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) throw new Error(`${pathOf(app, environment)} does not say which commit it runs`);
  return commit;
}

export function manifest({ app, environment, image, digest, deploy, commit, branch, startedBy, run }: Promotion): string {
  const namespace = `${app}-${environment}`;
  const labels = { app };
  const container = { name: 'app', image: `${image}@${digest}`, securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } } };
  const documents: object[] = [
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: app, namespace, labels, annotations: { [COMMIT]: commit, 'delivery/branch': branch, 'delivery/started-by': startedBy, 'delivery/run': run } },
      spec: {
        progressDeadlineSeconds: 300, // then the deploy has failed
        selector: { matchLabels: labels },
        template: {
          metadata: { labels },
          spec: {
            automountServiceAccountToken: false,
            // Without it, Argo CD would call an app healthy that runs but does not answer.
            containers: [{ ...container, readinessProbe: { httpGet: { port: deploy.port, path: deploy.path } } }],
          },
        },
      },
    },
    { apiVersion: 'v1', kind: 'Service', metadata: { name: app, namespace, labels, annotations: LAST }, spec: { selector: labels, ports: [{ port: deploy.port }] } },
  ];
  if (deploy.postDeploy) {
    const { run: script, timeoutMinutes } = deploy.postDeploy;
    documents.push({
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: {
        name: `${app}-post-deploy`,
        namespace,
        // Argo CD runs it once the app is healthy, and the deploy fails when it fails.
        annotations: { 'argocd.argoproj.io/hook': 'PostSync', 'argocd.argoproj.io/hook-delete-policy': 'BeforeHookCreation' },
      },
      spec: {
        backoffLimit: 0,
        template: {
          // Its own labels, so that the Service sends it no traffic.
          metadata: { labels: { 'delivery/post-deploy': app } },
          spec: {
            automountServiceAccountToken: false,
            restartPolicy: 'Never',
            activeDeadlineSeconds: timeoutMinutes * 60,
            containers: [{ ...container, command: ['sh', '-c', script], env: [{ name: 'APP_URL', value: `http://${app}:${deploy.port}` }] }],
          },
        },
      },
    });
  }
  // Without aliases, which make a file that people review hard to read.
  return `# Written by the delivery platform. To roll back, revert a commit.\n${documents.map((document) => stringify(document, { aliasDuplicateObjects: false })).join('---\n')}`;
}

/** Returns the commit that has the release. GitHub refuses the write when the file has changed since it was read. */
export async function record(api: GitHub, promotion: Promotion): Promise<{ changed: boolean; commit: string }> {
  const { app, environment, digest, approvers, branch, startedBy, run } = promotion;
  const file = await read(api, app, environment);
  const content = manifest(promotion);
  const path = pathOf(app, environment);
  if (file && Buffer.from(file.content, 'base64').toString() === content) {
    const [latest] = await api.get<{ sha: string }[]>(`/repos/${GITOPS_REPO}/commits?path=${path}&per_page=1`);
    if (!latest) throw new Error(`${path} has no history`);
    return { changed: false, commit: latest.sha };
  }
  const { commit } = await api.put<{ commit: { sha: string } }>(`/repos/${GITOPS_REPO}/contents/${path}`, {
    message: `Release ${app} to ${environment}\n\nDigest: ${digest}\nBranch: ${branch}, started by ${startedBy}\nApproved by: ${approvers.join(', ') || 'nobody, not needed'}\nRun: ${run}`,
    content: Buffer.from(content).toString('base64'),
    ...(file && { sha: file.sha }),
  });
  return { changed: true, commit: commit.sha };
}
