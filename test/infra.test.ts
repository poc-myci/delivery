import { describe, expect, it } from 'vitest';
import { checkInfra, describePlan, fillIn, namedIn, outputsOf, platformFile, requireFileNames } from '../src/infra.ts';

const source = 'git::https://github.com/poc-myci/terraform-modules.git//s3-bucket?ref=v1.0.0';
const uploads = { source, platform: '${var.platform}', name: 'uploads' };
const files = (...blocks: object[]) => ({ 'main.tf': Object.assign({ module: { uploads: [uploads] } }, ...blocks) });

describe("an app's Terraform", () => {
  it('may use modules, outputs and locals', () => {
    const content = files({ locals: [{ name: 'x-${local.other}' }], output: { bucket_arn: [{ value: '${module.uploads.arn}', description: 'd' }] } });
    expect(checkInfra(content)).toEqual(['bucket_arn']);
  });

  it.each([
    ['a resource', { resource: { aws_s3_bucket: { x: [{}] } } }, '"resource"'],
    ['a data source, which can run a program', { data: { external: { x: [{ program: ['sh'] }] } } }, '"data"'],
    ['a provider, which would choose the credentials', { provider: { aws: [{}] } }, '"provider"'],
    ['a backend', { terraform: [{}] }, '"terraform"'],
    ['a variable', { variable: { platform: [{}] } }, '"variable"'],
    ['an import', { import: [{}] }, '"import"'],
    ['no module', { module: {} }, 'no module'],
    ['a function', { locals: [{ x: '${file("/proc/self/environ")}' }] }, 'not allowed'],
    ['a function deep inside', { locals: [{ x: { y: [true, { z: 'a ${upper(local.x)}' }] } }] }, 'not allowed'],
    ['a directive', { locals: [{ x: '%{if true}x%{endif}' }] }, 'not allowed'],
    ['a key that is an expression', { locals: [{ x: { '${(local.k)}': 1 } }] }, 'a key'],
    ['another variable', { locals: [{ x: '${var.other}' }] }, 'not allowed'],
    ['a secret output', { output: { x: [{ value: 'v', sensitive: true }] } }, 'sensitive'],
    ['its own providers', { module: { x: [{ ...uploads, providers: {} }] } }, 'providers'],
  ])('must not have %s', (_, blocks, message) => {
    expect(() => checkInfra(files(blocks))).toThrow(message);
  });

  it.each([
    'git::https://github.com/evil/terraform-modules.git//s3-bucket?ref=v1.0.0',
    'git::https://github.com/poc-myci/terraform-modules.git//s3-bucket?ref=main',
    'git::https://github.com/poc-myci/terraform-modules.git//s3-bucket?ref=v1.0',
    'git::https://github.com/poc-myci/terraform-modules.git//s3-bucket?ref=v1.0.0-rc.1',
    'git::https://github.com/poc-myci/terraform-modules.git//s3-bucket',
    'git::https://github.com/poc-myci/terraform-modules.git//../x?ref=v1.0.0',
    'git::https://github.com/poc-myci/terraform-modules.git//s3-bucket?ref=v1.0.0&depth=1',
    'git::https://githubXcom/poc-myci/terraform-modules.git//s3-bucket?ref=v1.0.0',
    './local',
    `${source}\n`,
    '${local.source}',
    undefined,
  ])('must not take a module from %j', (from) => {
    expect(() => checkInfra(files({ module: { x: [{ ...uploads, source: from }] } }))).toThrow();
  });

  it.each(['main.tf.json', 'override.tf', 'main_override.tf', 'platform.tf', 'terraform.tfvars', '.terraform.lock.hcl', 'modules', '../x.tf', 'a b.tf'])('must not have the file %s', (name) => {
    expect(() => requireFileNames(['main.tf', name])).toThrow('not allowed');
  });
});

it('keeps a state and a prefix for each app and environment', () => {
  const of = (id: number, environment: string) => platformFile('a', id, environment) as any;
  expect(of(1, 'dev').terraform.backend.s3.key).toBe('dev/1.tfstate');
  expect(of(1, 'prod').variable.platform.default).toEqual({ app: 'a', environment: 'prod', prefix: 'myci-prod-1' });
});

describe('the plan for the approver', () => {
  const change = (address: string, ...actions: string[]) => ({ address, change: { actions } });

  it('says first what gets deleted', () => {
    const text = describePlan({ resource_changes: [change('a', 'create'), change('b', 'no-op'), change('c', 'delete', 'create')] });
    expect(text).toMatch(/^\*\*This deletes/);
    expect(text.indexOf('`c`')).toBeLessThan(text.indexOf('`a`'));
    expect(text).not.toContain('`b`');
  });

  it('says when nothing changes', () => {
    expect(describePlan({ resource_changes: [change('b', 'no-op')] })).toContain('No changes');
    expect(describePlan({})).toContain('No changes');
  });
});

describe('outputs', () => {
  it('fill in the variables of the app', () => {
    const outputs = outputsOf({ arn: { sensitive: false, value: 'arn:x' }, count: { sensitive: false, value: 2 } });
    expect(fillIn({ A: '${terraform.arn}/*', B: '$HOME ${terraform.count}' }, outputs)).toEqual({ A: 'arn:x/*', B: '$HOME 2' });
    expect(namedIn('${terraform.arn}/${terraform.count}')).toEqual(['arn', 'count']);
  });

  it('must be known, plain and not secret', () => {
    expect(() => fillIn({ A: '${terraform.other}' }, {})).toThrow('"other"');
    expect(() => fillIn({ A: '${terraform.toString}' }, {})).toThrow('"toString"');
    expect(() => outputsOf({ a: { sensitive: true, value: 'x' } })).toThrow('secret');
    expect(() => outputsOf({ a: { sensitive: false, value: ['x'] } })).toThrow('one line');
    expect(() => outputsOf({ a: { sensitive: false, value: 'x\ny' } })).toThrow('one line');
  });
});
