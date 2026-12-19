/** What the actions written in TypeScript share. */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseRegistry, type App } from './registry.ts';
import { InputError } from './schema.ts';

// The actions run from actions/NAME/dist, in a checkout of the platform repo at one commit.
const PLATFORM = join(import.meta.dirname, '../../..');

export const platformFile = (path: string): string => readFileSync(join(PLATFORM, path), 'utf8');
export const registry = (): App[] => parseRegistry(platformFile('apps/apps.yaml'));

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export const input = (name: string): string => env(`INPUT_${name.toUpperCase()}`);

/** Line breaks would let a value add an output of its own. */
export function setOutputs(values: Record<string, string>): void {
  for (const [name, value] of Object.entries(values)) {
    if (/[\r\n]/.test(value)) throw new Error(`The output ${name} has a line break`);
    appendFileSync(env('GITHUB_OUTPUT'), `${name}=${value}\n`);
  }
}

export const addSummary = (markdown: string): void => appendFileSync(env('GITHUB_STEP_SUMMARY'), markdown);

/** Keeps the whole message in one annotation. Without this, a line in it could be read as a command. */
const escape = (text: string): string => text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

export async function runAction(title: string, main: () => void | Promise<void>): Promise<void> {
  try {
    await main();
  } catch (err) {
    const message = err instanceof InputError ? err.message : `The platform failed, not your app: ${(err as Error).stack}`;
    console.log(`::error title=${title}::${escape(message)}`);
    process.exitCode = 1;
  }
}
