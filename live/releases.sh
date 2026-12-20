#!/usr/bin/env bash
# Takes sample-app through a release, a release that fails its tests, a rollback, and a release that the hold refuses.
# It ends with a good release in every environment. Run it alone or with run.sh.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
A=sample-app

kube() { KUBECONFIG=$STATE/$1.kubeconfig kubectl get rollouts.argoproj.io "$A" -n "$A-$1" -o json; }
runs() { kube "$1" | jq -r '.metadata.annotations["delivery/commit"]'; }
# users ENVIRONMENT COMMIT WHAT - the cluster runs COMMIT, and sends the users to it
users() {
  local i
  for i in {1..60}; do
    kube "$1" | jq -e --arg commit "$2" '.metadata.annotations["delivery/commit"] == $commit and .status.phase == "Healthy"
      and .status.blueGreen.activeSelector == .status.currentPodHash' >/dev/null && { ok "$3"; return; }
    sleep 3
  done
  fail "$3: $1 does not run ${2:0:7}"
}

# approve RUN - waits until prod asks, and then approves with the token in APPROVER_TOKEN_FILE. Without one, a person does
approve() {
  local run=$1 environment
  until [ "$(view $A "$run" status .status)" = waiting ]; do
    [ "$(view $A "$run" status .status)" != completed ] || fail "the release ended before prod: $(failed_jobs $A "$run"). $(url $A "$run")"
    sleep 5
  done
  [ "$(job $A "$run" "release / prove-staging")" = success ] || fail "prod asked for an approval before staging worked"
  if [ -z "${APPROVER_TOKEN_FILE:-}" ]; then echo "      Waiting for an approver who did not write the change: $(url $A "$run")"; return; fi
  environment=$(gh api "repos/$ORG/$A/actions/runs/$run/pending_deployments" --jq '.[] | select(.environment.name == "prod") | .environment.id')
  GH_TOKEN=$(tr -d ' \r\n' <"$APPROVER_TOKEN_FILE") gh api -X POST "repos/$ORG/$A/actions/runs/$run/pending_deployments" \
    -F "environment_ids[]=$environment" -f state=approved -f comment="${APPROVER_COMMENT:-Approved by the live tests}" >/dev/null
}

for environment in dev staging prod; do
  kube "$environment" | jq -e '.status.phase == "Healthy"' >/dev/null || fail "$A is not healthy in $environment. Start its cluster first"
done
[ -z "$(gh api "repos/$ORG/gitops/git/trees/main?recursive=1" --jq ".tree[].path | select(test(\"^holds/.*/$A.yaml\$\"))")" ] || fail "$A is on hold already"
[ "$(gh run list -R $ORG/$A --workflow delivery.yml --json status --jq '[.[] | select(.status != "completed")] | length')" = 0 ] || fail "$A is being released already"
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

dispatch $A delivery.yml -f action="allow releases again" -f environment=prod
expect $A "$RUN" success "an approver allows releases again"
gh run rerun "$release" -R $ORG/$A --failed
until [ "$(view $A "$release" attempt .attempt)" = 2 ]; do sleep 2; done
approve "$release"
expect $A "$release" success "the same release then reaches prod"
users prod "$fix" "users in prod are on the fix"
