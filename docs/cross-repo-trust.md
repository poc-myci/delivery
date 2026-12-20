# Letting a shared release workflow write to a deployment repo

**A comparison of trust models for delivery platforms on GitHub Actions**

19 December 2026. Status: proposal. The recommended option has not been built or tested yet.

## Summary

Many platform teams give application teams one shared release workflow. That workflow has to do something that no application team may do directly, such as record an approved release in a central deployment repo. The question is how the shared workflow proves what it is, when it runs inside somebody else's repo.

GitHub offers a new way to do this without a stored key: *workload federation for GitHub Apps*. Today it can trust only one workflow file, in one repo, on one branch, with at most 10 policies per App. It has no public API that we could find. It cannot express "our shared workflow, called from any repo".

The idea behind it is still right. Cloud providers support the same kind of trust with more flexible rules, and GitHub's own documentation recommends it for shared workflows.

**We recommend:**

1. Let an AWS role trust the shared workflow, by its `job_workflow_ref` claim.
2. Let that role do one thing: sign with the GitHub App's private key, which stays in AWS KMS.
3. Exchange the signature for a short-lived GitHub token that can write only to the deployment repo.

This needs no server, no setup per application, and no change to how releases are approved or deployed. A team that starts from nothing should also consider a pull model, where the cluster collects signed releases and CI needs no write access at all.

## 1. Context

### The platform

This paper comes from a proof of concept for a governed delivery platform.

| Part | Role |
| --- | --- |
| Application repos | Owned by application teams. Each calls the shared workflow from a small file of its own |
| `delivery` | Owned by the platform team. Holds the shared workflow `release.yml` and the list of registered apps. Apps run the branch `stable` |
| `gitops` | Says which image runs in each environment. Argo CD applies it |
| Clusters | One for each environment. They check signatures themselves before they run an image |

A release builds, scans and signs an image. It then goes through dev, staging and prod. Prod needs an approver who did not write the change. Each step is recorded as a commit in `gitops`.

```mermaid
flowchart LR
  A[Application repo] -- calls --> R[release.yml@stable]
  R -- signed image --> G[(Registry)]
  R -- "commit: needs a credential" --> O[gitops repo]
  O -- pulled by --> C[Argo CD in the cluster]
  G -- signature checked --> C
```

The arrow from `release.yml` to `gitops` is the subject of this paper.

### Why it is hard

A reusable workflow in GitHub Actions runs *in the context of the repo that calls it*. Its built-in `GITHUB_TOKEN` can reach only that repo. To write elsewhere, it needs another credential. But the application team controls the calling repo. It can add jobs, change workflow files and push branches. So a credential that is available to the repo is available to the application team.

The platform has to tell two jobs apart that run in the same repo, and perhaps in the same run:

- a job that the platform's `release.yml` defines, which may write to `gitops`
- a job that the application team wrote, which may not

### Requirements

1. An application team cannot obtain the credential.
2. Any registered app can release, from any branch. Where a release may go is decided inside `release.yml`.
3. A new app needs no manual step, and there is no low limit on the number of apps.
4. The setup is managed as code.
5. No long-lived key is stored where a workflow can read it.
6. A release reaches its environment within minutes.

### What a leak would cost

The design should not depend on this credential alone. In this platform, someone with write access to `gitops` could:

- bring back an older image that was once promoted to that environment
- run their own commands inside a promoted image
- read what the app can read in its namespace, such as its secrets
- stop or disturb releases

They could not run an image that the platform never signed and promoted to that environment, because the cluster checks this itself. They also could not reach other namespaces, get a privileged container or use the host's files. The definitions of the Argo CD projects are not in `gitops`, so they could not widen these limits there.

The second point deserves attention. A signature covers an image, and not the settings around it. We tested a cluster policy that refuses a changed `command`, and found other ways in: startup hooks, health probes that run a command, and environment variables such as `NODE_OPTIONS`. The policy now refuses all three. One way is left: the tests after a deploy are a command by design, and the cluster cannot tell who wrote it. The signed promotion should cover that command and the settings too.

## 2. Background: how a workflow proves what it is

GitHub gives each job that asks for it a signed OpenID Connect (OIDC) token. It is valid for a short time and describes the job. Other systems can check it and decide what the job may do. These claims matter here:

