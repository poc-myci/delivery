# Shared by the live tests of sample-app, which cannot run at the same time.
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
A=sample-app

kube() { KUBECONFIG=$STATE/$1.kubeconfig kubectl get rollouts.argoproj.io "$A" -n "$A-$1" -o json; }
runs() { kube "$1" | jq -r '.metadata.annotations["delivery/commit"]'; }
# users ENVIRONMENT COMMIT WHAT - the cluster runs COMMIT, and sends the users to it
users() {
  local i
  for i in {1..60}; do
    kube "$1" | jq -e --arg commit "$2" '.metadata.annotations["delivery/commit"] == $commit and .status.phase == "Healthy"
      and .status.stableRS == .status.currentPodHash' >/dev/null && { ok "$3"; return; }
    sleep 3
  done
  fail "$3: $1 does not run ${2:0:7}"
}

# approve RUN [self] - waits until prod asks, and then approves with the token in APPROVER_TOKEN_FILE. Without one, a person
# does. With "self", whoever runs this approves their own change, which must not count
approve() {
  local run=$1 environment token
  until [ "$(view $A "$run" status .status)" = waiting ]; do
    [ "$(view $A "$run" status .status)" != completed ] || fail "the release ended before prod: $(failed_jobs $A "$run"). $(url $A "$run")"
    sleep 5
  done
  [ "$(job $A "$run" "release / prove-staging")" = success ] || fail "prod asked for an approval before staging worked"
  if [ "${2:-}" = self ]; then token=$(gh auth token)
  elif [ -n "${APPROVER_TOKEN_FILE:-}" ]; then token=$(tr -d ' \r\n' <"$APPROVER_TOKEN_FILE")
  else echo "      Waiting for an approver who did not write the change: $(url $A "$run")"; return; fi
  environment=$(gh api "repos/$ORG/$A/actions/runs/$run/pending_deployments" --jq '.[] | select(.environment.name == "prod") | .environment.id')
  GH_TOKEN=$token gh api -X POST "repos/$ORG/$A/actions/runs/$run/pending_deployments" \
    -F "environment_ids[]=$environment" -f state=approved -f comment="${APPROVER_COMMENT:-Approved by the live tests}" >/dev/null
}

for environment in dev staging prod; do
  kube "$environment" | jq -e '.status.phase == "Healthy"' >/dev/null || fail "$A is not healthy in $environment. Start its cluster first"
done
if gh api "repos/$ORG/gitops/contents/holds/prod/$A.yaml" -H 'Accept: application/vnd.github.raw' 2>/dev/null | grep -q '^bad:' &&
  ! gh api "repos/$ORG/gitops/contents/holds/prod/$A.yaml" -H 'Accept: application/vnd.github.raw' | grep -q '^fix:'; then fail "prod holds releases of $A, and nobody has named the fix yet"; fi
[ "$(gh run list -R $ORG/$A --workflow delivery.yml --json status --jq '[.[] | select(.status != "completed")] | length')" = 0 ] || fail "$A is being released already"

# start_users ENVIRONMENT - keeps asking for the page through the ingress gateway, as a browser would
start_users() {
  answers=$(mktemp)
  KUBECONFIG=$STATE/$1.kubeconfig kubectl port-forward -n ingress service/ingress-istio 18443:443 >/dev/null 2>&1 &
  forward=$!
  while :; do
    curl -sk -m 5 -o /dev/null -w '%{http_code}\n' --resolve "$A.$1.localhost:18443:127.0.0.1" "https://$A.$1.localhost:18443/" >>"$answers" || true
    sleep 0.2
  done &
  asking=$!
  trap 'kill $forward $asking 2>/dev/null' EXIT
}
# stop_users - sets good_answers and bad_answers
stop_users() {
  kill $forward $asking 2>/dev/null || true
  good_answers=$(grep -c '^200' "$answers" || true) bad_answers=$(grep -c '^5' "$answers" || true)
}
