import { globSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

// GitHub refuses an action with a field that it does not know. An unquoted comma is enough to add one.
it.each(globSync('actions/*/action.yml'))('%s has only fields that GitHub knows', (file) => {
  const { inputs = {}, outputs = {} } = parse(readFileSync(file, 'utf8'));
  for (const field of [...Object.values(inputs), ...Object.values(outputs)]) {
    expect(['description', 'required', 'default', 'value']).toEqual(expect.arrayContaining(Object.keys(field as object)));
  }
});

// Branch rules require only this job, so a job that it does not wait for could fail unnoticed.
it('verify / passed waits for every other job, and always runs', () => {
  const { passed, ...others } = parse(readFileSync('.github/workflows/verify.yml', 'utf8')).jobs;
  expect([...passed.needs].sort()).toEqual(Object.keys(others).sort());
  expect(passed.if).toBe('always()');
});
