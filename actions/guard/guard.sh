# The calling workflow belongs to the app team, so it can start this with any event, from any
# branch and, with a runner of its own, on any machine.
set -euo pipefail

refuse() {
  echo "::error title=Release::$1"
  exit 1
}

[ "$GITHUB_EVENT_NAME" = push ] || refuse "Only a push can release, and this run was started by $GITHUB_EVENT_NAME."
[ -n "$DEFAULT_BRANCH" ] && [[ "$GITHUB_REF" == "refs/heads/$DEFAULT_BRANCH" || "$GITHUB_REF" == refs/heads/release/?* ]] ||
  refuse "Only the default branch and branches that begin with release/ can release."
# Anybody who can write to the repo can make a release branch from any commit. Only what is merged into it was checked.
[ "$CREATED" != true ] || refuse "A new branch releases nothing. Merge a pull request into it."
[ "$RUNNER_ENVIRONMENT" = github-hosted ] || refuse "Releases run only on machines that GitHub hosts."
[ "$ENVIRONMENTS" != '[]' ] || refuse "This app has no environments in the platform's registry."
