# If this were real

What a production version of the platform would need, and this proof of concept leaves out on purpose. Each item would slow the proof of concept down without proving more of the idea.

Add to this list when you take a shortcut, or when you drop something from the [roadmap](roadmap.md). Say what is there today, what a real platform needs, and when it starts to matter. This repo is public, so describe the improvement and not how to misuse the gap.

## Before the first real app

| Subject | Today | A real platform needs |
| --- | --- | --- |
| Changes to the platform | Passing checks, and one person | A review by a second person in `delivery`, `clusters` and `github-config` |
| Moving `stable` | A push by hand, after the checks pass | A workflow that takes only commits from `main`, and an alert for each move |
| A bad platform release | Repair `stable`, and release again | A list of images and platform commits that clusters refuse even with a valid signature, and a runbook that was practised |
| Apps in one cluster | A namespace each | No traffic between them, quotas, and a seccomp profile |
| Reports from the clusters | All clusters share one GitHub App | One App per environment, so that a cluster speaks only for itself |
| Clusters | k3d on one machine | Managed clusters, with backups and upgrades |
| The organization on GitHub | Mostly the defaults | Two-factor sign-in, only owners create repos, a list of allowed actions, secret scanning with push protection |
| Approvers | Named by login, and some are the maintainer | People from each app's team, named by ID, with at least two who can start a rollback |
| Old commits | Each app has a `baseline`, because they are not signed | Signed commits from the start, and no `baseline` |

## Before an app holds secrets or real data

| Subject | Today | A real platform needs |
| --- | --- | --- |
| What the signature covers | The image | The whole release record, with its settings and commands, checked by the cluster |
| Secrets | None | Names in `delivery.yaml`, and values in a secret store |
| Who signed | The cluster checks the workflow | Also the organization, and that GitHub hosted the machine |
| Terraform for apps | Only a design in the roadmap | A threat model of its own, because it brings cloud credentials |

## To run it every day

| Subject | Today | A real platform needs |
| --- | --- | --- |
| Alerts | A use of the signing key by anything but a release, changes to its setup, and the cost. Nobody is subscribed yet | Somebody who answers them, and a daily match of signatures with releases (`aws/check-signatures.sh` in `github-config`) |
| Drift | `terraform plan` by hand | A daily comparison of the live rules, and of the setting for runners, with what they should be |
| Applying Terraform | By hand, on one machine | From GitHub Actions after an approval: step 4 of [`terraform-plan.md`](terraform-plan.md) |
| History of `gitops` | Protected from people, and not from the platform's App | Protected from the App too |
| Vulnerabilities | A scan at release, for critical ones | A list of packages (SBOM) for each image, and a nightly check of what runs |
| Base images and charts | Named by tag or version | Named by digest, with automatic updates |
| When AWS or GitHub is down | No releases and no rollbacks | A written way to roll back by hand, tried once |
| Adding an app | Several steps by hand | One pull request. The clusters read the registry, and can pull images that are not public |
| Testing the platform | `live/run.sh` after `stable` has moved, with the real apps | The same tests before it moves, with apps and a trust of their own |
| Required checks | An app team can replace its own `verify.yml`. The release runs the checks again | An organization ruleset that they cannot change, which needs GitHub Enterprise |
