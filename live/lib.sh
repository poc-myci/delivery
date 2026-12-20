# Shared by the live tests. They use the real repos and the local clusters, as the person who is signed in to gh.
ORG=poc-myci
REPOS=${REPOS:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)} # the folder with the clones of the repos
STATE=${STATE:-$HOME/.local/state/poc-myci}                        # the folder with a kubeconfig per environment

ok() { echo "ok    $(date +%T) $1"; }
fail() { echo "FAIL  $(date +%T) $1"; exit 1; }
url() { echo "https://github.com/$ORG/$1/actions/runs/$2"; }

# retry COMMAND... - GitHub's API fails now and then, and a live test should not
retry() { local i; for i in 1 2 3 4 5; do "$@" && return; sleep 5; done; return 1; }
view() { retry gh run view "$2" -R "$ORG/$1" --json "$3" --jq "$4"; } # view REPO RUN FIELDS JQ

# change REPO TITLE COMMAND [BASE] [START] - merges what COMMAND changes in a clone into the branch BASE, through a pull
# request. The work starts at the commit START, or else at BASE. Sets COMMIT
change() {
  local repo=$1 title=$2 base=${4:-main} dir branch head
  branch=live-test-$(date +%s)
  dir=$(mktemp -d)
  git -C "$REPOS/$repo" fetch -q origin "$base"
  git -C "$REPOS/$repo" worktree add -q -b "$branch" "$dir/$repo" "${5:-origin/$base}" # a worktree, so that commits are signed as usual
  (
    cd "$dir/$repo"
    eval "$3"
    git add -A
    git commit -qm "$title"
    output=$(git push -q origin "$branch" 2>&1) || { echo "$output"; exit 1; } # GitHub answers with advice on every push
  )
  head=$(git -C "$dir/$repo" rev-parse HEAD)
  git -C "$REPOS/$repo" worktree remove "$dir/$repo"
  git -C "$REPOS/$repo" branch -qD "$branch"
  rmdir "$dir"
  merge "$repo" "$branch" "$base" "$title" "$head"
  retry gh api -X DELETE "repos/$ORG/$repo/git/refs/heads/$branch" >/dev/null
}
# merge REPO BRANCH BASE TITLE HEAD - merges a branch through a pull request, once its checks pass. Sets COMMIT
merge() {
  local repo=$1 branch=$2 title=$4 head=$5 pull
  pull=$(gh pr create -R "$ORG/$repo" --base "$3" --head "$branch" --title "$title" --body "Made by the live tests of \`delivery\`.")
  until [ "$(check "$repo" "$head")" = success ]; do
    [ "$(check "$repo" "$head")" != failure ] || fail "the check of '$title' failed"
    sleep 5
  done
  retry gh pr merge "$pull" --merge --match-head-commit "$head" >/dev/null
  COMMIT=$(retry gh pr view "$pull" --json mergeCommit --jq .mergeCommit.oid)
}
check() { gh api "repos/$ORG/$1/commits/$2/check-runs" --jq '[.check_runs[] | select(.name == "verify / passed") | .conclusion][0] // "waiting"' || true; }

# run_of REPO WORKFLOW COMMIT [BRANCH] [EVENT] - waits for the run that a push, or another event, starts. Sets RUN
run_of() {
  RUN=
  local i
  for i in {1..60}; do
    RUN=$(gh run list -R "$ORG/$1" --workflow "$2" --commit "$3" ${4:+--branch "$4"} --event "${5:-push}" --json databaseId --jq '.[0].databaseId // empty' || true)
    [ -z "$RUN" ] || return 0
    sleep 3
  done
  fail "nothing started $2 in $1"
}

# dispatch REPO WORKFLOW [OPTION...] - starts a workflow by hand. Sets RUN
dispatch() {
  local repo=$1 workflow=$2 last
  shift 2
  last=$(retry newest "$repo" "$workflow")
  gh workflow run "$workflow" -R "$ORG/$repo" "$@" >/dev/null
  until RUN=$(retry newest "$repo" "$workflow") && [ "$RUN" != "$last" ]; do sleep 2; done
}
newest() { gh run list -R "$ORG/$1" --workflow "$2" --event workflow_dispatch --limit 1 --json databaseId --jq '.[0].databaseId // 0'; }

finish() { until [ "$(view "$1" "$2" status .status)" = completed ]; do sleep 5; done; }      # finish REPO RUN
conclusion() { view "$1" "$2" conclusion .conclusion; }                                      # conclusion REPO RUN
job() { view "$1" "$2" jobs ".jobs[] | select(.name == \"$3\") | .conclusion"; }             # job REPO RUN NAME
failed_jobs() { view "$1" "$2" jobs '[.jobs[] | select(.conclusion == "failure") | .name] | join(", ")'; } # failed_jobs REPO RUN

# expect REPO RUN success|failure|cancelled|skipped WHAT [THE JOB THAT HAS TO FAIL]
expect() {
  finish "$1" "$2"
  [ "$(conclusion "$1" "$2")" = "$3" ] || fail "$4: $(conclusion "$1" "$2"), expected $3. $(url "$1" "$2")"
  local i
  for i in {1..10}; do # GitHub may say that a run has ended a moment before it says which jobs failed
    [ -n "${5:-}" ] && [ "$(failed_jobs "$1" "$2")" != "$5" ] || break
    sleep 3
  done
  [ -z "${5:-}" ] || [ "$(failed_jobs "$1" "$2")" = "$5" ] || fail "$4: failed in '$(failed_jobs "$1" "$2")', expected '$5'. $(url "$1" "$2")"
  ok "$4"
}
