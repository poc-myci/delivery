# Plan of action

The platform proves that an image was checked, signed and approved. It does not yet run one. This plan closes the gaps in approval, deploys with Argo CD, and meets the [requirements](requirements.md) R1 to R4. It also adds the paths that teams need on a bad day: rollback and hotfix.

**The goal is one demo on a live cluster:** a bad release reaches prod, is rolled back in minutes, and is fixed with a hotfix that a second person approved.

**Status (19 December 2026):** steps 1 to 3 are done and run for every app, except for what is still open below. Of step 4, staging has no approver and release branches are protected. [`terraform-plan.md`](terraform-plan.md) covers the GitHub setup and continues separately.

## Order

| Step | Result | Meets | Needs |
| --- | --- | --- | --- |
| 1. Make approval sound | Nobody can approve their own change, and somebody else can approve it | - | A second person |
| 2. Deploy with Argo CD | A promotion starts a pod | - | - |
| 3. Prove each environment | Staging needs a good dev, and prod needs a good staging | R4 | 2 |
| 4. Open dev and staging to branches | Any branch deploys there. Prod takes only `main` and `release/*` | R1 | 3 |
| 5. Run a useful app | Config, resources, probes and a Service | - | 2 |
| 6. Provision infrastructure | Approved Terraform modules, with outputs in the app's config | R2, R3 | 5, a cloud account |
| 7. Roll back | One request, without write access to `gitops` | - | 2 |
| 8. Hotfix | A fix reaches prod through staging, without the rest of `main` | R4.4 | 1, 3, 4 |
| 9. Onboard without hand work | One pull request adds an app | - | Terraform step 4 |

Steps 1 and 2 can run at the same time. The demo needs steps 1, 2, 3, 4, 7 and 8.

## 1. Make approval sound

A squash merge keeps one author, and Git lets a commit claim any email address. So a promotion reads the commits that were pushed to each pull request, and accepts only signed ones.

- [x] Read the commits of each merged pull request, and count their authors and committers. Refuse when GitHub does not return all of them.
- [x] Refuse a commit whose signature GitHub has not verified.
- [x] Check for authors without an account on pull requests in `verify.yml`, so that a bad identity shows up before the merge.
- [ ] Add the attack to `hostile-app`: push to someone else's pull request, squash it, approve it.
- [ ] Drop stale releases: when a newer run waits for the same environment, say so instead of failing after the approval.
- [x] Correct the status of `second-app` in `terraform-plan.md`. Its release stopped because commit `4ffd436` has an author without a GitHub account, before the trust policy was needed.

The old commits of each app are not signed, so each has a `baseline` in `apps.yaml`.

*Done when* the new attack is refused, and a change written by one person reaches prod after another approves it.

## 2. Deploy with Argo CD

Each environment keeps its own cluster, because `cluster/policy.yaml` admits images for one environment. Each cluster runs its own Argo CD, which pulls from `gitops`. No cluster credential leaves the cluster, and GitHub needs no way in.

- [x] Add `cluster/up.sh ENVIRONMENT`: create a k3d cluster with a name of its own, run `setup.sh`, then install Argo CD at a pinned version.
- [x] Add one Application for each app, which reads only that app's file. Turn on automatic sync, self-heal and pruning.
- [x] Add one `AppProject` for each app. It allows only its own namespace and the kinds that the platform writes.
- [x] Let `setup.sh` keep making the namespaces. Their labels switch on the image policy, so Argo CD must not own them.
- [x] Refuse `command` and `args` in the cluster policy. The signature covers the image, so an edit in `gitops` could otherwise run something else with a good image. Step 3 needs one exception, for the test job that the platform writes.
- [x] Extend the `cluster` workflow: install Argo CD, sync `sample-app`, and wait until it is healthy. Run it on a schedule as well.
- [x] Watch a merge in `sample-app` reach the pod in dev.

*Done when* a merge in `sample-app` changes the running pod in dev with no further action, and an unsigned image written to a test copy of `gitops` is refused.

## 3. Prove each environment

```yaml
# delivery.yaml, proposed
postDeploy:
  run: node smoke/orders.js
  timeoutMinutes: 5
```

