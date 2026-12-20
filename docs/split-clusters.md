# Plan: move the cluster side out of `delivery`

**Status (20 December 2026):** part 1 is done. Part 2 is approved and in progress: its [steps](#steps) say how far it is. The cluster side is in [`clusters`](https://github.com/poc-myci/clusters).

## Why

`delivery` holds the pipelines and everything about Kubernetes. Size is not the main problem.

- **One pull request can weaken both sides.** `release.yml` signs a release, and the cluster policy checks that signature. Both live in one repo, so one review covers the lock and the key.
- **They go live in different ways.** A pipeline change goes live when `stable` moves. A cluster change goes live when somebody runs a script. One repo hides this. #13, #15 and #16 each needed different steps, and #16 had to reach the clusters before `stable`.
- **Different people would review them.** One change needs somebody who knows GitHub Actions, and the other somebody who knows Kubernetes.

## Who owns what

| Repo | Owns |
| --- | --- |
| `delivery` | Workflows, actions, planner, approvals, signing, the app registry and the limits for `delivery.yaml` |
| `clusters` | Argo CD, Argo Rollouts, image and pod policy, namespaces, scripts for local clusters, admission tests. After part 2, also the chart that every app runs with |
| `gitops` | Which release runs in which environment |

The registry stays in `delivery`, because the approval check needs it. The workflows and the TypeScript stay together, because `release.yml` runs them from one commit.

## When

1. Done: #17 puts the last good release back after a failure. A release of `sample-app` that failed on purpose proved it in dev. This belongs to step 12 of the [roadmap](roadmap.md).
2. Done: part 1.
3. Done: three apps were released from the new setup, and part 2 was approved.
4. Part 2, before rollback, hotfix and app settings (steps 7, 8 and 5). All three build on what `gitops` contains.

KMS (step 11) is not affected, and can happen at any time. #12 changes one rule in `cluster/policy.yaml`, but it waits for KMS. So part 1 does not wait for it: that change is a pull request of its own, poc-myci/clusters#2. It must not reach prod before #12 is on `stable`.

## Part 1: move the files

Nothing changes in how a release works.

- [x] Create `clusters` through Terraform in `github-config`, with the same protection as the other platform repos. A person applies it.
- [x] Move `cluster/` and the workflow `cluster`, with their history. This includes the test template in `analysis.yaml`, which the files in `gitops` name.
- [x] Take the rule about branches out of #12, and open it in `clusters`.
- [x] Update the links in `README.md`, the roadmap and `AGENTS.md`.
- [x] Run the admission tests in the new repo, every night as today and also on each pull request.
- [x] Run the scripts from the new repo against dev, then staging, then prod. The policy, the template and the Argo CD projects should not change.
- [x] Delete `cluster/` from `delivery`.

*Done when* `delivery` has no cluster files, the local clusters are set up from `clusters`, and `sample-app` releases to prod as before.

**The cost until part 2:** `src/gitops.ts` in `delivery` still wrote Kubernetes YAML, so a change such as a new probe needed a pull request in both repos. #16 was such a change.

**Undo:** revert the deletion. The clusters do not know which repo their scripts came from.

## Part 2: a release record and one chart

Before, `delivery` wrote the complete Kubernetes YAML of each app to `gitops`. Now it writes only what it decided:

```yaml
# gitops, releases/prod/sample-app.yaml
version: 1
app: sample-app
environment: prod
image: ghcr.io/poc-myci/sample-app@sha256:…
commit: dd06ecf…
run: https://github.com/poc-myci/sample-app/actions/runs/…
port: 8080
path: /health
first: false # Argo Rollouts does not test a first version, so the chart has to
postDeploy: { run: "…", timeoutMinutes: 2 } # optional
```

A Helm chart in `clusters` turns the record into a Rollout, its two Services, its tests and the last object that makes Argo CD wait for them. Argo CD reads the chart from `clusters` and the record from `gitops`.

**What this gives**

- Write access to `gitops` no longer allows any field of a pod. Only the fields of the record count, and the chart refuses others.
- `delivery` does not need to know about Rollouts, probes or sync waves.
- Signing the settings (step 5) becomes simpler, because the record is the thing to sign.

**What it does not give:** the test command still comes from `gitops` without a signature. The cluster policy also stays. It is the check that does not depend on the chart.

**What it costs**

- `gitops` no longer shows the exact YAML that runs. A pull request in `clusters` should show the rendered difference for each app.
- One chart change can reach every app. So each environment names the chart version that it uses, and a new version goes to dev, then staging, then prod.
- The record is a contract between two repos. It carries a version, and the chart refuses one that it does not know.

### Steps

The first plan was to write both files for a while. Instead, the platform's code wrote a record for each app once, from the files that were there. No release ran between that and the switch. This needs no code that is thrown away later.

- [x] Agree the format of the record, with a schema: `chart/values.schema.json` in `clusters`.
- [x] Write the chart. For all 7 releases that were running, it makes exactly the objects that `src/gitops.ts` wrote.
- [x] Test both sides. The tests of `delivery` give its records to the chart. `test-releases.sh` in `clusters` releases records in a temporary cluster, also ones that fail their tests, take too long, never get ready or have an unknown field.
- [x] Write a record for each app that runs (poc-myci/gitops#1).
- [ ] Switch dev to the chart, then staging, then prod. No pod should restart.
- [ ] Let `delivery` write records, and move `stable`.
- [ ] Let a release fail on purpose, and check that `restore` puts the last record back. Then release `sample-app` to prod.
- [ ] Remove the old files from `gitops`.

*Done when* a change to a probe or a Rollout needs no pull request in `delivery`, and a record with an unknown field is refused.

**About `restore`:** it looks for the last good release in the history of the app's record, and a new file has no history. So each app is synced once after the switch. The cluster then reports that its first record works, and a failed release can be put back from the start.

**Undo:** until `stable` moves, an environment can switch back to the old file. After that, revert in both repos.

## Decisions to make

| Question | Suggestion |
| --- | --- |
| Who reviews `clusters` | Somebody other than the reviewers of `delivery`. With two people in the organization, the split only prepares for this |
| How clusters get their own changes | Scripts at first. Later, Argo CD can apply most of them, but not the policy that limits Argo CD itself |
| How the chart knows that a release is the first | Decided: `delivery` says it in the record, as `first`. It is true when the app has no record yet |
| How to prove a new chart version, which `chart-versions` pins for each environment | Release `sample-app` with it in each environment before the next one. Nothing enforces this yet |

## Not part of this

Splitting the workflows from the TypeScript, moving the registry, or one repo for each cluster. Each adds a contract, and solves no problem that we have today.
