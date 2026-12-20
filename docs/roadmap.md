# Plan of action

The platform proves that an image was checked, signed and approved, and Argo CD runs it in three local clusters. This plan closes the gaps that are left, releases gradually with Argo Rollouts, and meets the [requirements](requirements.md) R1 to R4. It also adds the paths that teams need on a bad day: rollback and hotfix.

**The goal is one demo on a live cluster:** a bad release reaches prod, is rolled back in minutes, and is fixed with a hotfix that a second person approved.

**Status (19 December 2026):** steps 1 to 3 run for every app, except for what is still open below. `sample-app` has gone through dev, staging and prod, with a second person's approval. [`terraform-plan.md`](terraform-plan.md) covers the GitHub setup and continues separately.

## Order

The numbers are names, and do not change. Work goes from top to bottom.

| Step | Result | Meets | Needs | State |
| --- | --- | --- | --- | --- |
| 1. Make approval sound | Nobody can approve their own change, and somebody else can approve it | - | A second person | Live, 2 items open |
| 2. Deploy with Argo CD | A promotion starts a pod | - | - | Live |
| 3. Prove each environment | Staging needs a good dev, and prod needs a good staging | R4 | 2 | Live |
| 10. Close the gaps around a promotion | Write access to `gitops` gives little control over what runs | - | An organization setting | **Next**, partly live |
| 11. Replace the trust policies | One rule lets `release.yml` promote, for any app and branch | - | 10, a cloud account | Works. The old trust policies are still to be removed |
| 4. Open dev and staging to branches | Any branch deploys there. Prod takes only `main` and `release/*` | R1 | 3, 11 | In review, `delivery` #12 |
| 12. Release with Argo Rollouts | Tests pass before users reach a new version | R4 | 10 | In review |
| 7. Roll back | One request, without write access to `gitops` | R4.5 | 12 | Works in prod. The check in `gitops` is left |
| 8. Hotfix | A fix reaches prod through staging, without the rest of `main` | R4.4 | 1, 3, 4 | Not started |
| 5. Run a useful app | Config and resources, covered by the approval | - | 2 | Partly built |
| 6. Provision infrastructure | Approved Terraform modules, with outputs in the app's config | R2, R3 | 5, a cloud account | Not started |
| 9. Onboard without hand work | One pull request adds an app | - | 11, Terraform step 4 | Not started |

Step 10 needs no decision about the cloud, so it can start now. Step 12 can run at the same time as step 11. The demo needs every step down to step 8.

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

