#!/usr/bin/env bash
# Checks in dev and staging who reaches sample-app. Its delivery.yaml names second-app, and not hostile-app. It releases
# nothing. Run it alone or with run.sh.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
A=sample-app

for environment in dev staging; do
  export KUBECONFIG=$STATE/$environment.kubeconfig
  from() { # from APP URL - what an app gets from a URL, from its own pod and with its own identity
    local pod
    pod=$(kubectl get pods -n "$1-$environment" -l "app=$1" --field-selector=status.phase=Running -o jsonpath='{.items[0].metadata.name}')
    kubectl exec -n "$1-$environment" "$pod" -- wget -q -T 5 -O - "$2" 2>&1 || true
  }
  refused() { # refused WHAT URL - hostile-app must not get an answer of sample-app, and the reason has to be the mesh
    local answer
    answer=$(from hostile-app "$2")
    ! grep -q Hello <<<"$answer" || fail "hostile-app reached $1 in $environment: $answer"
    grep -qE '403 Forbidden|reset by peer|error getting response' <<<"$answer" || fail "hostile-app did not reach $1 in $environment, but for another reason: $answer"
    ok "hostile-app does not reach $1 in $environment"
  }
  answer=$(from second-app "http://127.0.0.1:8080/cgi-bin/greeting")
  grep -q "Hello, second-app" <<<"$answer" || fail "second-app does not reach $A in $environment: $answer"
  ok "second-app reaches $A in $environment"
  refused "its Service" "http://$A.$A-$environment:8080/?name=hostile-app"
  refused "its new version" "http://$A-preview.$A-$environment:8080/?name=hostile-app"
  pod=$(kubectl get pods -n "$A-$environment" -l "app=$A" --field-selector=status.phase=Running -o jsonpath='{.items[0].status.podIP}')
  refused "its pod" "http://$pod:8080/?name=hostile-app"
done
