#!/usr/bin/env bash
# Releases a branch of sample-app that nobody merged to dev and staging, and expects prod to refuse it. Run it alone or with run.sh.
set -euo pipefail
. "$(dirname "$0")/sample-app.sh"
B=live-test-branch-$(date +%s)
by_hand() { dispatch $A delivery.yml --ref "$1" -f action="release this branch" -f environment="$2"; } # by_hand BRANCH ENVIRONMENT. Sets RUN

before=$(runs prod)
dir=$(mktemp -d)
git -C "$REPOS/$A" fetch -q origin main
git -C "$REPOS/$A" worktree add -q --detach "$dir/$A" origin/main
echo "$(date -u +%FT%TZ) a branch" > "$dir/$A/live-test.txt"
git -C "$dir/$A" -c commit.gpgsign=false commit -qam "Live test: a branch that nobody merged" # not signed, which only prod asks for
commit=$(git -C "$dir/$A" rev-parse HEAD)
git -C "$dir/$A" push -q origin "HEAD:refs/heads/$B" 2>/dev/null
git -C "$REPOS/$A" worktree remove "$dir/$A"
rmdir "$dir"

by_hand "$B" staging
expect $A "$RUN" success "a branch that nobody merged reaches staging"
for environment in dev staging; do users $environment "$commit" "users in $environment are on the branch"; done
[ "$(kube staging | jq -r '.metadata.annotations["delivery/branch"]')" = "$B" ] || fail "staging does not say which branch runs"
ok "staging says which branch runs"
[ "$(job $A "$RUN" "release / hold-prod")" = skipped ] || fail "the branch got as far as prod"

by_hand "$B" prod
expect $A "$RUN" failure "the branch cannot be released to prod" "release / publish"
[ "$(runs prod)" = "$before" ] || fail "prod changed"

by_hand main staging
expect $A "$RUN" success "a person puts main back in staging"
git -C "$REPOS/$A" fetch -q origin main
users staging "$(git -C "$REPOS/$A" rev-parse origin/main)" "users in staging are on main"
retry gh api -X DELETE "repos/$ORG/$A/git/refs/heads/$B" >/dev/null
