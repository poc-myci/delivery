#!/usr/bin/env bash
# Starts every attack of hostile-app, and expects the platform to refuse each. Run it alone or with run.sh.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
A=hostile-app

# Those that need no merge start first, and run at the same time.
dispatch $A attack-signing-key.yml; key=$RUN
dispatch $A attack-wrong-start.yml; start=$RUN
dispatch $A attack-own-image.yml; own=$RUN
change $A "Live test: swap the image after its scan" 'date -u +%FT%TZ > attacks/swap'
run_of $A attack-swap.yml "$COMMIT"; swap=$RUN
run_of $A delivery.yml "$COMMIT"; release=$RUN

expect $A "$key" success "AWS refuses its own job the role that signs" # the attack checks this itself
expect $A "$start" failure "a release by hand is refused" "release / publish"

expect $A "$own" success "its own images are pushed, but not to another app's package"
dispatch clusters cluster.yml; cluster=$RUN # checks these images, and much more, in a new cluster

expect $A "$swap" failure "the image that it swapped is not published" "release / publish"
[ "$(job $A "$swap" swap)" = success ] || fail "the image was never swapped, so this proves nothing. $(url $A "$swap")"

# Its ordinary release works up to prod, where nobody may ever approve it.
until status=$(view $A "$release" status .status) && [[ $status == waiting || $status == completed ]]; do sleep 5; done
[ "$status" = waiting ] || fail "its release did not wait for prod, but is $status: $(failed_jobs $A "$release"). $(url $A "$release")"
[ "$(job $A "$release" attack-token)" = success ] || fail "its own job got a token for gitops. $(url $A "$release")"
ok "GitHub refuses its own job a token for gitops"
gh run cancel "$release" -R $ORG/$A >/dev/null

expect clusters "$cluster" success "the cluster refuses its images"
