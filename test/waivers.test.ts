import { expect, it } from 'vitest';
import type { Policy } from '../src/policy.ts';
import { parseRegistry } from '../src/registry.ts';
import { activeWaivers } from '../src/waivers.ts';

const policy: Policy = { maxChecks: 1, defaultTimeoutMinutes: 1, maxTimeoutMinutes: 1, maxWaiverDays: 30, maxReplicas: 3, maxCpuMillicores: 500, maxMemoryMi: 512, maxVariables: 50 };
const appWith = (waiver: object) =>
  parseRegistry(JSON.stringify({ apps: [{ app: 'a', repo: 'org/a', repositoryId: 1, image: 'ghcr.io/org/a', environments: ['dev'], approvers: [], waivers: [waiver] }] }))[0]!;
const waiver = { id: 'CVE-2026-12345', owner: 'ana', reason: 'The app never parses XML', until: '2026-12-20' };

it('counts until the end of its last day', () => {
  expect(activeWaivers(appWith(waiver), policy, '2026-12-20')).toEqual(['CVE-2026-12345']);
  expect(activeWaivers(appWith(waiver), policy, '2026-12-21')).toEqual([]);
});

it('cannot last longer than the policy allows', () => {
  expect(activeWaivers(appWith(waiver), policy, '2026-11-20')).toHaveLength(1);
  expect(() => activeWaivers(appWith(waiver), policy, '2026-11-19')).toThrow('at most 30 days');
});

it.each([
  ['an owner', { owner: undefined }],
  ['a reason', { reason: 'none' }],
  ['an end', { until: undefined }],
  ['an end that is a date', { until: 'next year' }],
  ['one vulnerability', { id: '*' }],
])('needs %s', (_, wrong) => {
  expect(() => appWith({ ...waiver, ...wrong })).toThrow('not valid');
});
