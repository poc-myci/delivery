import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseManifest } from '../src/manifest.ts';
import { plan, settingsOf } from '../src/plan.ts';
import { parsePolicy } from '../src/policy.ts';
import { findApp, parseRegistry } from '../src/registry.ts';

const policy = { maxChecks: 2, defaultTimeoutMinutes: 10, maxTimeoutMinutes: 30, maxWaiverDays: 30, maxReplicas: 3, maxCpuMillicores: 500, maxMemoryMi: 512, maxVariables: 2 };
const manifest = (checks: string, smoke = '{ port: 8080, path: /health }') => `checks: ${checks}\nsmoke: ${smoke}`;
const unit = '{ name: unit, image: "node:22", run: npm test }';

const entry = (fields: object) => ({
  app: 'a', repo: 'org/a', repositoryId: 1, image: 'ghcr.io/org/a', environments: ['dev', 'staging'], approvers: ['ana'], ...fields,
});
const registry = (...apps: object[]) => parseRegistry(JSON.stringify({ apps }));

it('plans the checks of the manifest, with what the platform decided', () => {
  const [app] = registry(entry({}));
  expect(plan(app!, parseManifest(manifest(`[${unit}]`), policy), policy, [app!])).toEqual({
    app: 'a',
    image: 'ghcr.io/org/a',
    path: '.',
    environments: ['dev', 'staging'],
    checks: [{ name: 'unit', image: 'node:22', run: 'npm test', timeoutMinutes: 10 }],
    smoke: { port: 8080, path: '/health', env: {} },
    deploy: { port: 8080, path: '/health', access: { public: false, callers: [] }, runtime: {} },
  });
});

it('plans the tests after a deploy, with a limit on their time', () => {
  const [app] = registry(entry({}));
  const planned = plan(app!, parseManifest(`${manifest(`[${unit}]`)}\npostDeploy: { run: npm run orders }`, policy), policy, [app!]);
  expect(planned.deploy.postDeploy).toEqual({ run: 'npm run orders', timeoutMinutes: 10 });
});

it('plans the settings of each environment', () => {
  const [app] = registry(entry({}));
  const runtime = '{ replicas: { prod: 3 }, resources: { cpu: 100m, memory: 128Mi }, env: { all: { A: a, B: "1" }, prod: { B: "2" } } }';
  const { deploy, smoke } = plan(app!, parseManifest(`${manifest(`[${unit}]`)}\nruntime: ${runtime}`, policy), policy, [app!]);
  expect(settingsOf(deploy, 'dev', {})).toEqual({ port: 8080, path: '/health', access: { public: false, callers: [] }, replicas: 1, resources: { cpu: '100m', memory: '128Mi' }, env: { A: 'a', B: '1' } });
  expect(settingsOf(deploy, 'prod', {})).toMatchObject({ replicas: 3, env: { A: 'a', B: '2' } });
  expect(smoke.env).toEqual({ A: 'a', B: '1' });
});

it('plans who may call the app, in a fixed order', () => {
  const [app] = registry(entry({}));
  const planned = (access: string) => plan(app!, parseManifest(`${manifest(`[${unit}]`)}\naccess: ${access}`, policy), policy, [app!, { ...app!, app: 'b' }, { ...app!, app: 'c' }]).deploy.access;
  expect(planned('{ public: true, callers: [c, b, c] }')).toEqual({ public: true, callers: ['b', 'c'] });
  expect(planned('{ callers: [b] }')).toEqual({ public: false, callers: ['b'] });
  expect(() => planned('{ callers: [b, nobody] }')).toThrow('lets nobody call this app, but no app has that name');
  expect(() => planned('{ callers: ["*"] }')).toThrow('access');
});

describe('a manifest is refused', () => {
  const withRuntime = (runtime: string) => `${manifest(`[${unit}]`)}\nruntime: ${runtime}`;

  it.each([
    ['without checks', manifest('[]'), 'checks'],
    ['with too many checks', manifest('[{name: a, image: i, run: r}, {name: b, image: i, run: r}, {name: c, image: i, run: r}]'), 'at most 2 checks'],
    ['with the same name twice', manifest(`[${unit}, ${unit}]`), 'duplicate name "unit"'],
    ['with a timeout that is too long', manifest('[{name: a, image: i, run: r, timeoutMinutes: 31}]'), 'at most 30 minutes'],
    ['with an option for Docker as the image', manifest('[{name: a, image: --privileged, run: r}]'), 'image name'],
    ['with tests after a deploy that take too long', `${manifest(`[${unit}]`)}\npostDeploy: { run: r, timeoutMinutes: 31 }`, 'at most 30 minutes'],
    ['with a smoke path that leaves the app', manifest(`[${unit}]`, '{ port: 8080, path: "@evil.example/" }'), 'must start with'],
    ['with something that the platform decides', `${manifest(`[${unit}]`)}\nenvironments: [prod]`, 'environments'],
    ['with too many replicas', withRuntime('{ replicas: { prod: 4 } }'), 'at most 3'],
    ['with no replicas', withRuntime('{ replicas: { prod: 0 } }'), 'replicas'],
    ['with too much processor', withRuntime('{ resources: { cpu: 501m, memory: 1Mi } }'), 'at most 500m'],
    ['with too much memory', withRuntime('{ resources: { cpu: 1m, memory: 513Mi } }'), 'at most 512Mi'],
    ['with memory in another unit', withRuntime('{ resources: { cpu: 1m, memory: 1Gi } }'), 'such as 100Mi'],
    ['with too many variables', withRuntime('{ env: { dev: { A: a, B: b, C: c } } }'), 'at most 2 variables'],
    ['with a variable that is a number', withRuntime('{ env: { all: { A: 1 } } }'), 'expected string'],
    ['with a variable of two lines', withRuntime('{ env: { all: { A: "a\\nB=b" } } }'), 'one line'],
    ['with a variable in lowercase', withRuntime('{ env: { all: { a: b } } }'), 'runtime.env.all'],
    ['with settings for an unknown environment', withRuntime('{ env: { test: { A: a } } }'), 'test'],
    ['that is not YAML', 'checks: [', 'not valid YAML'],
    ['that is empty', '', 'not valid'],
  ])('%s', (_, yaml, message) => {
    expect(() => parseManifest(yaml, policy)).toThrow(message);
  });
});

describe('the registry', () => {
  it('finds an app by the ID of its repo only', () => {
    const apps = registry(entry({}), entry({ app: 'b', repo: 'org/b', repositoryId: 2, image: 'ghcr.io/org/b' }));
    expect(findApp(apps, 2).app).toBe('b');
    expect(() => findApp(apps, 3)).toThrow('not registered');
  });

  it.each([
    ['two apps with one image', [entry({}), entry({ app: 'b', repo: 'org/b', repositoryId: 2 })], 'used twice'],
    ['a gap in the environments', [entry({ environments: ['dev', 'prod'] })], 'without gaps'],
    ['nobody to approve', [entry({ environments: ['dev', 'staging', 'prod'], approvers: [] })], 'at least one approver'],
    ['a path outside the repo', [entry({ path: '../other' })], 'relative directory'],
  ])('refuses %s', (_, apps, message) => {
    expect(() => registry(...apps)).toThrow(message);
  });

  it('and the policy in this repo are valid', () => {
    expect(parseRegistry(readFileSync('apps/apps.yaml', 'utf8')).length).toBeGreaterThan(0);
    expect(() => parsePolicy(readFileSync('policy/policy.yaml', 'utf8'))).not.toThrow();
  });
});
