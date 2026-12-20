/** Runs token.sh with a fake AWS and GitHub. The fake KMS signs with a real key, so the signature can be checked. */
import { spawnSync } from 'node:child_process';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'token-'));
  writeFileSync(join(dir, 'key.pem'), privateKey.export({ type: 'pkcs1', format: 'pem' }));
  writeFileSync(join(dir, 'output'), '');
  const command = (name: string, script: string) => writeFileSync(join(dir, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${dir}/calls"\n${script}`, { mode: 0o755 });
  command('aws', `
    if [ "$1 $2" = "sts assume-role-with-web-identity" ]; then
      [ -z "\${REFUSE:-}" ] || { echo AccessDenied >&2; exit 254; }
      echo '{"Credentials":{"AccessKeyId":"id","SecretAccessKey":"aws-secret","SessionToken":"aws-session"}}'
    else
      [ "$AWS_SECRET_ACCESS_KEY $AWS_SESSION_TOKEN" = "aws-secret aws-session" ] || exit 1
      while [ "$1" != --message ]; do shift; done
      printf %s "$2" | openssl dgst -sha256 -sign "${dir}/key.pem" | base64 -w0
    fi`);
  command('curl', `
    case "$*" in
      *audience=sts.amazonaws.com) echo '{"value":"identity"}' ;;
      *repos/poc-myci/gitops/installation) echo '{"id":7}' ;;
      *app/installations/7/access_tokens*) echo '{"token":"github-token"}' ;;
      *) exit 1 ;;
    esac`);
});
afterEach(() => rmSync(dir, { recursive: true }));

const run = (env: object = {}) =>
  spawnSync('bash', ['actions/gitops-token/token.sh'], {
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env.PATH}`, GITHUB_OUTPUT: join(dir, 'output'), GITHUB_API_URL: 'https://api', GITHUB_REPOSITORY_ID: '1', GITHUB_RUN_ID: '2',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://id?a=b', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request', ...env,
    },
  });

it('signs as the App, and asks for one repo and one permission', () => {
  const { status, stdout, stderr } = run();
  expect(stderr).toBe('');
  expect(status).toBe(0);
  expect(readFileSync(join(dir, 'output'), 'utf8')).toBe('token=github-token\n');
  const calls = readFileSync(join(dir, 'calls'), 'utf8');
  expect(calls).toContain('{"repositories":["gitops"],"permissions":{"contents":"write"}}');

  const jwt = /Bearer ([\w-]+\.[\w-]+\.[\w-]+) /.exec(calls)![1]!;
  const [header, claims, signature] = jwt.split('.') as [string, string, string];
  expect(createVerify('sha256').update(`${header}.${claims}`).verify(publicKey, signature, 'base64url')).toBe(true);
  const { iss, iat, exp } = JSON.parse(Buffer.from(claims, 'base64url').toString());
  expect(iss).toBe('Iv23limvoMuyMQyl3F0l');
  expect(exp - iat).toBeLessThanOrEqual(600); // the most that GitHub accepts

  // Everything that could be used is hidden in the log.
  for (const secret of ['identity', 'aws-secret', 'aws-session', jwt, 'github-token']) expect(stdout).toContain(`::add-mask::${secret}\n`);
  expect(stdout.replaceAll(/^::add-mask::.*$/gm, '').trim()).toBe('');
});

it('stops when AWS refuses the job', () => {
  const { status, stdout } = run({ REFUSE: 'yes' });
  expect(status).toBe(1);
  expect(stdout).toContain('AWS did not accept the identity of this job');
  expect(readFileSync(join(dir, 'output'), 'utf8')).toBe('');
});
