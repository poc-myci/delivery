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

// Requirement R4: each environment opens only after a success in the one before.
it('a release proves each environment before the next one', () => {
  const { jobs } = parse(readFileSync('.github/workflows/release.yml', 'utf8'));
  expect(jobs['handoff-staging'].needs).toContain('prove-dev');
  expect(jobs['approve-prod'].needs).toEqual(expect.arrayContaining(['prove-staging', 'hold-prod']));
  expect(jobs['handoff-prod'].needs).toContain('approve-prod');
  expect(jobs['hold-prod'].if).toContain('!github.event.inputs.action'); // requirement R1.3: by hand, a branch stops before prod
  for (const name of ['handoff-staging', 'approve-prod', 'handoff-prod']) expect(jobs[name].if ?? '').not.toMatch(/always|failure|cancelled/);
});

// Requirement R4.5: a rollback returns to a release whose success was signed, and builds nothing.
it('a rollback checks the signature before it can write', () => {
  const { rollback, verify } = parse(readFileSync('.github/workflows/release.yml', 'utf8')).jobs;
  expect(verify.if).toBe("(!github.event.inputs.action || github.event.inputs.action == 'release this branch') && !github.event.created");
  expect(rollback.if).toBe("github.event.inputs.action && github.event.inputs.action != 'release this branch'");
  const step = (text: string) => rollback.steps.findIndex((one: object) => JSON.stringify(one).includes(text));
  expect(step('gh attestation verify')).toBeGreaterThan(step('$/actions/rollback'));
  expect(step('$/actions/gitops-token')).toBeGreaterThan(step('gh attestation verify'));
});