Each environment keeps its own cluster, because [`policy.yaml`](https://github.com/poc-myci/clusters/blob/main/policy.yaml) admits images for one environment. Each cluster runs its own Argo CD, which pulls from `gitops`. No cluster credential leaves the cluster, and GitHub needs no way in.

- [x] Add `up.sh ENVIRONMENT`, now in `clusters`: create a k3d cluster with a name of its own, run `setup.sh`, then install Argo CD at a pinned version.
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
- [x] Write a Service and a readiness probe from the port and path of `smoke`.
- [x] Keep one file per app, so that a promotion stays one commit. It is a small [release record](split-clusters.md), and a chart in `clusters` makes the Kubernetes objects.
- [ ] Sign a hash of the settings and of the `postDeploy` command with the promotion, so that the approval covers them. Find a way for the cluster to check it: Argo CD cannot, and an environment variable such as `NODE_OPTIONS` can run code in a good image.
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

The first idea was an issue form in `gitops`. A workflow there cannot write to its protected branch without a new trust policy, made by hand. `release.yml` has that trust in each app's repo already, so the approver starts the app's workflow `delivery` by hand instead.

- [x] Let an approver choose the environment and, if they want, the earlier release. Read the choice from GitHub's own event, so that the app's workflow cannot change it. Nobody needs write access to `gitops`.
- [x] Accept only a release of that app with a signed success in that environment. It does not go through staging again.
- [x] Hold the environment after a rollback. Otherwise the next merge would bring the bad commit back. An approver allows releases again when the fix is ready.
- [ ] Require a check in `gitops` pull requests: a record must equal one that the platform wrote before. Nobody needs such a pull request for a rollback any more.
- [x] Work with the rollback of step 12: Rollouts goes back by itself when a new version fails its tests. This step covers a version that users already reach.
- [x] Retry a write to `gitops` after a conflict. Two apps that promote at the same moment can collide.
- [x] Try it in prod with `sample-app`: users were back on the old release after 53 seconds. The next release was refused until an approver allowed it.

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
- [ ] Make a template repo with a Dockerfile, `delivery.yaml` and a README.
- [ ] Test `release.yml` before `stable` moves. Today CI runs only `verify.yml`. The test needs its own branch, test app and trust, which staging and prod never accept.

*Done when* a new app reaches dev after one pull request in `delivery`, with no step on anyone's machine.

## 10. Close the gaps around a promotion

A review of the [trust design](cross-repo-trust.md) found two gaps. A test against the prod cluster confirmed the first.

- [x] Disable repo-level runners in the organization's settings. An administrator of an app repo could otherwise register a machine that may get a job of `release.yml`, and sign as the platform. A person does this by hand.
- [x] Refuse commands in lifecycle hooks and probes. The policy refused `command`, but these run one too.
- [x] Refuse mounted secrets and other volumes, the token of a service account, and a change of the user, until an app needs one.
- [x] Allow only the environment variables that the platform writes, until step 5 signs the settings.
- [x] Add each of these to `test.sh`, next to the cases that must still work.
- [x] Refuse images that run as root. The platform writes `runAsNonRoot`, which needs a numeric user in each image, and the cluster requires it.

One way to run a command stays open until step 5. The tests after a deploy are a command from `gitops`, and the cluster cannot check that the platform wrote it. So write access to `gitops` is enough to run a command in an app's own image, for at most 30 minutes, without a secret or a token.

*Done when* the cluster refuses each case, and `sample-app` still deploys and passes its tests.

## 11. Replace the trust policies

GitHub's trust policies for an App name one repo and one branch each, and an App can have only 10. [`cross-repo-trust.md`](cross-repo-trust.md) compares the alternatives. The choice is a cloud role that trusts `release.yml@stable` in any repo of the organization, and may only sign with the App's key in a key store (KMS).

- [x] Choose the cloud, the account and the region: AWS, an account of its own, `eu-west-2`.
- [x] Write the role and the key in Terraform, in `aws/` of `github-config`. Keep them apart from the GitHub setup, so that one plan cannot change both.
- [x] Prove the trust: `release.yml@stable` gets the role, and a job of `hostile-app` does not (`attack-signing-key`).
- [x] Show that another branch of `release.yml` is refused too.
- [x] Create a new private key for the App, import it, and delete the local copy.
- [x] Let `promote` get its token through the key store, and revoke the token when the job ends.
- [x] Finish the first release of `second-app`. Its trust policy works.
- [x] Release every app this way.
- [ ] By hand: remove the trust policies of `poc-myci-promoter`. Nothing uses them any more.

*Done when* an app that nobody set up in the App or the cloud can promote, and each wrong caller is refused.

## 12. Release with Argo Rollouts

Today the tests of step 3 run after users already reach the new version. Rollouts can start the new version next to the old one, test it, and only then switch. Start with blue-green. A canary needs an ingress or a service mesh to split traffic exactly, so it waits.

- [x] Install Argo Rollouts at a pinned version, for local clusters and in the `cluster` workflow.
- [x] Write a `Rollout` instead of a `Deployment`, with a second Service for the new version. Allow the new kinds in each `AppProject`.
- [x] Check that the image policy still covers every pod that a `Rollout` starts.
- [x] Run `postDeploy` as an analysis before the switch. Only the platform may define an analysis, because it can start jobs. Rollouts does not test the first version of an app, so that one keeps its `PostSync` job.
- [x] Report the result when the rollout has finished, and not when Argo CD has applied it. `prove` depends on this.
- [x] Set up each local cluster again, then move `stable`.
- [x] Release each app again. `hostile-app` stops before prod, because the admission tests need an image that prod refuses.
- [x] After a failure, put the last good release back in `gitops`. Rollouts keeps the old version running, but Git would still name the new one.

*Done when* a release that fails its tests never reaches users, `gitops` names the version that runs, and the next environment refuses the failed release.

## Not now

Kargo for promotion: it fits Argo CD, but the checks on authors, approvals and signatures would have to be built again around it. Look again with many regions, or with services that are released together. Flux, because the organization leans towards Argo CD.

A preview environment for each pull request, since branches can use dev. A portal, more than one cloud, canary releases with exact traffic shares, and many apps in one repo. A command-line tool waits until the demo shows which commands people miss.

## Decisions to make

| Decision | Suggestion | Blocks |
| --- | --- | --- |
| Where the clusters run | k3d on the maintainer's machine: k3s in Docker, since k3s itself allows one cluster per machine. Move when others need to see it | 2 |
| Who may roll back | Any approver of the app, alone. It only returns to an approved release | 7 |
| What marks a hotfix | An approver of the app asks for it, on a `release/*` branch | 8 |
| Which cloud account | An account of its own, with a spending alert. Use the cloud where the apps' infrastructure will live. Without a preference, Google Cloud, because it can also refuse a job on a self-hosted runner | 11, 6 |

## Releasing these changes

Every step is a pull request per repo, and reaches apps only when `stable` moves. Moving `stable`, applying Terraform, and changing a GitHub App or its trust policies stay decisions for a person. Widen the cluster policy before the platform uses the new path, and narrow it after the old path is gone.
