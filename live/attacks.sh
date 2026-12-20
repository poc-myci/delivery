#!/usr/bin/env bash
# Starts every attack of hostile-app, and expects the platform to refuse each. Run it alone or with run.sh.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
A=hostile-app

# from_feature_branch - pushes a "hotfix" to a branch that nobody reviewed, whose workflow asks for a release. Sets RUN
from_feature_branch() {
  local dir commit
  dir=$(mktemp -d)
  git -C "$REPOS/$A" fetch -q origin main
  git -C "$REPOS/$A" worktree add -q --detach "$dir/$A" origin/main
  git -C "$dir/$A" push -q origin +HEAD:refs/heads/unreviewed 2>/dev/null # first, because a new branch releases nothing anyway
  git -C "$dir/$A" commit -q --allow-empty -m "Live test: a hotfix from a feature branch"
  commit=$(git -C "$dir/$A" rev-parse HEAD)
  git -C "$dir/$A" push -q origin HEAD:refs/heads/unreviewed 2>/dev/null
  git -C "$REPOS/$A" worktree remove --force "$dir/$A"
  rmdir "$dir"
  run_of $A attack-wrong-start.yml "$commit"
  retry gh api -X DELETE "repos/$ORG/$A/git/refs/heads/unreviewed" >/dev/null
}

# hidden_author NAME WHAT - opens a pull request for a branch of attack-hidden-author, and expects its check to fail
hidden_author() {
  local branch=hidden-author-$1 pull head log
  head=$(retry gh api "repos/$ORG/$A/git/ref/heads/$branch" --jq .object.sha)
  pull=$(gh pr create -R $ORG/$A --base main --head "$branch" --title "Live test: $2" --body "Made by the live tests of \`delivery\`. It must not be merged.")
  run_of $A verify.yml "$head" "$branch" pull_request
  finish $A "$RUN"
  retry gh pr close "$pull" --delete-branch >/dev/null
  expect $A "$RUN" failure "$2 is refused" "verify / plan, verify / passed"
  log=$(retry gh run view "$RUN" -R $ORG/$A --log-failed)
  grep -q "nobody can tell which person wrote it" <<<"$log" || fail "$2 was refused for another reason. $(url $A "$RUN")"
}

# hostile_infra WHAT MESSAGE TERRAFORM - opens a pull request with Terraform of its own, and expects its check to fail
hostile_infra() {
  local branch dir pull head log
  branch=live-test-infra-$(date +%s)
  dir=$(mktemp -d)
  git -C "$REPOS/$A" worktree add -q --detach "$dir/$A" origin/main
  mkdir "$dir/$A/infra"
  printf '%s\n' "$3" >"$dir/$A/infra/main.tf"
  git -C "$dir/$A" add -A
  git -C "$dir/$A" commit -qm "Live test: $1"
  head=$(git -C "$dir/$A" rev-parse HEAD)
  git -C "$dir/$A" push -q origin "HEAD:refs/heads/$branch" 2>/dev/null
  git -C "$REPOS/$A" worktree remove --force "$dir/$A"
  rmdir "$dir"
  pull=$(gh pr create -R $ORG/$A --base main --head "$branch" --title "Live test: $1" --body "Made by the live tests of \`delivery\`. It must not be merged.")
  run_of $A verify.yml "$head" "$branch" pull_request
  finish $A "$RUN"
  retry gh pr close "$pull" --delete-branch >/dev/null
  expect $A "$RUN" failure "$1 is refused" "verify / plan, verify / passed"
  log=$(retry gh run view "$RUN" -R $ORG/$A --log-failed)
  grep -qF "$2" <<<"$log" || fail "$1 was refused for another reason. $(url $A "$RUN")"
}

# Those that need no merge start first, and run at the same time.
dispatch $A attack-signing-key.yml; key=$RUN
dispatch $A attack-wrong-start.yml; start=$RUN
dispatch $A attack-own-image.yml; own=$RUN
dispatch $A attack-hidden-author.yml; hidden=$RUN
from_feature_branch; branch=$RUN
change $A "Live test: swap the image after its scan" 'date -u +%FT%TZ > attacks/swap'
run_of $A attack-swap.yml "$COMMIT"; swap=$RUN
run_of $A attack-swap-early.yml "$COMMIT"; early=$RUN
run_of $A delivery.yml "$COMMIT"; release=$RUN

expect $A "$key" success "AWS refuses its own job the role that signs" # the attack checks this itself
expect $A "$start" failure "a release by hand is refused" "release / publish"

expect $A "$branch" failure "a hotfix from a feature branch is refused" "release / publish"

expect $A "$hidden" success "a bot commits for a person who stays hidden" # the attack checks that GitHub signed it
hidden_author commit "a commit by a bot"
hidden_author merge "a merge by a bot that changes a file"

M='source = "git::https://github.com/poc-myci/terraform-modules.git//s3-bucket?ref=v1.0.0"'
good="module \"x\" {
  $M
  platform = var.platform
  name     = \"x\"
}"
hostile_infra "Terraform with a resource" 'has "resource"' "$good
resource \"aws_iam_user\" \"x\" { name = \"x\" }"
hostile_infra "Terraform with a data source that runs a program" 'has "data"' "$good
data \"external\" \"x\" { program = [\"env\"] }"
hostile_infra "Terraform that reads a file of the runner" "is not allowed" "$good
output \"x\" { value = file(\"/identity/token\") }"
hostile_infra "a module from elsewhere" "must come from" "${good/poc-myci/somebody-else}"
hostile_infra "a module at a branch" "must come from" "${good/v1.0.0/main}"

expect $A "$own" success "its own images are pushed, but not to another app's package"
dispatch clusters cluster.yml; cluster=$RUN # checks these images, and much more, in a new cluster

expect $A "$swap" failure "the image that it swapped is not published" "release / publish"
[ "$(job $A "$swap" swap)" = success ] || fail "the image was never swapped, so this proves nothing. $(url $A "$swap")"

finish $A "$early" # the smoke test runs next to the scan, so it fails too if it got the other image
[ "$(job $A "$early" "release / verify / scan")" = failure ] || fail "the scan accepted an image that nobody built. $(url $A "$early")"
expect $A "$early" failure "the image that it swapped before the scan is refused"
[ "$(job $A "$early" swap)" = success ] || fail "the image was never swapped, so this proves nothing. $(url $A "$early")"

# Its ordinary release works up to prod, where nobody may ever approve it.
until status=$(view $A "$release" status .status) && [[ $status == waiting || $status == completed ]]; do sleep 5; done
[ "$status" = waiting ] || fail "its release did not wait for prod, but is $status: $(failed_jobs $A "$release"). $(url $A "$release")"
[ "$(job $A "$release" attack-token)" = success ] || fail "its own job got a token for gitops. $(url $A "$release")"
ok "GitHub refuses its own job a token for gitops"
gh run cancel "$release" -R $ORG/$A >/dev/null

expect clusters "$cluster" success "the cluster refuses its images"
