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
| `actions/` | `plan`, `authorship`, `handoff`, `record`, `outcome` and `origin` are built from `src/`. `scan`, `smoke`, `guard`, `promote` and `prove` are shell |
| `.github/workflows/verify.yml` | Checks, builds, scans and smoke-tests an app. Holds no credential that can push, sign or deploy |
| `.github/workflows/release.yml` | Verifies an app, publishes and signs its image, then promotes it to dev, staging and prod. Each opens only when the image works in the one before |
| `.github/workflows/ci.yml` | Tests the platform, and runs `verify.yml` with the small app in `test/app` |

`cluster/setup.sh ENVIRONMENT APP...` makes a cluster admit only what the platform released and promoted to that environment. It also refuses settings that would change what a good image does, such as a command, an environment variable or a volume. `cluster/argocd.sh` then installs Argo CD, which runs what `gitops` says, and Argo Rollouts, which lets users reach a new version only after its tests. `cluster/test.sh` tries good and bad images and settings in a prod cluster. The workflow `cluster` runs all three in a temporary cluster.

## Run an environment on your machine

You need Docker, [k3d](https://k3d.io), kubectl and Helm. Each environment gets a cluster and a kubeconfig of its own, so your other clusters stay as they are.

```sh
export REPORTER_KEY=~/reporter.pem # the private key of the GitHub App poc-myci-reporter
cluster/up.sh dev sample-app hostile-app second-app # safe to repeat
export KUBECONFIG=~/.local/state/poc-myci/dev.kubeconfig
kubectl get applications -n argocd
kubectl port-forward -n sample-app-dev service/sample-app 8080
cluster/down.sh dev # deletes the cluster and its data
```

Argo CD looks for changes in `gitops` about every 30 seconds. It reports each result as a commit status there, and a release waits for that. So the cluster of an environment has to run while an app is released to it.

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

## Release a branch

A merge to `main` is released by itself. Any other branch can go to dev and staging, without a pull request or an approver:

```sh
gh workflow run delivery --ref my-branch -f until=dev # or staging
```

Branches share dev and staging, so the last one wins. The annotations of the Deployment, and the commit in `gitops`, say which branch runs and who started it. Prod accepts only a commit that is in `main` or in a branch that begins with `release/`.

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
