import { parse, stringify } from 'yaml';
import type { GitHub } from './github.ts';
import type { Promotion } from './promotion.ts';

export const GITOPS_REPO = 'poc-myci/gitops';
const COMMIT = 'delivery/commit';

const pathOf = (app: string, environment: string): string => `environments/${environment}/${app}.yaml`;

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
  const commit: unknown = parse(Buffer.from(file.content, 'base64').toString())?.metadata?.annotations?.[COMMIT];
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) throw new Error(`${pathOf(app, environment)} does not say which commit it runs`);
  return commit;
}

export function manifest({ app, environment, image, digest, commit, run }: Promotion): string {
  const labels = { app };
  return `# Written by the delivery platform. To roll back, revert a commit.\n${stringify({
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name: app, namespace: `${app}-${environment}`, labels, annotations: { [COMMIT]: commit, 'delivery/run': run } },
    spec: {
      selector: { matchLabels: labels },
      template: {
        metadata: { labels },
        spec: {
          automountServiceAccountToken: false,
          containers: [{ name: 'app', image: `${image}@${digest}`, securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } } }],
        },
      },
    },
  })}`;
}

/** GitHub refuses the write when the file has changed since it was read. */
export async function record(api: GitHub, promotion: Promotion): Promise<boolean> {
  const { app, environment, digest, approvers, run } = promotion;
  const file = await read(api, app, environment);
  const content = manifest(promotion);
  if (file && Buffer.from(file.content, 'base64').toString() === content) return false;
  await api.put(`/repos/${GITOPS_REPO}/contents/${pathOf(app, environment)}`, {
    message: `Release ${app} to ${environment}\n\nDigest: ${digest}\nApproved by: ${approvers.join(', ') || 'nobody, not needed'}\nRun: ${run}`,
    content: Buffer.from(content).toString('base64'),
    ...(file && { sha: file.sha }),
  });
  return true;
}
