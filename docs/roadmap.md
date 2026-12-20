# Roadmap

What is left to build, in order. [`requirements.md`](requirements.md) says what the platform must do (R1 to R4), and the [README](../README.md) says how it works today. Finished work is in the Git history.

**The goal is one demo on a live cluster:** a bad release reaches prod, is rolled back in minutes, and is fixed with a hotfix that a second person approved. The platform can do all of it. The demo itself is still to be held.

**Updated:** 20 December 2026.

| Step | Result | Meets | Needs |
| --- | --- | --- | --- |
| 1. Make changes to the platform safe | Done, except for steps by hand | - | - |
| 2. Hotfix | Built. A check of authors, the live test and the demo are left | R1.3 in part, R4 | - |
| 3. Harden the platform | Less harm from a bad `stable`, a bad app or a leaked key | - | - |
| 4. App settings | Replicas, resources and variables, covered by the approval | - | 3 |
| 5. Any branch in dev and staging | Prod still takes only `main` and `release/*` | R1.3, R1.4 | 3 |
| 6. Onboard with less hand work | A new app needs few steps by hand | - | 3 |
| 7. Infrastructure for apps | Approved Terraform modules, with outputs in the app's config | R2, R3 | 4 |

Step 3 comes from a review of the threats to the platform, on 20 December 2026. Decide after step 6 whether the proof of concept needs step 7, which is the largest.

## 1. Make changes to the platform safe

Done, except for these steps by hand:

- [ ] Remove the trust policies of `poc-myci-promoter` and its older private keys. Releases use the key in AWS KMS, but a trust policy is still a second way to get a token.
- [ ] Subscribe to the alerts. The README of [`github-config`](https://github.com/poc-myci/github-config) has the command.
- [ ] In the settings of the organization: require two-factor sign-in, let only owners create repos, and turn on secret scanning with push protection.

## 2. Hotfix

Built, and live since `stable` moved to `09f47f7`. The [README](../README.md#hotfix) says how to make one.

- [ ] Pass `live/run.sh`, which now takes a hotfix to prod while `main` holds other work.
- [ ] Before the demo: make the check of who wrote a change stricter for commits by bots and for merges that change files. The demo claims that a second person approved, so this check has to be sound. Try both cases live.
- [ ] Run the demo, with `motysteb` approving in person. Then delete the token that approved for them in tests.
- [ ] In the demo, let `motysteb` push to a pull request of somebody else, squash it and approve it. The release must be refused. Unit tests cover this, but it needs two people to try for real.

A hotfix goes through dev too. R4.4 allows it to skip dev, but that saves only about a minute and a half, and would need a signed exception.

## 3. Harden the platform

- [ ] Let `stable` take only commits that are in `main`. Say so when it moves.
- [ ] Compare the digest of the image between the build and the scan, and not only after the scan.
- [ ] Block deletion and force pushes in `gitops` for everyone, the App included. It only ever adds commits.
- [ ] Isolate apps in the cluster: no traffic between their namespaces, quotas, and a seccomp profile.
- [ ] Use one reporter App per environment, so that a cluster can report only for itself.
- [ ] Add a list of images and platform commits that a cluster refuses, even with a valid signature. Write down what to do after a bad `stable`, and practise it once.
- [ ] Every day, match the signatures with the releases, and compare the live rules and the setting for runners with what they should be.
- [ ] Extend `hostile-app` with a swap of the image before the scan, and a call to another app.

*Done when* every new attack is refused, and a bad signature can be taken back.

## 4. App settings

```yaml
# delivery.yaml, proposed
runtime:
  replicas: { dev: 1, prod: 3 }
  resources: { cpu: 100m, memory: 128Mi }
  env:
    all: { LOG_LEVEL: info }
    prod: { LOG_LEVEL: warn }
```

- [ ] First, and required for the rest: let the cluster compare a pod with the signed promotion. The image policy has an option, `includeSpec`, that shows it the pod. If that is not enough, find another way before any app gets settings. An environment variable such as `NODE_OPTIONS` can run code in a good image, so settings need a signature.
- [ ] Sign the settings and the `postDeploy` command with the promotion, so that the approval covers them. The cluster cannot check today that the platform wrote that command.
- [ ] Add `runtime` to the strict schema, with limits in `policy.yaml`, to the release record and to the chart. The chart goes first.
- [ ] Leave secrets out until an app needs one. Name them in `delivery.yaml`, and keep the values in a secret store.

*Done when* `sample-app` runs with a setting that differs between dev and prod, and the cluster refuses a setting that nobody signed.

## 5. Any branch in dev and staging

#12 has a first version. It is older than the release records and the rollback, so it needs rework.

- [ ] Let a person start a release from any branch, for dev or staging. A merge to `main` still starts one by itself.
- [ ] Before prod, ask GitHub whether the commit is in the ancestry of `main` or of a `release/*` branch. Refuse it otherwise, and sign the answer with the promotion.
- [ ] Let the prod cluster trust that signed answer. A cluster cannot check ancestry itself.
- [ ] Show in dev and staging which branch runs and who started it, because branches share them.
- [ ] Change `attack-wrong-start` in `hostile-app`: an unreviewed branch may now reach staging, but must be refused for prod.

Needs the isolation of apps and the reporter per environment from step 3, because unreviewed code then runs next to other apps.

This loosens two rules. Dev and staging would run code that nobody reviewed, and would no longer check who wrote it.

*Done when* an unmerged branch runs in staging and is refused for prod.

## 6. Onboard with less hand work

- [ ] Finish step 4 of [`terraform-plan.md`](terraform-plan.md): apply from GitHub Actions after an approval. First protect `main` of `github-config` like `stable`, because this gives it a second way to change every rule.
- [ ] Let each cluster read the list of apps from the registry. Today a person runs a script with the names.
- [ ] Choose how a cluster reads a new app's image: a person makes the package public, or the cluster gets a credential that can only pull.
- [ ] Make a template repo with a Dockerfile, `delivery.yaml` and a README.
- [ ] Test `release.yml` before `stable` moves, and not only after. This needs its own branch, test app and trust, which staging and prod never accept.
- [ ] Drop stale releases: when a newer run waits for the same environment, say so instead of failing after the approval.

*Done when* a new app reaches dev after one pull request in `delivery`, and the only steps by hand are the ones in the checklist.

## 7. Infrastructure for apps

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

- [ ] First, write a threat model for this step. It brings cloud credentials.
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
- **The alerts cover impossible signatures, not every wrong one.** They fire when anything but the role of `release.yml` uses the key. A person runs `aws/check-signatures.sh` in `github-config` to match each signature with its release.
- **Each app has a `baseline`** in `apps.yaml`, because its old commits are not signed.

## Not now

- **A list of the packages in each image (SBOM):** useful to find vulnerable apps later. It needs the digest check from step 3 first.
- **Kargo:** it fits Argo CD, but the checks on authors, approvals and signatures would have to be built again around it. Look again with many regions, or with services that are released together.
- **Canary releases:** they need an ingress or a service mesh to split traffic exactly.
- A preview environment for each pull request, a portal, a command-line tool, more than one cloud, and many apps in one repo.

## Releasing these changes

Every step is a pull request per repo, and reaches apps only when `stable` moves. A person decides about moving `stable`, applying Terraform and changing a GitHub App. Run `live/run.sh` after each move of `stable`. Widen the cluster policy before the platform uses the new path, and narrow it after the old path is gone.
