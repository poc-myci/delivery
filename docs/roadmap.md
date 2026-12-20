# Roadmap

What is left to build, in order. [`requirements.md`](requirements.md) says what the platform must do (R1 to R4), and the [README](../README.md) says how it works today. Finished work is in the Git history.

**The goal is one demo on a live cluster:** a bad release reaches prod, is rolled back in minutes, and is fixed with a hotfix that a second person approved. Only the hotfix is missing.

**Updated:** 20 December 2026.

| Step | Result | Meets | Needs |
| --- | --- | --- | --- |
| 1. Make changes to the platform safe | A lost laptop or a bad `stable` does little harm | - | - |
| 2. Hotfix | A fix reaches prod through staging, without the rest of `main` | R1.3 in part, R4 | - |
| 3. App settings | Replicas, resources and variables, covered by the approval | - | - |
| 4. Any branch in dev and staging | Prod still takes only `main` and `release/*` | R1.3, R1.4 | 2 |
| 5. Onboard with less hand work | A new app needs few steps by hand | - | 1 |
| 6. Infrastructure for apps | Approved Terraform modules, with outputs in the app's config | R2, R3 | 3 |

The demo needs steps 1 and 2. Decide after step 5 whether the proof of concept needs step 6, which is the largest.

## 1. Make changes to the platform safe

- [ ] Move both Terraform states to a versioned S3 bucket with locking, in the AWS account `poc-myci`. They exist only on the maintainer's machine today, and without them Terraform loses track of what it manages.
- [ ] Let only the App `poc-myci-promoter` update `main` of `gitops`. Today a person can merge a pull request there without a review or a check, and so run a command in an app's own image. Change the README of `gitops` through a short exception in Terraform.
- [ ] Put the live tests in this repo: a release, a release that fails its tests, a rollback, and a release that a hold refuses. Run them after each move of `stable`. Tests like these found two bugs in `release.yml` that CI missed.
- [ ] Run the attacks of `hostile-app` with them, and expect each to be refused.
- [ ] Add a budget alert to the AWS account, and an alert for a signature that matches no release.
- [ ] By hand: remove the trust policies of `poc-myci-promoter` and its older private keys. Releases use the key in AWS KMS, but a trust policy is still a second way to get a token.

*Done when* both plans report no changes from a fresh clone, a person cannot change `gitops`, and one command runs every live test.

## 2. Hotfix

1. Create `release/NAME` from the commit that prod runs.
2. Open a pull request to it. The same checks run.
3. The merge starts a release, which goes through dev and staging.
4. Prod waits for an approver who is not an author.
5. Merge the branch back to `main`, with a merge commit.

A hotfix goes through dev too. R4.4 allows it to skip dev, but that saves only about a minute and a half, and would need a signed exception.

- [ ] Accept `release/*` next to `main` in `guard`, in the cluster policy and in the workflow of each app. These branches are protected already. Change the clusters first, and then `stable`.
- [ ] Keep the check that a release is ahead of what runs for prod only. A release branch and `main` have to replace each other in dev and staging. A slow run must still not undo a newer one.
- [ ] Let the approver name the fix when they allow releases again after a rollback. Until that commit is in prod, refuse a release without it. Today anything can follow, including a release that still has the bad commit.
- [ ] Say clearly when `main` does not contain prod's commit, and how to merge it back. After a squash it never does, and prod then refuses every later release from `main`.
- [ ] Add a waiver for a vulnerability without a fix, with an owner, a reason and an end date. Otherwise the scan can block a hotfix for something unrelated.
- [ ] Extend `hostile-app`: a hotfix from a feature branch, and one that its author approves.
- [ ] Extend `hostile-app`: push to someone else's pull request, squash it, approve it.
- [ ] Run the demo, with `motysteb` approving in person. Then delete the token that approved for them in tests.

There is no way around staging or the second person. If either is unavailable, roll back.

*Done when* a fix reaches prod while `main` holds unreleased work, and the next ordinary release still works.

## 3. App settings

```yaml
# delivery.yaml, proposed
runtime:
  replicas: { dev: 1, prod: 3 }
  resources: { cpu: 100m, memory: 128Mi }
  env:
    all: { LOG_LEVEL: info }
    prod: { LOG_LEVEL: warn }
```