- [x] Add the optional `postDeploy` to the schema. Run it in the cluster as an Argo CD `PostSync` job, from the app's own image. GitHub cannot reach a private cluster, and the namespace admits no other image.
- [x] Create a GitHub App, `poc-myci-reporter`, that can only write commit statuses in `gitops`. Argo CD Notifications uses it to report success or failure, after the app is healthy and the tests have passed.
- [x] Report the result of the sync, and not the health. Argo CD calls an app healthy even when its tests failed.
- [x] Before staging, require a success from dev. Before prod, require one from staging. It must be for the same digest and come from that App.
- [x] Sign the success and attach it to the image, so that a later promotion or rollback can prove it.
- [x] Tie the result to the promotion and not to what runs now, because another branch may have replaced it since. Argo CD may also report a later commit of `gitops`, so compare the app's file.
- [x] Wait for staging's result before asking for prod's approval, so that nobody approves something that failed.

This puts one private key in each cluster, the first stored key of the platform. It cannot approve or deploy. A stolen key could falsely report success, so it weakens R4 but not the approval.

*Done when* an app that crashes or fails its tests in dev cannot reach staging, and the same holds from staging to prod.

## 4. Open dev and staging to branches

Today `guard`, the cluster policy and the promoter's trust policy accept only `main`. The check for "ahead" also refuses a branch that has diverged from what runs.

- [ ] Let a person start a release from any branch, for dev or staging. A merge to `main` still starts one by itself.
- [x] Remove the approver from staging: in `release.yml`, in the approval check and in the Terraform environments.
- [ ] Before prod, ask GitHub whether the commit is in the ancestry of `main` or of a `release/*` branch. Refuse it otherwise, and sign the answer with the promotion.
- [ ] Let the prod cluster trust that signed answer. A cluster cannot check ancestry itself.
- [ ] Keep the check for "ahead" for prod only, so that branches can replace each other in dev and staging.
- [x] Protect `release/*` like `main`, in every repo that Terraform manages: the apps and the platform's own.
- [ ] Show in dev and staging which branch runs and who started it, because branches share them.
- [ ] Change `attack-wrong-start` in `hostile-app`: an unreviewed branch may now reach staging, but must be refused for prod.

A squash merge makes a new commit. The branch's own commit is then not in the ancestry of `main`, so the result of the merge has to pass dev and staging again.

*Done when* an unmerged branch runs in staging and is refused for prod, and a commit on `release/*` is accepted.

## 5. Run a useful app

```yaml
# delivery.yaml, proposed
runtime:
  replicas: { dev: 1, prod: 3 }
  resources: { cpu: 100m, memory: 128Mi }
  env:
    all: { LOG_LEVEL: info }
    prod: { LOG_LEVEL: warn }
```

- [ ] Add `runtime` to the strict schema, with limits in `policy.yaml`.
- [ ] Write a Service and probes from the port and path of `smoke`.
- [ ] Keep one file per app, with several YAML documents, so that a promotion stays one commit. `currentCommit` and `cluster/test.sh` must learn to read it.
- [ ] Sign a hash of the settings with the promotion, so that the approval covers them.
- [ ] Leave secrets out until an app needs one. They never come from Terraform outputs. Name them in `delivery.yaml`, and keep the values in a secret store.

*Done when* `sample-app` answers through its Service with a setting that differs between dev and prod.

## 6. Provision infrastructure

```hcl
# infra/main.tf in the app repo
module "uploads" {
  source = "git::https://github.com/poc-myci/terraform-modules.git//s3-bucket?ref=v1.2.3"
}
output "bucket_arn" { value = module.uploads.arn }
```

```yaml
# delivery.yaml, proposed
runtime:
  env:
    all: { UPLOADS_BUCKET_ARN: "${terraform.bucket_arn}" }
```

- [ ] Create the modules repo, with one first module for an S3 bucket. Block changes to its version tags, because a Git tag can otherwise move.
- [ ] Check the app's files with an HCL parser before Terraform runs. Allow a list of blocks, and refuse all others. Start with `module`, `output` and `locals`. A `data` block can run a program, and `provider` would choose the credentials.
- [ ] Accept a source only under the organization's prefix with an exact version. Refuse `.tf.json` and override files, which could get around the check.
- [ ] Let the platform write the provider, the backend and the standard inputs, such as the app and the environment.
- [ ] Keep one state and one cloud role for each app and environment. GitHub gets the role through OIDC, so there is no stored key.
- [ ] Plan on pull requests. Show the plan for prod to the approver, and apply exactly that plan. Call out every deletion.
- [ ] Apply, read the outputs, fill in the config, and only then sign the promotion and write to `gitops`.
- [ ] Refuse an output marked `sensitive`, and a config value that names an unknown output. Outputs end up in a public repo.
- [ ] Extend `hostile-app`: a `resource` block, a module from elsewhere, a branch instead of a tag, and a `data` block that runs a program.

