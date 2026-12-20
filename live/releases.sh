#!/usr/bin/env bash
# Takes sample-app through a release, a release that fails its tests, a rollback, and a release that the hold refuses.
# It ends with a good release in every environment. Run it alone or with run.sh.
set -euo pipefail
. "$(dirname "$0")/sample-app.sh"

before=$(runs prod)

change $A "Live test: a good release" 'echo "$(date -u +%FT%TZ) a good release" > live-test.txt'
good=$COMMIT
run_of $A delivery.yml "$good"
approve "$RUN"
expect $A "$RUN" success "a good release reaches prod"
for environment in dev staging prod; do users $environment "$good" "users in $environment are on it"; done

change $A "Live test: a release that fails its tests" 'sed -i "s/Hello, Test/Goodbye, Test/" delivery.yaml; ! git diff --quiet'
run_of $A delivery.yml "$COMMIT"
expect $A "$RUN" failure "a release that fails its tests stops in dev" "release / prove-dev"
users dev "$good" "dev is back on the good release"
[ "$(runs staging) $(runs prod)" = "$good $good" ] || fail "the bad release got past dev"

dispatch $A delivery.yml -f action="roll back" -f environment=prod
expect $A "$RUN" success "an approver rolls prod back"
users prod "$before" "users in prod are on the release before"

change $A "Live test: the fix" 'sed -i "s/Goodbye, Test/Hello, Test/" delivery.yaml; echo "$(date -u +%FT%TZ) the fix" > live-test.txt'
fix=$COMMIT
run_of $A delivery.yml "$fix"
release=$RUN
expect $A "$release" failure "the hold stops the next release before anybody approves it" "release / hold-prod"
[ "$(runs prod)" = "$before" ] || fail "the release got past the hold"

dispatch $A delivery.yml -f action="allow releases again" -f environment=prod -f commit="$fix"
expect $A "$RUN" success "an approver names the fix, and allows releases again"
gh run rerun "$release" -R $ORG/$A --failed
until [ "$(view $A "$release" attempt .attempt)" = 2 ]; do sleep 2; done
approve "$release"
expect $A "$release" success "the same release then reaches prod"
users prod "$fix" "users in prod are on the fix"
