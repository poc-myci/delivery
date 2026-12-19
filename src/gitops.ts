import { parseAllDocuments, stringify } from 'yaml';
import type { GitHub } from './github.ts';
import type { Promotion } from './promotion.ts';

export const GITOPS_REPO = 'poc-myci/gitops';
const COMMIT = 'delivery/commit';
const wave = (number: number) => ({ 'argocd.argoproj.io/sync-wave': String(number) });
/** Apps that were released before Argo Rollouts still have a Deployment. */
const WORKLOADS = ['Rollout', 'Deployment'];

export const pathOf = (app: string, environment: string): string => `environments/${environment}/${app}.yaml`;

interface File {
  content: string;
  sha: string;
}

const read = (api: GitHub, app: string, environment: string): Promise<File | undefined> =>
  api.find<File>(`/repos/${GITOPS_REPO}/contents/${pathOf(app, environment)}`);

const textOf = (file: File): string => Buffer.from(file.content, 'base64').toString();
const parse = (file: File) => parseAllDocuments(textOf(file)).map((document) => document.toJS());

/** The commit that an environment runs now. Undefined before the first promotion. */
export async function currentCommit(api: GitHub, app: string, environment: string): Promise<string | undefined> {
  const file = await read(api, app, environment);
  if (!file) return undefined;
  const commit: unknown = parse(file).find((document) => WORKLOADS.includes(document?.kind))?.metadata?.annotations?.[COMMIT];
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) throw new Error(`${pathOf(app, environment)} does not say which commit it runs`);
  return commit;
}

/**
 * What an environment should run. Users reach a new version only after its tests have passed.
 * Argo Rollouts does not test the first version, which has nothing to replace, so Argo CD does that afterwards.
 */
export function manifest({ app, environment, image, digest, deploy, commit, branch, startedBy, run }: Promotion, first: boolean): string {
  const namespace = `${app}-${environment}`;
  const labels = { app };
  const preview = `${app}-preview`;
  // Kubernetes then refuses an image that runs as root, or that names its user instead of numbering it.
  const container = { name: 'app', image: `${image}@${digest}`, securityContext: { runAsNonRoot: true, allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } } };
  const service = (name: string) => ({ apiVersion: 'v1', kind: 'Service', metadata: { name, namespace, labels }, spec: { selector: labels, ports: [{ port: deploy.port }] } });
  const { postDeploy } = deploy;
  const documents: object[] = [
    service(app),
    service(preview),
    {
      apiVersion: 'argoproj.io/v1alpha1',
      kind: 'Rollout',
      metadata: { name: app, namespace, labels, annotations: { [COMMIT]: commit, 'delivery/branch': branch, 'delivery/started-by': startedBy, 'delivery/run': run, ...wave(1) } },
      spec: {
        progressDeadlineSeconds: 300, // then the deploy has failed
        selector: { matchLabels: labels },
        strategy: {
          blueGreen: {
            activeService: app,
            previewService: preview,
            ...(postDeploy && {
              prePromotionAnalysis: {
                templates: [{ templateName: 'post-deploy', clusterScope: true }],
                args: [
                  { name: 'image', value: container.image },
                  { name: 'script', value: postDeploy.run },
                  { name: 'url', value: `http://${preview}:${deploy.port}` },
                  { name: 'seconds', value: String(postDeploy.timeoutMinutes * 60) },
                ],
              },
            }),
          },
        },
        template: {
          // The commit gives each release new pods. Without them, a release with the same image would not be tested.
          metadata: { labels, annotations: { [COMMIT]: commit } },
          spec: {
            automountServiceAccountToken: false,
            // Without it, Argo CD would call an app healthy that runs but does not answer.
            containers: [{ ...container, readinessProbe: { httpGet: { port: deploy.port, path: deploy.path } } }],
          },
        },
      },
    },
    // Argo CD waits for the health of a wave only when another one follows. Without this last object,
    // it would report a success before the new version was tested.
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: `${app}-released`, namespace, labels, annotations: wave(2) }, data: { commit } },
  ];
  if (postDeploy && first) {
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
            activeDeadlineSeconds: postDeploy.timeoutMinutes * 60,
            containers: [{ ...container, command: ['sh', '-c', postDeploy.run], env: [{ name: 'APP_URL', value: `http://${app}:${deploy.port}` }] }],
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
  const content = manifest(promotion, !file || !parse(file).some((document) => document?.kind === 'Rollout'));
  const path = pathOf(app, environment);
  // A first release that runs again is still the first, so that it cannot get past its tests.
  if (file && [content, manifest(promotion, true)].includes(textOf(file))) {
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
