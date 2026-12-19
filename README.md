# delivery

A proof of concept for a governed delivery platform on GitHub Actions. App teams describe their app in one file, `delivery.yaml`. This repo owns everything else: how apps are checked, built, scanned, signed, approved and promoted.

## Repos

| Repo | Purpose |
| --- | --- |
| `delivery` | The platform: app registry, policy, planner, actions, workflows and cluster policy |
| [`gitops`](https://github.com/poc-myci/gitops) | What should run in each environment. The cluster reads it |
| [`sample-app`](https://github.com/poc-myci/sample-app) | An ordinary app |
| [`hostile-app`](https://github.com/poc-myci/hostile-app) | An app that tries to get around the platform. Every attempt should fail |

## Planned layout

| Path | Contents |
| --- | --- |
| `apps/` | Which apps exist, with their repo, image, environments and approvers |
| `policy/` | Limits, severity rules and waivers |
| `actions/` | `plan`, `scan`, `smoke`, `guard` and `handoff` |
| `.github/workflows/` | `verify.yml` and `release.yml` |
| `cluster/` | Admission policy for the test cluster |

App repos call the workflows on the branch `stable`. Changes land on `main` first.