- [ ] Try first whether the cluster can compare a pod with signed settings. The image policy has an option, `includeSpec`, that shows it the pod. An environment variable such as `NODE_OPTIONS` can run code in a good image, so settings need a signature.
- [ ] Sign the settings and the `postDeploy` command with the promotion, so that the approval covers them. The cluster cannot check today that the platform wrote that command.
- [ ] Add `runtime` to the strict schema, with limits in `policy.yaml`, to the release record and to the chart. The chart goes first.
- [ ] Leave secrets out until an app needs one. Name them in `delivery.yaml`, and keep the values in a secret store.

*Done when* `sample-app` runs with a setting that differs between dev and prod, and the cluster refuses a setting that nobody signed.

## 4. Any branch in dev and staging

#12 has a first version. It is older than the release records and the rollback, so it needs rework.

- [ ] Let a person start a release from any branch, for dev or staging. A merge to `main` still starts one by itself.
- [ ] Before prod, ask GitHub whether the commit is in the ancestry of `main` or of a `release/*` branch. Refuse it otherwise, and sign the answer with the promotion.
- [ ] Let the prod cluster trust that signed answer. A cluster cannot check ancestry itself.
- [ ] Show in dev and staging which branch runs and who started it, because branches share them.
- [ ] Change `attack-wrong-start` in `hostile-app`: an unreviewed branch may now reach staging, but must be refused for prod.

This loosens two rules. Dev and staging would run code that nobody reviewed, and would no longer check who wrote it.

*Done when* an unmerged branch runs in staging and is refused for prod.

## 5. Onboard with less hand work

- [ ] Finish step 4 of [`terraform-plan.md`](terraform-plan.md): apply from GitHub Actions after an approval.
- [ ] Let each cluster read the list of apps from the registry. Today a person runs a script with the names.
- [ ] Choose how a cluster reads a new app's image: a person makes the package public, or the cluster gets a credential that can only pull.
- [ ] Make a template repo with a Dockerfile, `delivery.yaml` and a README.
- [ ] Test `release.yml` before `stable` moves, and not only after. This needs its own branch, test app and trust, which staging and prod never accept.
- [ ] Drop stale releases: when a newer run waits for the same environment, say so instead of failing after the approval.

*Done when* a new app reaches dev after one pull request in `delivery`, and the only steps by hand are the ones in the checklist.

## 6. Infrastructure for apps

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

- [ ] Use another AWS account than the one with the signing key.
- [ ] Create the modules repo, with one first module for an S3 bucket. Block changes to its version tags, because a Git tag can otherwise move.
- [ ] Check the app's files with an HCL parser before Terraform runs. Allow a list of blocks, and refuse all others. Start with `module`, `output` and `locals`. A `data` block can run a program, and `provider` would choose the credentials.
- [ ] Accept a source only under the organization's prefix with an exact version. Refuse `.tf.json` and override files, which could get around the check.
- [ ] Let the platform write the provider, the backend and the standard inputs, such as the app and the environment.
- [ ] Keep one state and one cloud role for each app and environment. Runs from other branches must not reach those of prod.
- [ ] Show the plan for prod to the approver, and apply exactly that plan. Call out every deletion.
- [ ] Apply, read the outputs, fill in the config, and only then sign the promotion and write to `gitops`.
- [ ] Refuse an output marked `sensitive`, and a config value that names an unknown output. Outputs end up in a public repo.
- [ ] Extend `hostile-app`: a `resource` block, a module from elsewhere, a branch instead of a tag, and a `data` block that runs a program.

A rollback does not undo changes to infrastructure.

*Done when* `sample-app` reads the ARN of its own bucket in dev, staging and prod, and every new attack is refused.

## Accepted for the proof of concept

- **One person controls the platform.** Pull requests to `delivery`, `clusters` and `github-config` need passing checks but no review, and `delivery` decides about every release. A real organization must require a second person.
- **The clusters run on the maintainer's machine**, with k3d.
- **Each cluster holds a private key**, of the App `poc-myci-reporter`. It can falsely report that a release works, but it cannot approve or deploy.
- **Each app has a `baseline`** in `apps.yaml`, because its old commits are not signed.

## Not now

- **Kargo:** it fits Argo CD, but the checks on authors, approvals and signatures would have to be built again around it. Look again with many regions, or with services that are released together.
- **Canary releases:** they need an ingress or a service mesh to split traffic exactly.
- A preview environment for each pull request, a portal, a command-line tool, more than one cloud, and many apps in one repo.

## Releasing these changes

Every step is a pull request per repo, and reaches apps only when `stable` moves. A person decides about moving `stable`, applying Terraform and changing a GitHub App. Widen the cluster policy before the platform uses the new path, and narrow it after the old path is gone.
