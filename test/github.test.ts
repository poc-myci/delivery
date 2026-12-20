import { expect, it } from 'vitest';
import { github } from '../src/github.ts';

const answering = (...statuses: number[]) => {
  const calls: string[] = [];
  const request = (async (_: string, init: RequestInit) => {
    calls.push(init.method!);
    return new Response('{"done":true}', { status: statuses[Math.min(calls.length, statuses.length) - 1]! });
  }) as typeof fetch;
  return { calls, api: github('token', 'https://api', request, 0) };
};

it('tries a write again when another app writes to the repo at the same moment', async () => {
  const { api, calls } = answering(409, 409, 200);
  expect(await api.put('/file', {})).toEqual({ done: true });
  expect(calls).toEqual(['PUT', 'PUT', 'PUT']);
});

it('gives up after some conflicts, and at once for anything else', async () => {
  const conflict = answering(409);
  await expect(conflict.api.put('/file', {})).rejects.toThrow('409');
  expect(conflict.calls).toHaveLength(5);
  const refused = answering(403);
  await expect(refused.api.delete('/file', {})).rejects.toThrow('403');
  expect(refused.calls).toEqual(['DELETE']);
});
