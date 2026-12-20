#!/usr/bin/env bash
# Takes a hotfix of sample-app to prod while main holds work that is not released, and merges it back. Run it alone or with run.sh.
set -euo pipefail
. "$(dirname "$0")/sample-app.sh"
B=release/live-test # the same branch each time, because nobody can delete a release branch

before=$(runs prod)
change $A "Live test: work that is not released yet" 'date -u +%FT%TZ > live-test-main.txt'
run_of $A delivery.yml "$COMMIT"
work=$RUN
until [ "$(view $A "$work" status .status)" = waiting ]; do
  [ "$(view $A "$work" status .status)" != completed ] || fail "the work on main did not get to prod: $(failed_jobs $A "$work"). $(url $A "$work")"
  sleep 5
done
ok "work on main waits for prod"

if ! gh api "repos/$ORG/$A/git/ref/heads/$B" >/dev/null 2>&1; then
  gh api "repos/$ORG/$A/git/refs" -f ref="refs/heads/$B" -f sha="$before" >/dev/null
  run_of $A delivery.yml "$before" $B
  expect $A "$RUN" skipped "a new release branch releases nothing"
fi
change $A "Live test: a hotfix" 'echo "$(date -u +%FT%TZ) a hotfix" > live-test.txt' $B "$before"
hotfix=$COMMIT
run_of $A delivery.yml "$hotfix"
release=$RUN
approve "$release" self
expect $A "$release" failure "a hotfix that its author approves is refused" "release / handoff-prod"
[ "$(runs prod)" = "$before" ] || fail "the hotfix got to prod without a second person"
for environment in dev staging; do users $environment "$hotfix" "in $environment, the hotfix replaced the work on main"; done
gh run rerun -R $ORG/$A --job "$(view $A "$release" jobs '.jobs[] | select(.name == "release / approve-prod") | .databaseId')"
until [ "$(view $A "$release" attempt .attempt)" = 2 ]; do sleep 2; done
approve "$release"
expect $A "$release" success "a hotfix reaches prod with a second person"
users prod "$hotfix" "users in prod are on the hotfix"
git -C "$REPOS/$A" fetch -q origin main "$B"
! git -C "$REPOS/$A" show "$hotfix:live-test-main.txt" 2>/dev/null | grep -qF "$(git -C "$REPOS/$A" show origin/main:live-test-main.txt)" || fail "the hotfix has the work on main"
ok "the hotfix does not have the work on main"

approve "$work"
expect $A "$work" failure "the work on main cannot undo the hotfix" "release / handoff-prod"
users prod "$hotfix" "users in prod are still on the hotfix"

merge $A $B main "Live test: merge the hotfix back" "$hotfix"
run_of $A delivery.yml "$COMMIT"
approve "$RUN"
expect $A "$RUN" success "after the merge back, main reaches prod again"
users prod "$COMMIT" "users in prod are on main"
