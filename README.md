# delivery

A proof of concept for a governed delivery platform on GitHub Actions. App teams describe their app in one file, `delivery.yaml`. This repo owns everything else: how apps are checked, built, scanned, signed, approved and promoted.

## Repos

| Repo | Purpose |
| --- | --- |
| `delivery` | The platform: app registry, policy, planner, actions and workflows |
| [`clusters`](https://github.com/poc-myci/clusters) | What a cluster admits, and how it runs apps. It checks the signatures that this repo makes |
| [`gitops`](https://github.com/poc-myci/gitops) | Which release runs in each environment, as small records. The chart in `clusters` turns them into Kubernetes objects |
| [`github-config`](https://github.com/poc-myci/github-config) | The rules, environments and platform repos on GitHub, in Terraform |
| [`sample-app`](https://github.com/poc-myci/sample-app) | An ordinary app |
| [`hostile-app`](https://github.com/poc-myci/hostile-app) | An app that tries to get around the platform. Every attempt should fail |

## Layout

| Path | Contents |
| --- | --- |
| `apps/apps.yaml` | Which apps exist, with their repo, image, environments and approvers |
| `policy/policy.yaml` | Limits for every app |
| `src/` | The planner, the approval rules and the writing to the GitOps repo, in TypeScript |
| `actions/` | `plan`, `authorship`, `handoff`, `record`, `outcome`, `restore` and `rollback` are built from `src/`. `scan`, `smoke`, `guard`, `gitops-token`, `promote` and `prove` are shell |
| `.github/workflows/verify.yml` | Checks, builds, scans and smoke-tests an app. Holds no credential that can push, sign or deploy |
| `.github/workflows/release.yml` | Verifies an app, publishes and signs its image, then promotes it to dev, staging and prod. Each opens only when the image works in the one before. After a failure, it puts the last good release back in `gitops` |
| `.github/workflows/ci.yml` | Tests the platform, and runs `verify.yml` with the small app in `test/app` |

What a cluster admits, and how to run an environment on your machine, is in [`clusters`](https://github.com/poc-myci/clusters). The cluster of an environment has to run while an app is released to it, because a release waits for its report.

## Release the platform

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
postDeploy: # optional. Runs in the cluster from the app's own image, before users reach a new version
  run: node smoke/orders.js # APP_URL is the address of the new version. The image needs sh and timeout
  timeoutMinutes: 5 # optional
```

## Roll back

When users already have a bad version, an approver of the app puts an earlier one back. In the app's repo, open Actions, then `delivery`, then "Run workflow". Or:

```sh
gh workflow run delivery.yml -R poc-myci/sample-app -f action="roll back" -f environment=prod # add -f commit=... for a certain release
```

- Without a commit, it goes to the last release that worked. The release must have a signed success in that environment. Nothing is built, and no second approval is needed.
- The environment then takes no new releases, because the next merge would bring the bad change back. Once the fix is ready, an approver runs the workflow with `allow releases again`.
- GitHub shows the button only to people who can write to the app's repo. So an approver needs that too.

A version that fails its tests never reaches users, and needs no rollback.

## Add an app

1. The app team creates a public repo with its code, a `Dockerfile` and a `delivery.yaml`, and without workflow files. The `Dockerfile` ends with a user that is a number and not root, such as `USER 1000`.
2. Add the app to `apps/apps.yaml` in a pull request. After merging, wait for CI on `main` and move `stable`.
3. By hand: add a trust policy for the repo to the GitHub App `poc-myci-promoter`, as [the checklist](docs/terraform-plan.md#by-hand) describes.
4. Plan and apply [`github-config`](https://github.com/poc-myci/github-config). It creates the environments, the workflow files and then the branch rule. The workflow file starts the first release.
5. By hand: make the app's package public after that release, so that the cluster can read it. This cannot be undone.

## Develop

```sh
npm ci
npm run check # typecheck, build and test
```

Commit `actions/*/dist` together with changes to `src/`. GitHub runs the built files, and CI fails when it is out of date.