Any branch can deploy to dev and staging, so any branch can also change the infrastructure there. Prod must use a role and state that those runs cannot reach.

*Done when* `sample-app` reads the ARN of its own bucket in dev, staging and prod, and every new attack is refused.

## 7. Roll back

An image that was promoted once still has its signed promotion, so the cluster admits it again without a new build. A rollback does not undo Terraform changes.

- [ ] Add an issue form in `gitops`: app, environment, and which earlier release. A workflow checks that the person is one of the app's approvers, then writes the old manifest. Nobody needs write access to `gitops`.
- [ ] Treat the text of the issue as data. Accept only a release of that app with a signed success in staging or prod. It does not go through staging again.
- [ ] Hold the environment after a rollback. Today the next merge would bring the bad commit back. An approver lifts the hold with the release that has the fix.
- [ ] Require a check in `gitops` pull requests: a manifest must equal one that the platform wrote before.
- [ ] Retry a write to `gitops` after a conflict. Two apps that promote at the same moment can collide.

*Done when* a rollback of prod takes less than five minutes from the request to a healthy pod, and the next merge does not undo it.

## 8. Hotfix

1. Create `release/NAME` from the commit that prod runs.
2. Open a pull request to it. The same checks run.
3. After the merge, ask for a hotfix. The run skips dev and goes to staging.
4. Once staging is healthy and its tests pass, prod waits for an approver who is not an author.
5. Merge the branch back to `main`.

- [ ] Allow skipping dev only for a commit on `release/*` that starts at prod's commit. Sign the skip and who asked for it with the promotion.
- [ ] Open the pull request back to `main` automatically. It must be a merge commit: after a squash, `main` does not contain prod's commit, and every later release to prod is refused.
- [ ] Add a waiver for a vulnerability without a fix, with an owner, a reason and an end date. Otherwise the scan can block a hotfix for something unrelated.
- [ ] Extend `hostile-app`: a hotfix that skips staging, one from a feature branch, and one that its author approves.

There is no way around staging or the second person. If either is unavailable, roll back.

*Done when* a fix reaches prod through staging while `main` holds unreleased work, and the next ordinary release still works.

## 9. Onboard without hand work

- [ ] Finish step 4 of [`terraform-plan.md`](terraform-plan.md): remote state, and apply from GitHub Actions after an approval.
- [ ] Replace the trust policy per app, because an App can have only 10. First try a workflow in `gitops` that reads signed promotions and writes them itself. It needs one trust policy for all apps, but reacts more slowly.
- [ ] Make a template repo with a Dockerfile, `delivery.yaml` and a README.
- [ ] Test `release.yml` before `stable` moves. Today CI runs only `verify.yml`. The test needs its own branch, test app and trust, which staging and prod never accept.

*Done when* a new app reaches dev after one pull request in `delivery`, with no step on anyone's machine.

## Not now

A preview environment for each pull request, since branches can use dev. A portal, more than one cloud, canary releases of apps, and many apps in one repo. A command-line tool waits until the demo shows which commands people miss.

## Decisions to make

| Decision | Suggestion | Blocks |
| --- | --- | --- |
| Where the clusters run | k3d on the maintainer's machine: k3s in Docker, since k3s itself allows one cluster per machine. Move when others need to see it | 2 |
| Who may roll back | Any approver of the app, alone. It only returns to an approved release | 7 |
| What marks a hotfix | An approver of the app asks for it, on a `release/*` branch | 8 |
| Which cloud account | An AWS account of its own, with a spending alert | 6 |

## Releasing these changes

Every step is a pull request per repo, and reaches apps only when `stable` moves. Moving `stable`, applying Terraform, and changing a GitHub App or its trust policies stay decisions for a person. Widen the cluster policy before the platform uses the new path, and narrow it after the old path is gone.
