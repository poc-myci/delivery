import type { Policy } from './policy.ts';
import type { App } from './registry.ts';
import { InputError } from './schema.ts';

const DAY = 86_400_000;

/**
 * The vulnerabilities that the scan leaves out for an app. A waiver ends by itself after its last day, so that nobody
 * has to remember it. "today" is a date such as 2026-12-31.
 */
export function activeWaivers({ app, waivers = [] }: App, { maxWaiverDays }: Policy, today: string): string[] {
  const active = waivers.filter(({ until }) => until >= today);
  const long = active.find(({ until }) => (Date.parse(until) - Date.parse(today)) / DAY > maxWaiverDays);
  if (long) throw new InputError(`The waiver of ${app} for ${long.id} ends on ${long.until}. A waiver lasts at most ${maxWaiverDays} days.`);
  return active.map(({ id }) => id);
}
