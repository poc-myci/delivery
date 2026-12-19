# Plan: move the cluster side out of `delivery`

**Status (19 December 2026):** proposed. Nothing has been built, and the new repo does not exist. Part 1 can be approved on its own. Part 2 changes the design, and needs its own yes.

Argo Rollouts, which had to come first, is merged and runs in all three local clusters (#16). What is left before part 1 is under [When](#when).

## Why

`delivery` holds the pipelines and everything about Kubernetes. Size is not the main problem.

- **One pull request can weaken both sides.** `release.yml` signs a release, and the cluster policy checks that signature. Both live in one repo, so one review covers the lock and the key.
- **They go live in different ways.** A pipeline change goes live when `stable` moves. A cluster change goes live when somebody runs a script. One repo hides this. #13, #15 and #16 each needed different steps, and #16 had to reach the clusters before `stable`.
- **Different people would review them.** One change needs somebody who knows GitHub Actions, and the other somebody who knows Kubernetes.

## Who owns what

| Repo | Owns |
| --- | --- |
| `delivery` | Workflows, actions, planner, approvals, signing, the app registry and the limits for `delivery.yaml` |
| `clusters` (new, the name is open) | Argo CD, Argo Rollouts, image and pod policy, namespaces, scripts for local clusters, admission tests. After part 2, also the chart that every app runs with |
| `gitops` | Which release runs in which environment |

The registry stays in `delivery`, because the approval check needs it. The workflows and the TypeScript stay together, because `release.yml` runs them from one commit.

## When

1. Merge #17, which puts the last good release back after a failure. Then let a release of `sample-app` fail on purpose, to prove it in a real cluster. Both belong to step 12 of the [roadmap](roadmap.md).
2. Part 1.
3. Let some releases go through. Then decide about part 2.
4. Part 2, before rollback, hotfix and app settings (steps 7, 8 and 5). All three build on what `gitops` contains.

KMS (step 11) is not affected, and can happen at any time. #12 changes one rule in `cluster/policy.yaml`, but it waits for KMS. So part 1 does not wait for it: that change moves to a pull request of its own in `clusters`.

## Part 1: move the files

Nothing changes in how a release works.

- [ ] Create `clusters` through Terraform in `github-config`, with the same protection as the other platform repos. A person applies it.
- [ ] Move `cluster/` and the workflow `cluster`, with their history. This includes the test template in `analysis.yaml`, which the files in `gitops` name.
- [ ] Take the rule about branches out of #12, and open it in `clusters`.
- [ ] Update the links in `README.md`, the roadmap and `AGENTS.md`.
- [ ] Run the admission tests in the new repo, every night as today and also on each pull request.
- [ ] Run the scripts from the new repo against dev, then staging, then prod. The policy, the template and the Argo CD projects should not change.
- [ ] Delete `cluster/` from `delivery`.

*Done when* `delivery` has no cluster files, the local clusters are set up from `clusters`, and `sample-app` releases to prod as before.

**The cost until part 2:** `src/gitops.ts` in `delivery` still writes Kubernetes YAML. A change such as a new probe needs a pull request in both repos, first in `clusters` and then in `delivery`. #16 was such a change.

**Undo:** revert the deletion. The clusters do not know which repo their scripts came from.

## Part 2: a release record and one chart

Today `delivery` writes the complete Kubernetes YAML of each app to `gitops`. Instead, it writes only what it decided:

```yaml
# gitops, releases/prod/sample-app.yaml. A sketch, not a final format
version: 1
app: sample-app
environment: prod
image: ghcr.io/poc-myci/sample-app@sha256:…
commit: dd06ecf…
run: https://github.com/poc-myci/sample-app/actions/runs/…
port: 8080
path: /health
first: false # Argo Rollouts does not test a first version, so the chart has to
postDeploy: { run: "…", timeoutMinutes: 2 }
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

- [ ] Agree the format of the record. Write a schema for it in `clusters`.
- [ ] Write the chart. Show that it renders the same objects that `src/gitops.ts` writes today.
- [ ] Add a test that runs both sides: `delivery` writes a record, the chart renders it, and a temporary cluster runs it. Include a release that fails its tests, one that takes too long and one that never gets ready. For #16 these were run by hand, and they found two mistakes.
- [ ] Let `delivery` write the record next to today's file, in one commit.
- [ ] Switch dev to the chart, then staging, then prod. Release `sample-app` in between.
- [ ] Let `currentCommit`, `outcome` and `restore` use the record. Then remove the YAML from `src/gitops.ts`, and the old files from `gitops`.

*Done when* a change to a probe or a Rollout needs one pull request, in `clusters` only, and a record with an unknown field is refused.

**Watch out for `restore`.** It looks for the last good release in the history of the app's file. A new file has no history, so after the switch each app needs one good release before a failed one can be put back.

**Undo:** until the last step, an environment can switch back to the old file.

## Decisions to make

| Question | Suggestion |
| --- | --- |
| The name of the repo | `clusters` |
| Do part 2 at all | Yes, but after part 1 has run for some releases |
| Who reviews `clusters` | Somebody other than the reviewers of `delivery`. With two people in the organization, the split only prepares for this |
| How clusters get their own changes | Scripts at first. Later, Argo CD can apply most of them, but not the policy that limits Argo CD itself |
| How the chart knows that a release is the first | `delivery` says it in the record, as `first`. It works this out today, from whether the app has a Rollout already |
| How to prove a new chart version | Release `sample-app` with it in each environment before the next one. Nothing enforces this yet |

## Not part of this

Splitting the workflows from the TypeScript, moving the registry, or one repo for each cluster. Each adds a contract, and solves no problem that we have today.
