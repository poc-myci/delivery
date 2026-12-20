# If this were real

What this proof of concept leaves out on purpose, and what it would need before real apps, users or data depend on it. The [roadmap](roadmap.md) has what is still being built.

**What may wait:** a guardrail that protects something real, when there is nothing real to protect yet and building it would slow the proof of concept down.

**What may not wait:**

- A decision that the design rests on: who may approve, what a signature covers, what a cluster trusts.
- Anything that the demo shows or claims.

So a new item goes here only if the design would stay the same once it is added. If not, it belongs in the roadmap.

**Updated:** 20 December 2026. Most items come from a review of the threats to the platform on that day.

## Before the first real app

### Who controls the platform

| Now | If this were real |
| --- | --- |
| One person controls the platform. Pull requests to `delivery`, `clusters` and `github-config` need checks, but no review | A second person reviews each change, and code owners review workflows, actions and the registry |
| Whoever may write to `delivery` moves `stable` by hand | `stable` takes only commits that are in `main`, moved by an App that checks this |
| `release.yml` is tested for real only after `stable` has moved | A channel before `stable`, with its own test app and trust, which staging and prod never accept |
| Terraform is applied by hand from a laptop | It is applied from GitHub Actions after an approval. First `github-config` needs the same protection as `stable` |
| The organization has GitHub's default settings | Two-factor sign-in, repos created only by owners, secret scanning, a list of allowed actions, approval for workflows from all outside forks |
| Approvers are named by login | They are named by account ID, because a login can pass to somebody else |
| In the live tests, a token approves for the second person | No such token exists |

### When something goes wrong

| Now | If this were real |
| --- | --- |
| A signature stays valid for good | Each cluster has a list of images and platform commits that it refuses. A runbook for a bad `stable` is written and practised |
| Alerts go to a topic that nobody has to read. They show a signature by the wrong identity, or a change of who may sign | Somebody is on call. Alerts also cover moves of `stable`, changed rules and refused attempts to sign |
| A person runs `check-signatures.sh` in `github-config` to match signatures with releases | It runs every day, and so does a comparison of the live rules with Terraform |
| The log of AWS can be deleted by its administrators | The log is locked |
| A rollback needs GitHub and AWS | There is a practised way to roll back without AWS, and two approvers of each app can start one |
| The App that writes to `gitops` may also rewrite its history | Nobody may |

### The clusters

| Now | If this were real |
| --- | --- |
| They run on the maintainer's machine, with k3d | Managed clusters, in separate accounts |
| Apps can reach each other and use up a machine. This matters more once any branch runs in dev and staging | Network policies, quotas, a seccomp profile, and Pod Security at `restricted` |
| All clusters report through one App, so one could report for another | One App, or another proof of identity, per environment |
| The image policy checks which workflow signed | It also checks the organization and the kind of runner in the certificate |
| Argo CD keeps its first administrator | People sign in with their own accounts |

### What an image contains

| Now | If this were real |
| --- | --- |
| The scan looks once, before the release, and stops only critical vulnerabilities | Running images are checked every night, from a signed list of their packages (SBOM) |
| Base images are named by a tag | They are named by digest, and a bot updates them |
| Packages are public, and so is each repo | Private packages, and a credential per cluster that can only pull |
| The platform's own dependencies are updated by hand | A bot updates them, after a waiting period |
| Each app has a `baseline`, because its old commits are not signed | Apps start with signed commits, or somebody reviews the baseline |

### Infrastructure for apps

| Now | If this were real |
| --- | --- |
| It is in the AWS account that also has the signing key, with roles that reach only an app's own resources | An account per environment, and none of them has the key |
| Covered by the general review of threats | A review of its own, because it brings cloud credentials |
| The role that plans a change for prod can also apply it | A role that can only read makes the plan, and only the job after the approval gets the other one |
| The plan is kept as an artifact of a public run | It is encrypted, because a plan can contain more than its summary shows |
| A person applies `github-config` before an app can use its role | The role is made together with the app |

## Needs a paid plan

GitHub Enterprise Cloud could require the platform's workflow in every app repo. Today an app team can replace `verify.yml` in a pull request. That only lets a change into `main`, because the release runs the real checks again.
