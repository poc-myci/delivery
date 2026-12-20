#!/usr/bin/env bash
# Tests the platform for real, after stable has moved. See "Test it live" in the README.
set -uo pipefail
cd "$(dirname "$0")"
for tool in gh git jq kubectl; do command -v $tool >/dev/null || { echo "$tool is missing"; exit 1; }; done
echo "stable is at $(gh api repos/poc-myci/delivery/commits/stable --jq '.sha[0:7] + " " + (.commit.message | split("\n")[0])')"
{ ./releases.sh && ./hotfix.sh && ./branches.sh && ./stale.sh && ./callers.sh; } > >(sed -u 's/^/releases  /') 2>&1 & # not a pipe, which would hide a failure
releases=$!
./attacks.sh > >(sed -u 's/^/attacks   /') 2>&1 & # not a pipe, which would hide a failure
attacks=$!
result=0
wait $releases || result=1
wait $attacks || result=1
[ $result = 0 ] && echo "All live tests passed." || echo "A live test failed. The repos are left as they are, so look at them before the next run."
exit $result