| Claim | Describes | Who controls it |
| --- | --- | --- |
| `repository`, `repository_id` | The calling repo | Application team |
| `ref` | The branch of the calling repo | Application team |
| `workflow_ref` | The file that started the run, in the calling repo | Application team |
| `runner_environment` | Whether GitHub or somebody else hosts the machine | GitHub |
| `sub` | By default, a combination of the repo and the branch or environment | Application team |
| **`job_workflow_ref`** | **The file that defines this job, with its branch** | **The owner of that file** |

For a job in our shared workflow, `job_workflow_ref` is always:

```
poc-myci/delivery/.github/workflows/release.yml@refs/heads/stable
```

An application team can call that file, but cannot make a job of its own carry this value. This claim answers the question of *which code* asks.

It does not say *where* the code runs. An administrator of the calling repo may be able to register a runner of their own for it. If such a machine gets a job of the shared workflow, its owner controls everything in that job, including the OIDC token. A check inside the job does not help, because it runs on the same machine. Using the labels of GitHub's own runners may not be enough either: a self-hosted runner can carry the same label, and we found conflicting reports on which one gets the job. So repo-level runners have to be disabled for the organization, or the trust policy has to check `runner_environment`.

### Why GitHub App federation does not fit yet

GitHub announced workload federation for GitHub Apps on 18 December 2026, as a public preview. Its documentation states the limits:

- Each policy trusts one workflow file, in one repo, on one branch. All three are required.
- The workflow file is matched against `workflow_ref`, so it is always the caller's file. `job_workflow_ref` can be added as a further condition, but cannot replace it.
- An App can have up to 10 policies.

We found no endpoint for these policies in GitHub's published REST API description, and no support in the Terraform provider. The result is one manual policy for each app and branch, and no more than 10 in all. GitHub has said that more flexible policies are planned, without a date. Other users have asked for the same changes in the public discussion.

The feature suits a fixed, small number of workflows on protected branches. It does not suit a shared workflow with many callers.

## 3. Options

There are two families. In the **push model**, CI writes to the deployment repo and needs a credential. In the **pull model**, CI only publishes a signed release, and something on the platform's side collects it.

### Push model

#### Option 1. Cloud role and a signing key in KMS

`release.yml` presents its OIDC token to AWS. A role accepts only tokens from our organization whose `job_workflow_ref` is `release.yml@stable`. The role may ask KMS to sign with the GitHub App's key, and nothing else. The job uses the signature to get an installation token from GitHub.

- **For:** Trusts exactly the right thing. No server. No setup per app. All in Terraform, except for importing the key. The key cannot be read back. AWS records each use.
- **Against:** Depends on AWS for each release. Needs an AWS account. The signing step needs a small piece of code, or a third-party action that has to be reviewed and pinned.

Google Cloud offers the same through Workload Identity Federation, and HashiCorp Vault through its JWT login. There is one difference that matters: Google Cloud can match any claim of GitHub's token, including `runner_environment`. AWS offers a fixed list of claims, and for GitHub that one is not on it.

#### Option 2. Token broker

