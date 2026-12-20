# Roadmap

What is left to build, in order. [`requirements.md`](requirements.md) says what the platform must do (R1 to R4), and the [README](../README.md) says how it works today. Finished work is in the Git history.

**The goal is one demo on a live cluster:** a bad release reaches prod, is rolled back in minutes, and is fixed with a hotfix that a second person approved. The platform can do all of it. The demo itself is still to be held.

**Updated:** 20 December 2026.

| Step | Result | Meets | Needs |
| --- | --- | --- | --- |
| 1. Hold the demo | A hotfix that a second person really approved | R1.3 in part, R4 | - |
| 2. App settings | Replicas, resources and variables, covered by the approval | - | - |
| 3. Any branch in dev and staging | Prod still takes only `main` and `release/*` | R1.3, R1.4 | - |
| 4. Onboard with less hand work | A new app needs few steps by hand | - | - |
| 5. Infrastructure for apps | Approved Terraform modules, with outputs in the app's config | R2, R3 | 2 |
| 6. Service mesh | Canary releases that judge themselves, and an identity for each app | - | 1 |

This is a proof of concept. Guardrails that protect something real, and that do not change the design, wait in [`if-this-were-real.md`](if-this-were-real.md). Decisions that the design rests on, and everything that the demo shows, do not wait.

## 1. Hold the demo

The hotfix is built, and live since `stable` moved to `09f47f7`. The [README](../README.md#hotfix) says how to make one.

- [x] Pass `live/run.sh`, which now takes a hotfix to prod while `main` holds other work.
- [x] Make the check of who wrote a change stricter for commits by bots and for merges that change files. The demo claims that a second person approved, so this has to be sound. `attack-hidden-author` tries both.
- [x] Compare the digest of the image between the build and the scan, and not only after the scan. The demo claims that prod runs what was built and checked. `attack-swap-early` tries it.
- [x] By hand: remove the trust policies of `poc-myci-promoter`. A release of `hello-app` to dev and staging has worked without them.
- [ ] By hand: remove the older private keys of `poc-myci-promoter`. The design says that only a release can sign, and these are a second way.
- [ ] Run the demo, with `motysteb` approving in person. Let them also push to a pull request of somebody else, squash it and approve it, which must be refused. Then delete the token that approved for them in tests.

A hotfix goes through dev too. R4.4 allows it to skip dev, but that saves only about a minute and a half, and would need a signed exception.

## 2. App settings

```yaml
# delivery.yaml
runtime:
  replicas: { prod: 3 }
  resources: { cpu: 100m, memory: 128Mi }
  env:
    all: { LOG_LEVEL: info }
    prod: { LOG_LEVEL: warn }
```

- [x] Let the cluster compare a pod with the signed promotion. The image policy cannot see both, so the pod carries the signed promotion, and the policy compares its hash with the one that the cluster verified.
- [x] Sign the settings and the `postDeploy` command with the promotion, so that the approval covers them.
- [x] Add `runtime` to the strict schema, with limits in `policy.yaml`, to the release record and to the chart.
- [x] Roll it out: the clusters first, then `stable`, then `sample-app`.
- [x] After that, refuse pods without a signed promotion. Releases from before do not have one, and cannot be rolled back to any more.
- Secrets wait until an app needs one. Then name them in `delivery.yaml`, and keep the values in a secret store.

*Done when* `sample-app` runs with a setting that differs between dev and prod, and the cluster refuses a setting that nobody signed.

## 3. Any branch in dev and staging

- [x] Let a person start a release from any branch, for dev or staging. A merge to `main` still starts one by itself.
- [x] Let prod take only what a push to `main` or to a `release/` branch released. GitHub signs the branch and the event of a run, so the prod cluster checks this itself. Asking GitHub about the ancestry of a commit is not needed, and the cluster could not have checked the answer.
- [x] Show in dev and staging which branch runs and who started it, because branches share them.
- [x] Pass `live/branches.sh`.

This loosens two rules. Dev and staging run code that nobody reviewed, and no longer check who wrote it.

*Done when* an unmerged branch runs in staging and is refused for prod.

## 4. Onboard with less hand work

- [x] Let each cluster read the list of apps from the registry, and make a namespace and an application for each.
- [x] Choose how a cluster reads a new app's image. For the proof of concept, a person goes on making the package public.
- [x] Make a template repo with a Dockerfile, `delivery.yaml` and a README: `app-template`.
- [x] Drop stale releases: when a newer release of the same branch waits for prod, GitHub cancels the older one.
- [x] Roll it out to the clusters.
- [x] Add an app from the template: `hello-app`.

*Done when* a new app reaches dev after one pull request in `delivery`, and the only steps by hand are the ones in the checklist.

## 5. Infrastructure for apps

- [x] Give each app and environment a cloud role that reaches only its own resources, and never the signing key.
- [x] Create the modules repo, with one first module for an S3 bucket. Its version tags cannot move.
- [x] Check the app's files with an HCL parser before Terraform runs. Allow `module`, `output` and `locals`, sources only from the modules repo at an exact version, and no functions.
- [x] Let the platform write the provider, the backend and the standard inputs. Keep one state for each app and environment.
- [x] Show the plan for prod to the approver, and apply exactly that plan. Call out every deletion.
- [x] Fill the outputs in the config, and only then sign the promotion and write to `gitops`. Refuse secret and unknown outputs.
- [x] Roll it out: `stable`, then the roles in AWS, then `infra/` in `sample-app`.
- [x] Extend `hostile-app`: a `resource` block, a module from elsewhere, a branch instead of a tag, and a `data` block that runs a program.

A rollback does not undo changes to infrastructure.

*Done when* `sample-app` reads the ARN of its own bucket in dev, staging and prod, and every new attack is refused.

## 6. Service mesh

[`service-mesh.md`](service-mesh.md) has the decisions and the plan. Nothing is built yet.

- [ ] Install Istio in ambient mode, without any app in it.
- [ ] Give each app an identity, and users one gateway.
- [ ] Release through a canary that Prometheus judges.
- [ ] Let `delivery.yaml` say who may call an app, and let the cluster check that this was signed.
- [ ] Show it with `second-app`, `hostile-app` and a live test.

*Done when* a version that fails for real users is taken back by itself, and an app that nobody allowed cannot call another one.

## Not now

- **Kargo:** it fits Argo CD, but the checks on authors, approvals and signatures would have to be built again around it. Look again with many regions, or with services that are released together.
- A preview environment for each pull request, a portal, a command-line tool, more than one cloud, and many apps in one repo.

## Releasing these changes

Every step is a pull request per repo, and reaches apps only when `stable` moves. A person decides about moving `stable`, applying Terraform and changing a GitHub App. After each move of `stable`, run the live test of what changed: `live/releases.sh`, `live/hotfix.sh` or `live/attacks.sh`. Run all of them with `live/run.sh` before the demo. Widen the cluster policy before the platform uses the new path, and narrow it after the old path is gone.
