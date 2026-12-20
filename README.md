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
| `policy/` | Limits for every app, and the versions of Terraform's providers |
| `src/` | The planner, the approval rules and the writing to the GitOps repo, in TypeScript |
| `actions/` | `plan`, `authorship`, `handoff`, `record`, `outcome`, `restore`, `rollback`, `hold` and `infra` are built from `src/`. `scan`, `smoke`, `guard`, `gitops-token`, `promote` and `prove` are shell |
| `live/` | Tests of the whole platform, with the real repos and clusters |
| `.github/workflows/verify.yml` | Checks, builds, scans and smoke-tests an app. Holds no credential that can push, sign or deploy |
| `.github/workflows/release.yml` | Verifies an app, publishes and signs its image, then promotes it to dev, staging and prod. Each opens only when the image works in the one before. After a failure, it puts the last good release back in `gitops` |
| `.github/workflows/ci.yml` | Tests the platform, and runs `verify.yml` with the small app in `test/app` |

What a cluster admits, and how to run an environment on your machine, is in [`clusters`](https://github.com/poc-myci/clusters). The cluster of an environment has to run while an app is released to it, because a release waits for its report.

## Release the platform

App repos call the workflows on the branch `stable`. Changes land on `main` first, through a pull request. `stable` accepts only commits that passed CI:

```sh
git push origin main:stable
```

Then [test it live](#test-it-live).

The rules and environments on GitHub are managed with Terraform, in [`github-config`](https://github.com/poc-myci/github-config). [`docs/terraform-plan.md`](docs/terraform-plan.md) says what is done and what is left.

### Test it live

```sh
live/run.sh
```

It takes about an hour and a half. It uses the real repos and the local clusters of all three environments, which have to run:

- **`live/releases.sh`** releases `sample-app`, sends a release that fails only for users and one that fails its tests, rolls prod back, and checks that the hold stops the next release until an approver names the fix.
- **`live/hotfix.sh`** takes a hotfix to prod while `main` holds other work, and merges it back.
- **`live/branches.sh`** releases a branch that nobody merged to staging, and expects prod to refuse it.
- **`live/stale.sh`** lets two releases wait for prod, and expects GitHub to cancel the older one.
- **`live/callers.sh`** checks that `second-app` reaches `sample-app`, and that `hostile-app` does not, in any of three ways.
- **`live/attacks.sh`** starts every attack of `hostile-app`, and expects each to be refused.

Prod waits for an approver several times. Set `APPROVER_TOKEN_FILE` to the file with a token of that person to do this without them.

They merge pull requests in both apps, so it needs clones of them next to this one, set up to sign commits. CI cannot run them, because they need a person's rights and a cluster per environment.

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
access: # optional. Without it, nobody reaches the app but its own tests
  public: true # users reach it, at https://APP.ENVIRONMENT.localhost
  callers: [second-app] # other apps that may call it, by their names in apps/apps.yaml
runtime: # optional
  replicas: { prod: 3 } # 1 in an environment without a number
  resources: { cpu: 100m, memory: 128Mi }
  env: # an environment's own values come on top of those for all
    all: { LOG_LEVEL: info }
    prod: { LOG_LEVEL: warn }
```

Everything here is public, so `env` must hold no secrets. The limits are in `policy/policy.yaml`. The smoke test gets the variables for all environments, and the tests after a deploy get only `APP_URL`.

The platform signs the settings with each promotion, so the approval for prod covers them. The cluster refuses a pod with other variables, or tests with another command.

The same holds for `access`. It counts in every environment, and an app only reaches others in its own environment, at `http://APP.APP-ENVIRONMENT:PORT`.

A new version gets a part of the traffic first, after its tests: 25% and 50% for half a minute each in dev and staging, 10% and 50% for four minutes each in prod. When more than 5% of its answers are errors (5xx), all traffic goes back to the old version and the release fails. With no traffic at all, it passes. A rollback skips this.

While a release waits for an approver of prod, a newer one of the same branch can arrive there. It contains the older one, so GitHub cancels the older one.

## Infrastructure for an app

An app can ask for infrastructure in AWS, with Terraform in the folder `infra/`:

```hcl
# infra/main.tf
module "uploads" {
  source   = "git::https://github.com/poc-myci/terraform-modules.git//s3-bucket?ref=v1.0.0"
  platform = var.platform # filled in by the platform
  name     = "uploads"
}

output "bucket_arn" { value = module.uploads.arn }
```

The app gets the outputs through its variables:

```yaml
# delivery.yaml
runtime:
  env:
    all: { UPLOADS_BUCKET_ARN: "${terraform.bucket_arn}" }
```

- Only `module`, `output` and `locals` are allowed, and only modules from [`terraform-modules`](https://github.com/poc-myci/terraform-modules) at an exact version. An expression can name a module's output, a local or `var.platform`, and cannot call a function. A pull request is told at once when it breaks a rule.
- Each environment has a state and a role in AWS of its own. The role reaches only the buckets of this app in this environment. Runs from other branches cannot get the role for prod.
- A release changes the infrastructure of an environment just before the app goes there. For prod, the page of the run shows the approver the plan first, with everything that it deletes at the top. After the approval, exactly that plan is applied.
- Outputs are public, so they cannot be secret. The filled-in variables are signed with the promotion.
- A rollback puts the app back, and not its infrastructure.

The platform team switches this on with `infrastructure: true` in `apps/apps.yaml`, and applies `aws/` in `github-config`.

## Release a branch

A merge to `main` is released by itself. To try any other branch, open Actions, then `delivery`, then "Run workflow", and choose the branch. Or:

```sh
gh workflow run delivery.yml -R poc-myci/sample-app --ref my-branch -f action="release this branch" -f environment=staging # or dev
```

- It needs no pull request and no approver. It goes through dev first, also on its way to staging.
- Branches share dev and staging, so the last one wins. The next merge to `main` replaces it. The record in [`gitops`](https://github.com/poc-myci/gitops) says which branch runs and who started it.
- It never gets to prod. Prod takes only what was pushed to `main` or to a `release/` branch, and both take changes only through pull requests. The prod cluster checks this itself, with what GitHub signed about the run.

## Roll back

When users already have a bad version, an approver of the app puts an earlier one back. In the app's repo, open Actions, then `delivery`, then "Run workflow". Or:

```sh
gh workflow run delivery.yml -R poc-myci/sample-app -f action="roll back" -f environment=prod # add -f commit=... for a certain release
```

- Without a commit, it goes to the last release that worked. The release must have a signed success in that environment. Nothing is built, and no second approval is needed.
- The environment then takes no new releases, because the next merge would bring the bad change back. Once the fix is ready, an approver runs the workflow with `allow releases again` and the commit of the fix, and then runs the failed jobs of the release again. Only releases that have that commit get in.
- GitHub shows the button only to people who can write to the app's repo. So an approver needs that too.

A version that fails its tests never reaches users, and needs no rollback.

## Hotfix

To fix prod without releasing the rest of `main`:

1. Create the branch `release/NAME` from the commit that prod runs. `releases/prod/APP.yaml` in [`gitops`](https://github.com/poc-myci/gitops) has it. A new branch releases nothing yet.
2. Merge the fix into it through a pull request. This starts a release, which goes through dev and staging, and replaces what `main` had there.
3. Prod waits for an approver who did not write the fix. After a rollback, an approver also has to name the fix: see above.
4. Merge the branch back into `main`, with a merge commit. Until then, prod refuses every release from `main`, because it would undo the fix. After a squash, GitHub cannot tell that `main` has it.

There is no way around staging or the second person. If either is not available, roll back.

A critical vulnerability without a fix can block a hotfix that has nothing to do with it. The platform team can then add a waiver to the app in `apps/apps.yaml`, with an owner, a reason and an end date.

## Who wrote a change

Nobody can approve a change of their own for prod. So the platform has to know every person who wrote a part of it, and refuses a change when it cannot:

- Every commit needs a signature that GitHub can verify, and an author with a GitHub account. This includes the commits of a pull request that was squashed.
- A commit by a bot is refused, because somebody told the bot what to write. Dependabot may commit to the pull requests that it opened itself.
- Whoever presses the merge button wrote nothing. The platform makes each merge again and compares the files. If they differ, for example because somebody solved a conflict on GitHub's website, that person counts as an author.

A pull request is told about the first two at once, in its check `verify`.

## Add an app

1. The app team creates a public repo from the template [`app-template`](https://github.com/poc-myci/app-template), which has a small app, a `Dockerfile` and a `delivery.yaml`. It has no workflow files, because the platform adds them. The `Dockerfile` ends with a user that is a number and not root, such as `USER 1000`.
2. Add the app to `apps/apps.yaml` in a pull request. After merging, wait for CI on `main` and move `stable`.
3. Plan and apply [`github-config`](https://github.com/poc-myci/github-config). It creates the environments, the workflow files and then the branch rule. The workflow file starts the first release. For an app with `infrastructure: true`, apply `aws/` there before that.
4. Check that the app's package is public after that release, so that the cluster can read it. The package of `hello-app` was. If it is private, make it public by hand. This cannot be undone.

The clusters read the list of apps from `stable`, and make room for a new app by themselves.

## Develop

```sh
npm ci
npm run check # typecheck, build and test
```

Commit `actions/*/dist` together with changes to `src/`. GitHub runs the built files, and CI fails when it is out of date.