A small service checks the OIDC token against a policy and returns a GitHub token. [Octo STS](https://github.com/octo-sts/app) is an open-source example. Its policies are files in Git, and can match claims by pattern.

- **For:** Flexible. Policies are reviewed like code. Useful when many different workflows need many different permissions.
- **Against:** A public service to run, patch and watch, which holds or can use the App's key. Octo STS has published security advisories, including one of high severity in September 2026 about how patterns were matched. The hosted version asks for broad permissions, including organization administration, which is hard to justify for one use.

#### Option 3. App key as an organization or repo secret

The calling workflow passes the key to the shared workflow as a secret.

- **For:** Simple, common and quick to set up.
- **Against:** Any workflow in a repo that has the secret can read it, including one that the application team writes. It is a long-lived key. This fails the first requirement, and is only acceptable when application teams are fully trusted.

#### Option 4. GitHub App federation, one policy for each app

- **For:** No stored key, and no other provider.
- **Against:** The limits in section 2. Fails the requirements on branches, scale and automation.

### Pull model

#### Option 5. The GitOps controller reads signed releases from the registry

CI publishes the deployment manifests as a signed artifact, next to the image. The controller in the cluster checks who signed it and applies it. Flux supports this: its `OCIRepository` can require a keyless signature from a given workflow identity.

- **For:** The strongest separation. CI needs no write access to any deployment system. The same signature that protects the image protects the manifests.
- **Against:** The history of releases moves from Git to the registry, so audit and rollback have to be designed again. For us, it also means replacing Argo CD. Argo CD can read releases from a registry too, but its documentation describes source checks only for GPG-signed Git commits and signed Helm charts.

#### Option 6. A promotion controller

[Kargo](https://docs.kargo.io) watches for new images and moves them through stages, with checks between them. It writes to Git with its own credential.

- **For:** Made for promotion through many environments. CI only publishes. Can work with Argo CD.
- **Against:** Promotion moves out of GitHub. Our checks on who wrote and who approved a change would have to be rebuilt there, or kept in two places. One more system to run.

Argo CD Image Updater is a simpler relative. It does not support plain YAML manifests, and its own README does not recommend it yet for critical production workloads.

#### Option 7. The deployment repo collects releases on a schedule

A workflow in `gitops` looks for new signed promotions in the registry, checks them and writes them. It needs trust for one workflow only, so GitHub App federation would be enough.

It may not even need an App, because a workflow can write to its own repo with `GITHUB_TOKEN`. But then the branch rule of `gitops` has to let GitHub Actions through, and with it every workflow in that repo.

- **For:** No cloud provider, no new service, no setup per app. `gh attestation verify` can check which workflow signed a release, and refuse self-hosted runners.
- **Against:** GitHub runs schedules every 5 minutes at most, and says that they can be delayed. Each of the three promotions can wait five minutes or more. The collector is custom code.

### Waiting

#### Option 8. Wait for GitHub

- **For:** No work. Today's setup continues for a few apps that release from `main`.
- **Against:** No date. Releases from other branches and more than 10 policies stay impossible.

## 4. Comparison

| Option | App team cannot get the credential | Any repo and branch | No manual step per app | Managed as code | Within minutes | New things to run |
| --- | --- | --- | --- | --- | --- | --- |
| **1. Cloud role and KMS** | Yes | Yes | Yes | Yes, except the key import | Yes | None. Uses AWS |
| **2. Token broker** | Yes | Yes | Yes | Yes | Yes | A public service |
| **3. Shared secret** | **No** | Yes | Yes | Partly | Yes | None |
| **4. App federation per app** | Yes | **No** | **No** | **No** | Yes | None |
| **5. Signed releases, Flux** | Yes, there is none | Yes | Can be automated | Yes | Yes | Replaces Argo CD |
| **6. Kargo** | Yes, CI has none | Yes | Can be automated | Yes | Yes | A controller |
| **7. Scheduled collector** | Yes | Yes | Yes | Yes, except one policy | **No** | Custom code |
| **8. Wait** | Yes | **No** | **No** | **No** | Yes | None |

### Which to choose

| Situation | Choose |
| --- | --- |
| A working push model, and a cloud account | Option 1 |
| Many workflows that need different GitHub permissions | Option 2, run by yourself |
| A new platform, with no GitOps controller yet | Option 5 |
| Many environments or regions, and promotion is the main problem | Option 6 |
| No cloud account, and slow releases are fine | Option 7 |
| A few workflows on protected branches | Option 4 |

## 5. Recommendation

We recommend **option 1**. It meets each requirement and changes the least: one step in the release gets its token in another way. Approval, signing, Argo CD and the cluster's checks stay as they are.

Option 5 has the better security model, because the best credential is one that does not exist. We do not recommend it now, since it would replace a working Argo CD setup and the release history in Git. It is worth another look if the platform changes its GitOps controller, or if Argo CD starts to check keyless signatures on releases from a registry.

### How it works

```mermaid
sequenceDiagram
  participant J as release.yml job
  participant GH as GitHub
  participant AWS as AWS STS
  participant K as AWS KMS
  participant O as gitops repo
  J->>GH: Ask for an OIDC token
  GH-->>J: Token with job_workflow_ref
  J->>AWS: Assume the role with the token
  AWS-->>J: Short-lived credentials, if the claims match
  J->>K: Sign a request in the name of the App
  K-->>J: Signature. The key never leaves KMS
  J->>GH: Exchange it for an installation token
  GH-->>J: Token for gitops only, valid for an hour at most
  J->>O: Record the promotion
```

The trust policy of the role:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::ACCOUNT_ID:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": {
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        "token.actions.githubusercontent.com:repository_owner_id": "371069402",
        "token.actions.githubusercontent.com:job_workflow_ref": "poc-myci/delivery/.github/workflows/release.yml@refs/heads/stable"
      },
      "StringLike": {
        "token.actions.githubusercontent.com:sub": ["repo:poc-myci@371069402/*", "repo:poc-myci/*"]
      }
    }
  }]
}
```

Three details matter:

- AWS requires a condition on `sub` that is not only a wildcard. `sub` and `repository_owner_id` limit the role to the organization, and `job_workflow_ref` does the real work.
- `sub` has two forms. Repos created after 15 July 2026 have numeric IDs in it. Older repos do not, unless they have changed to the new form. The policy accepts both. This is safe, because `repository_owner_id` names the organization by its ID.
- AWS cannot check `runner_environment` for GitHub. Repo-level runners must be disabled for the organization first.

An administrator of an app repo can change the form of its `sub`. That can only lock the app out, but it looks like an unexplained error from AWS, so it belongs in the runbook.

The role and the key should be narrow:

- The role may only call `kms:Sign`, on one key, with the algorithm that GitHub Apps use (`RSASSA_PKCS1_V1_5_SHA_256`, with the condition `kms:SigningAlgorithm`).
- The key policy lets only this role sign.
- A session lasts 15 minutes, the shortest that AWS allows.
- The App has no permission beyond writing contents, and is installed only on `gitops`. Who can sign can do all that the App can do.
- The job revokes its GitHub token when it ends.

### What the role does not decide

The role trusts `release.yml`, whoever calls it. So `release.yml` has to decide whether the caller may release. It does this already:

- It finds the app by its repo ID in the platform's list, and refuses one that is not there.
- It checks the image, the environment and the approvals.
- It never runs application code in a job that can ask for this token.
- It treats what comes from the calling repo as untrusted. It restores no cache, does not check out the app's code in a job that signs, and compares the image's digest before it publishes.
- It takes the list of approvers from the platform's own file. GitHub shows the approval screen through an environment in the calling repo, whose administrators can change the reviewers. So the workflow asks GitHub who approved, and compares that with its own list and with the authors of the change.

This makes `release.yml` and the branch `stable` the most sensitive parts of the platform. Anyone who can change them can change every release.

### Costs

- **Money:** A KMS key costs 1 US dollar a month. Signing requests cost little at this scale.
- **Availability:** A release cannot be recorded while AWS STS or KMS is unreachable. Running apps are not affected.
- **Effort:** A small Terraform module, one change to the release workflow and one import of the key.

## 6. Best practices

These apply to each option that uses OIDC or a GitHub App.

**Trust**

- Match `job_workflow_ref` exactly, with its branch. Do not use a wildcard there.
- Always limit trust to the organization too, by its numeric ID. Names can be reused, and IDs cannot.
- Protect the branch that is trusted. Require a pull request and passing checks, and block force pushes.
- Disable repo-level runners for the organization. Where the trust policy can check `runner_environment`, do that too.
- Keep application code out of each job that can ask for a token. Give `id-token: write` only to jobs that need it.
- Treat everything from the caller as untrusted: inputs, caches, artifacts, and each file in its repo. Check artifacts by digest or signature.
- Take approvals from something that the platform controls, and not from the settings of the calling repo.

**Keys and tokens**

- Keep the App's private key in a key store that can sign but not reveal it. GitHub recommends this.
- Delete other copies of the key after the import, and other keys of the App.
- Install the App only on the repos that it writes to, with only the permissions that it needs.
- Ask for a token for one repo and one permission, even when the App has more.

**Defence in depth**

- Let the cluster check signatures itself. Do not let write access to Git be enough to run code: limit hooks, probes, users and service accounts as well as images.
- Keep the definitions of Argo CD projects out of the repo that the App writes to.
- Keep the two powers apart: the App that deploys should not be the App that reports success.
- Record who approved what in the signed release, and not only in a log.

**Operations**

- Manage trust policies as code, with review.
- Test that the wrong callers are refused, and not only that the right one is accepted. Repeat this on a schedule.
- Alert on uses of the signing key that match no release. Compare the identity that AWS recorded from the token, because the caller chooses the name of its session.
- Pin third-party actions to a full commit.

## 7. Plan

Each step can be undone until the last one.

1. **Close the gaps around it.** Disable repo-level runners. The cluster policy already covers hooks, probes, variables, volumes and service accounts. It still has to refuse images that run as root.
2. **Prove the trust.** Create the role without permissions. Show that `release.yml@stable` can assume it, and that a job written by an application team cannot.
3. **Import the key.** Create a new private key for the App and import it into KMS. Delete the local copy.
4. **Switch.** Let the release get its token through KMS. Keep today's policies in place, so that going back is one change.
5. **Open branches.** Allow releases from any branch to dev and staging.
6. **Clean up.** Remove the App's federation policies and its old keys.

It works when:

- an app without any setup in GitHub App settings or AWS can release
- a branch other than `main` can release to dev and staging
- the test app that attacks the platform is refused when it asks for the role from a job of its own
- it is also refused when it calls another version of the shared workflow
- a repo with the old form of `sub` and one with the new form are both accepted
- a runner that belongs to an app repo cannot be registered, and so cannot take the job
- a release whose reviewers were changed in the app repo is refused
- the cluster refuses each way to run another command that we found

## 8. Risks

| Risk | Answer |
| --- | --- |
| Someone changes `release.yml` on `stable` | Branch rules, review, and few people who may move `stable` |
| A runner of an app team takes the job | Repo-level runners are disabled. AWS cannot check this itself |
| The role is used outside a release | It can only sign for one App, which can write to one repo. AWS records each use |
| AWS is unavailable | Wait, or open `gitops` for a moment with Terraform, and record the release through a pull request. The Terraform state is in AWS too, so this needs the rule changed by hand when S3 is down |
| GitHub changes the format of its claims | Scheduled tests find it. A mismatch refuses access, so it fails safely |
| GitHub App federation becomes flexible enough | Move to it, and remove AWS from this path. The rest stays the same |

## 9. Limits of this paper

- The recommended option is based on documentation. We have not run it yet.
- Whether a self-hosted runner can still take a job meant for GitHub's runners is not settled. We treat it as possible.
- We ran only option 4 ourselves, and the parts around it: signing, approval, Argo CD and the cluster's checks.
- GitHub App federation is one day old in public, and in preview. Its limits may change soon.
- Not finding an API or Terraform support does not prove that none will appear.
- The comparison is for this platform's needs. Cost and effort are estimates, not measurements.

## Terms

| Term | Meaning |
| --- | --- |
| GitHub App | An identity on GitHub with its own permissions, which is not a person |
| GitOps | Describing what should run in Git, and letting a controller apply it |
| Installation token | A short-lived token that a GitHub App uses to act on repos |
| KMS | Key Management Service. Stores keys and uses them on request, without revealing them |
| OIDC | OpenID Connect. A standard for signed tokens that say who, or what, is asking |
| Reusable workflow | A GitHub Actions workflow that other repos can call |

## Sources

**GitHub**

- [Creating a workload federation policy for a GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/creating-a-workload-federation-policy-for-a-github-app)
- [Configuring workload federation for GitHub Apps](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/workload-federation-in-github-apps)
- [Feedback on workload federation for GitHub Apps](https://github.com/orgs/community/discussions/215931)
- [Using OpenID Connect with reusable workflows](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-with-reusable-workflows)
- [OpenID Connect reference](https://docs.github.com/en/actions/reference/security/oidc)
- [Best practices for creating a GitHub App](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)
- [Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)

**AWS and Google Cloud**

- [IAM condition keys, including those for GitHub's OIDC tokens](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_iam-condition-keys.html)
- [Create a role for OpenID Connect federation](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_create_for-idp_oidc.html)
- [Importing key material into AWS KMS](https://docs.aws.amazon.com/kms/latest/developerguide/importing-keys.html)
- [AWS KMS pricing](https://aws.amazon.com/kms/pricing/)
- [Workload Identity Federation with deployment pipelines](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines)

**GitOps tools**

- [Argo CD: automation from CI pipelines](https://argo-cd.readthedocs.io/en/stable/user-guide/ci_automation/)
- [Argo CD: source integrity](https://argo-cd.readthedocs.io/en/stable/user-guide/source-integrity/)
- [Argo CD Image Updater](https://github.com/argoproj-labs/argocd-image-updater)
- [Flux: verification of OCI repositories](https://fluxcd.io/flux/components/source/ocirepositories/#verification)
- [Kargo](https://docs.kargo.io)
- [Octo STS](https://github.com/octo-sts/app), with its [security advisories](https://github.com/octo-sts/app/security/advisories)
