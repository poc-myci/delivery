#!/usr/bin/env bash
# Lets two releases of sample-app wait for prod, and expects GitHub to cancel the older one. Run it alone or with run.sh.
set -euo pipefail
. "$(dirname "$0")/sample-app.sh"
waits() { until [ "$(view $A "$1" status .status)" = waiting ]; do [ "$(view $A "$1" status .status)" != completed ] || fail "the release ended before prod. $(url $A "$1")"; sleep 5; done; }

change $A "Live test: a release that nobody approves" 'echo "$(date -u +%FT%TZ) not approved" > live-test.txt'
run_of $A delivery.yml "$COMMIT"
older=$RUN
waits "$older"
ok "a release waits for prod"

change $A "Live test: a newer release" 'echo "$(date -u +%FT%TZ) newer" > live-test.txt'
newer=$COMMIT
run_of $A delivery.yml "$newer"
waits "$RUN"
expect $A "$older" cancelled "the newer release cancels the older one, so that nobody approves it"

approve "$RUN"
expect $A "$RUN" success "the newer release reaches prod"
users prod "$newer" "users in prod are on it"
