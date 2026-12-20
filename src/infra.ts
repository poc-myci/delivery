/** What an app's own Terraform may say, and what the platform adds to it. Pure: infra-action.ts runs it. */
import { InputError } from './schema.ts';

const MODULES = 'git::https://github.com/poc-myci/terraform-modules.git//';
const SOURCE = new RegExp(`^${MODULES.replace(/[.]/g, '\\.')}[a-z0-9]+(-[a-z0-9]+)*\\?ref=v(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)$`);
const REGION = 'eu-west-2';
const ACCOUNT = '035262716141';
export const STATE_BUCKET = `poc-myci-app-state-${ACCOUNT}`;

/** Terraform merges a file named "override" into the others, and reads a .tf.json too. So only plain names are allowed. */
export function requireFileNames(names: string[]): void {
  for (const name of names) {
    if (!/^[a-z0-9][a-z0-9_-]*\.tf$/.test(name) || /(^|_)override\.tf$/.test(name) || name === 'platform.tf') {
      throw new InputError(`infra/${name} is not allowed. Use plain .tf files, and not a file that overrides others.`);
    }
  }
}

// A function such as file() could read the platform's credentials, so an expression is only ever a name.
const REFERENCE = /\$\{(module|local)(\.[a-z_][\w-]*)+\}|\$\{var\.platform\}/gi;

function requirePlain(value: unknown, where: string): void {
  if (typeof value === 'string') {
    if (/[$%]\{/.test(value.replace(REFERENCE, ''))) {
      throw new InputError(`${where} has an expression that is not allowed: ${value}. Use only module.NAME.OUTPUT, local.NAME and var.platform.`);
    }
  } else if (Array.isArray(value)) {
    value.forEach((one) => requirePlain(one, where));
  } else if (value !== null && typeof value === 'object') {
    for (const [key, one] of Object.entries(value)) {
      if (/[$%]\{/.test(key)) throw new InputError(`${where} has a key that is an expression: ${key}.`);
      requirePlain(one, where);
    }
  }
}

type Blocks = Record<string, Record<string, unknown>[]>;

/** Takes the app's files as JSON, the way hcl2json writes them. Returns the names of the outputs. */
export function checkInfra(files: Record<string, Record<string, unknown>>): string[] {
  const outputs: string[] = [];
  let modules = 0;
  for (const [file, content] of Object.entries(files)) {
    for (const [type, blocks] of Object.entries(content)) {
      if (!['module', 'output', 'locals'].includes(type)) {
        throw new InputError(`infra/${file} has "${type}". Only module, output and locals are allowed. The platform sets the provider and the state.`);
      }
      requirePlain(blocks, `infra/${file}`);
      if (type === 'locals') continue;
      for (const [name, bodies] of Object.entries(blocks as Blocks)) {
        for (const body of bodies) {
          if (type === 'module') {
            modules++;
            if (typeof body.source !== 'string' || !SOURCE.test(body.source)) {
              throw new InputError(`The module "${name}" must come from ${MODULES}NAME?ref=v1.2.3, with an exact version, and not from ${String(body.source)}.`);
            }
            for (const key of ['providers', 'version']) if (key in body) throw new InputError(`The module "${name}" must not set "${key}".`);
          } else {
            const other = Object.keys(body).find((key) => !['value', 'description'].includes(key));
            if (other) throw new InputError(`The output "${name}" must not set "${other}". Outputs end up in a public repo, so they cannot be secret.`);
            outputs.push(name);
          }
        }
      }
    }
  }
  if (modules === 0) throw new InputError('infra/ uses no module. Remove the folder if the app needs no infrastructure.');
  return outputs;
}

/** What the platform adds next to the app's files. The role that applies it can reach only names with this prefix. */
export function platformFile(app: string, repositoryId: number, environment: string): object {
  const platform = { app, environment, prefix: `myci-${environment}-${repositoryId}` };
  return {
    terraform: {
      required_version: '>= 1.11',
      required_providers: { aws: { source: 'hashicorp/aws', version: '~> 6.0' } },
      backend: { s3: { bucket: STATE_BUCKET, key: `${environment}/${repositoryId}.tfstate`, region: REGION, encrypt: true, use_lockfile: true, allowed_account_ids: [ACCOUNT] } },
    },
    provider: { aws: { region: REGION, allowed_account_ids: [ACCOUNT], default_tags: { tags: { app, environment } } } },
    variable: { platform: { type: 'object({ app = string, environment = string, prefix = string })', default: platform } },
  };
}

export const roleOf = (repositoryId: number, environment: string): string => `arn:aws:iam::${ACCOUNT}:role/myci-${environment}-${repositoryId}`;

interface Change {
  address: string;
  change: { actions: string[] };
}

/** For the approver, with what gets lost first. */
export function describePlan(plan: { resource_changes?: Change[] }): string {
  const changes = (plan.resource_changes ?? []).filter(({ change }) => !change.actions.every((action) => ['no-op', 'read'].includes(action)));
  if (changes.length === 0) return 'No changes to the infrastructure.\n';
  const lost = changes.filter(({ change }) => change.actions.includes('delete'));
  const list = (items: Change[]) => items.map(({ address, change }) => `- ${change.actions.join(', then ')}: \`${address}\`\n`).join('');
  const others = changes.filter((change) => !lost.includes(change));
  return `${lost.length ? `**This deletes infrastructure, and the data in it:**\n\n${list(lost)}\n` : ''}${others.length ? `${lost.length ? 'Also:\n\n' : ''}${list(others)}` : ''}`;
}

/** From "terraform output -json". Only plain values can go into a variable. */
export function outputsOf(raw: Record<string, { sensitive: boolean; value: unknown }>): Record<string, string> {
  return Object.fromEntries(Object.entries(raw).map(([name, { sensitive, value }]) => {
    if (sensitive) throw new InputError(`The output "${name}" is a secret, and outputs end up in a public repo.`);
    if (!['string', 'number', 'boolean'].includes(typeof value) || /\p{Cc}/u.test(String(value))) throw new InputError(`The output "${name}" must be one line of text, a number or a boolean.`);
    return [name, String(value)];
  }));
}

const PLACEHOLDER = /\$\{terraform\.([\w-]+)\}/g;

/** The outputs that a value names. */
export const namedIn = (value: string): string[] => [...value.matchAll(PLACEHOLDER)].map(([, name]) => name!);

/** Puts the outputs in the app's variables, before they are signed. */
export function fillIn(env: Record<string, string>, outputs: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(env).map(([key, value]) => [key, value.replace(PLACEHOLDER, (_, name: string) => {
    if (!Object.hasOwn(outputs, name)) throw new InputError(`The variable ${key} needs the output "${name}", which infra/ does not have.`);
    return outputs[name]!;
  })]));
}
