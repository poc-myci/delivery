# delivery

A proof of concept for a governed delivery platform on GitHub Actions. App teams describe their app in one file, `delivery.yaml`. This repo owns everything else: how apps are checked, built, scanned, signed, approved and promoted.

## Repos

| Repo | Purpose |
| --- | --- |
| `delivery` | The platform: app registry, policy, planner, actions, workflows and cluster policy |
| [`gitops`](https://github.com/poc-myci/gitops) | What should run in each environment. The cluster reads it |
| [`github-config`](https://github.com/poc-myci/github-config) | The rules, environments and platform repos on GitHub, in Terraform |
| [`sample-app`](https://github.com/poc-myci/sample-app) | An ordinary app |
| [`hostile-app`](https://github.com/poc-myci/hostile-app) | An app that tries to get around the platform. Every attempt should fail |

## Layout

| Path | Contents |
| --- | --- |
| `apps/apps.yaml` | Which apps exist, with their repo, image, environments and approvers |
| `policy/policy.yaml` | Limits for every app |
| `src/` | The planner, the approval rules and the writing to the GitOps repo, in TypeScript |
| `actions/` | `plan`, `handoff` and `record` are built from `src/`. `scan`, `smoke`, `guard` and `promote` are shell |
| `.github/workflows/verify.yml` | Checks, builds, scans and smoke-tests an app. Holds no credential that can push, sign or deploy |
| `.github/workflows/release.yml` | Verifies an app, publishes and signs its image, then promotes it to dev, staging and prod |
| `.github/workflows/ci.yml` | Tests the platform, and runs `verify.yml` with the small app in `test/app` |

`cluster/setup.sh ENVIRONMENT APP...` makes a cluster admit only what the platform released and promoted to that environment. `cluster/test.sh` then tries good and bad images, and the workflow `cluster` runs both in a temporary cluster.

App repos call the workflows on the branch `stable`. Changes land on `main` first, through a pull request. `stable` accepts only commits that passed CI:

```sh
git push origin main:stable
```

The rules and environments on GitHub are managed with Terraform, in [`github-config`](https://github.com/poc-myci/github-config). [`docs/terraform-plan.md`](docs/terraform-plan.md) says what is done and what is left.

## What an app team writes

```yaml
# delivery.yaml
checks:
  - name: unit-tests
    image: node:22
    run: node --test
    timeoutMinutes: 5 # optional
smoke: { port: 8080, path: /health }
```

## Develop

```sh
npm ci
npm run check # typecheck, build and test
```

Commit `actions/*/dist` together with changes to `src/`. GitHub runs the built files, and CI fails when it is out of date.
