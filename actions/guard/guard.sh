# The calling workflow belongs to the app team, so it can start this with any event, from any
# branch and, with a runner of its own, on any machine.
set -euo pipefail

refuse() {
  echo "::error title=Release::$1"
  exit 1
}

[ "$GITHUB_EVENT_NAME" = push ] || refuse "Only a push can release, and this run was started by $GITHUB_EVENT_NAME."
[ -n "$DEFAULT_BRANCH" ] && [ "$GITHUB_REF" = "refs/heads/$DEFAULT_BRANCH" ] || refuse "Only the default branch can release."
[ "$RUNNER_ENVIRONMENT" = github-hosted ] || refuse "Releases run only on machines that GitHub hosts."
[ "$ENVIRONMENTS" != '[]' ] || refuse "This app has no environments in the platform's registry."
