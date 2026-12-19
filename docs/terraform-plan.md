# Plan: manage the GitHub setup with Terraform

The rules, environments and settings around this platform were made by hand. This plan moves them into Terraform, so that they are reviewed like code, can be repeated for a new app, and are checked for manual changes.

**The idea:** [`apps/apps.yaml`](../apps/apps.yaml) stays the only list of apps. Terraform reads it and sets up each app's repo. Adding an app becomes one reviewed change.

**Status (19 December 2026):** steps 0 and 1 are done, and so are the rules and environments of step 2. Of step 3, the Terraform part is done: `second-app` was added through the registry. Its first release failed, because the author of its first commit has no GitHub account. After that is solved, it also needs the trust policy that is made by hand. The code is in [`github-config`](https://github.com/poc-myci/github-config), and a plan reports no changes. The organization's settings are still made by hand, because they need the `admin:org` scope.

## What goes where

| Setting | Managed by |
| --- | --- |
| Branch rules of all repos | Terraform |
| Staging and prod environments, with reviewers from `apps.yaml` | Terraform |
| The repos `delivery`, `clusters` and `gitops` themselves | Terraform, protected against deletion |
| App repos themselves | Their teams. Terraform looks them up and sets rules on them, so it can never delete one |
| Workflow files in app repos | Terraform creates them once. Later changes go through pull requests |
| Org defaults: allowed actions, token permissions, who can create repos | Terraform |
| Execution protections, and the ban on runners registered by single repos | A script that calls GitHub's API, until the provider [supports them](https://github.com/integrations/terraform-provider-github/issues/3683) |
| The GitHub App, its trust policies, public packages, required two-factor sign-in | By hand, with a [checklist](#by-hand) |
| `policy/`, `src/`, `actions/`, workflows | This repo, released through `stable` |
| Cluster policy | The repo [`clusters`](https://github.com/poc-myci/clusters), later GitOps |

## Where the code lives

In a new public repo, `poc-myci/github-config`. Whoever controls it can remove every safeguard, so it needs stricter access than this repo. It has to be public because a free organization has no rulesets for private repos. It therefore holds no secrets, and Terraform manages none.

```
github-config/
  versions.tf      provider and Terraform versions
  registry.tf      reads apps/apps.yaml from delivery@stable
  apps.tf          for each app: environments, branch rule, workflow files
  platform.tf      the repos delivery, gitops and github-config, with their rules
  org.tf           organization settings
  imports.tf       adopts what exists. Deleted after the first apply
  scripts/org.sh   settings that the provider lacks. Can check or apply
  tests/           terraform test, with a mocked provider
  .github/workflows/{check,apply,drift}.yml
```

## Steps

### 0. Prepare

- [x] Add a job `passed` to `verify.yml`. It always runs, and fails unless every other job succeeded. GitHub counts a skipped job as passed, so each rule had to list every job, including the app's own checks.
- [x] Move `stable` forward, and confirm that a failed check makes `verify / passed` fail.
- [x] Require only `verify / passed` in the app repos, and `unit` and `self-test / passed` for `stable`. The rule for `stable` named only `self-test / smoke`, which is skipped and so counts as passed when an earlier job fails.
- [ ] Give the local GitHub login the `admin:org` scope, for organization settings: `gh auth refresh -h github.com -s admin:org`. Remove it after step 4.

*Done when* renaming a check in an app's `delivery.yaml` needs no change to any rule.

### 1. Adopt what exists

- [x] Create `github-config` with `versions.tf`, `registry.tf`, `apps.tf`, `platform.tf` and `imports.tf`.
- [x] Import the rulesets and environments below, and the repos `delivery` and `gitops`.
- [x] Set `prevent_destroy` on the repos, and `archive_on_destroy` as a second safeguard.
- [x] Run `plan`. Explain every difference, and fix the code until only intended changes remain.
- [x] Apply by hand, with the state in a local file outside the repo. Delete `imports.tf`.

| Import | ID |
| --- | --- |
| `delivery`, ruleset `main` | `delivery:29981484` |
| `delivery`, ruleset `stable` | `delivery:29981639` |
| `sample-app`, ruleset `main` | `sample-app:29983787` |
| `hostile-app`, ruleset `main` | `hostile-app:29983788` |
| Environments | `sample-app:staging`, `sample-app:prod`, `hostile-app:staging`, `hostile-app:prod` |

*Done when* a second `plan` reports no changes.

### 2. Close the gaps

One pull request each, so that each can be reverted alone.

- [x] **`gitops`, branch `main`:** it had no rule. Block deletion and force pushes, and require a pull request for everyone except the app `poc-myci-promoter` (App ID 6298382). Rollbacks then go through a pull request too.
- [x] **`delivery`, branch `main`:** require a pull request and passing CI.
- [x] **`github-config`, branch `main`:** the same.
- [x] **Environments:** set `can_admins_bypass = false`.
- [ ] **Organization:** read-only workflow tokens by default, and only the actions that the platform uses. First check that Dependabot and `hostile-app`'s attacks still run.
- [ ] **`scripts/org.sh`:** forbid runners registered by single repos. Add execution protections if the free plan offers them.

Leave `sha_pinning_required` off. It also applies to reusable workflows, so it would block app repos from calling `release.yml@stable`.

*Done when* a direct push to `gitops` by a person is refused, and a release still reaches dev.

### 3. Add an app through the registry

- [x] Create each new app's workflow files before its branch rule, with `depends_on`. After that, the rule blocks direct pushes, Terraform's included. Set `ignore_changes` on their content.
- [x] Refuse an app whose repo ID differs from the one in `apps.yaml`. The core configuration does this already.
- [ ] Test with a third app repo: create it, add it to `apps.yaml`, move `stable`, apply.
- [x] Write the onboarding steps in the README, including the parts done by hand.

*Done when* the third app ships to dev, and its only manual steps were the ones in the [checklist](#by-hand).

### 4. Run it from GitHub Actions

- [ ] Move the state to a remote backend with locking that accepts GitHub's OIDC tokens. See [decisions](#decisions-to-make).
- [ ] Create a second GitHub App, `poc-myci-config`, with only the permissions that the plan needs. Its trust policy names `apply.yml` on `main` of `github-config`, so there is no stored key. `create-github-app-token` gets a token, and the provider reads it from `GITHUB_TOKEN`.
- [ ] `check.yml`, on pull requests: format, validate and test. It gets no credentials. It exists since step 2, without the tests.
- [ ] `apply.yml`, on `main`: plan, wait for approval in an environment, then apply exactly the plan that was approved.
- [ ] `drift.yml`, every day: plan, run `scripts/org.sh` in check mode, and open an issue when anything differs. It also catches changes to `apps.yaml` that have not been applied. It needs a trust policy of its own.

*Done when* removing a reviewer by hand opens an issue within a day, and an apply restores the reviewer.

### 5. With a paid plan

- [ ] Replace the rule in each app repo with one organization ruleset. Repo administrators can edit today's rules, but not an organization's.
- [ ] Make `verify.yml` a required workflow in that ruleset, and remove `verify.yml` from app repos. This needs Enterprise Cloud.
- [ ] Block changes to `.github/workflows` with a push rule.

## By hand

Once for the organization:

- Create each GitHub App and install it on the repos that it needs.
- Require two-factor sign-in.

For each app:

- Add a trust policy to `poc-myci-promoter`: the app's repo, `.github/workflows/delivery.yml`, branch `main`, and a `job_workflow_ref` claim for `release.yml@stable`. An App can have 10 policies, which limits the number of apps until GitHub raises it.
- Make the package public after its first release, so that the cluster can read it without a credential. This cannot be undone.

## Risks

| Risk | Answer |
| --- | --- |
| A mistake deletes a repo | Terraform owns only the platform's repos, with `prevent_destroy`. App repos are looked up, not owned |
| An app dropped from `apps.yaml` loses its rules at the next apply | The plan shows it, and someone has to approve it |
| A bad rule locks everyone out | Organization owners can still edit rulesets. Keep one owner account outside the automation |
| The platform team approves its own change | A second person has to review `github-config`. With one member, this stays open |
| The state or a plan leaks | They hold settings and no secrets. Keep it so: never manage a secret or a key here |
| `apps.yaml` breaks Terraform | It is read from `stable`, which accepts only commits that passed CI |

## Decisions to make

| Decision | Suggestion |
| --- | --- |
| Where the state lives, from step 4 | A storage bucket in the cloud you use already, reached through OIDC. Until then, a local file |
| Whether to continue after step 3 | Steps 0 to 3 prove the idea. Step 4 is worth it once more than one person changes the setup |

## Core configuration

This is where step 1 started. The current code is in [`github-config`](https://github.com/poc-myci/github-config).

```terraform
data "github_repository_file" "registry" {
  repository = "delivery"
  branch     = "stable"
  file       = "apps/apps.yaml"
}

locals {
  registry = yamldecode(data.github_repository_file.registry.content).apps
  apps     = { for a in local.registry : a.app => a if length(a.environments) > 0 }
  protected = merge([for name, a in local.apps : {
    for env in a.environments : "${name}:${env}" => { app = name, environment = env, approvers = a.approvers } if env != "dev"
  }]...)
}

data "github_repository" "app" {
  for_each = local.apps
  name     = split("/", each.value.repo)[1]
  lifecycle {
    postcondition {
      condition     = self.repo_id == each.value.repositoryId
      error_message = "The repo ${each.value.repo} is not the one in the registry."
    }
  }
}

data "github_user" "approver" {
  for_each = toset(flatten([for a in local.apps : a.approvers]))
  username = each.value
}

resource "github_repository_environment" "protected" {
  for_each            = local.protected
  repository          = data.github_repository.app[each.value.app].name
  environment         = each.value.environment
  prevent_self_review = false # the platform checks this itself, and is tested on it
  can_admins_bypass   = true  # false from step 2
  reviewers { users = [for login in each.value.approvers : data.github_user.approver[login].id] }
}

resource "github_repository_ruleset" "app_main" {
  for_each    = local.apps
  repository  = data.github_repository.app[each.key].name
  name        = "main"
  target      = "branch"
  enforcement = "active"
  conditions {
    ref_name {
      include = ["refs/heads/main"]
      exclude = []
    }
  }
  rules {
    pull_request { required_approving_review_count = 0 } # 1 once there is a second member
    required_status_checks {
      required_check {
        context        = "verify / passed"
        integration_id = 15368 # GitHub Actions
      }
    }
  }
}
```
