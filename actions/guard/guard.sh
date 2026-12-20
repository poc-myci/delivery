# The calling workflow belongs to the app team, so it can start this with any event, from any
# branch and, with a runner of its own, on any machine.
set -euo pipefail

refuse() {
  echo "::error title=Release::$1"
  exit 1
}

protected() { [ -n "$DEFAULT_BRANCH" ] && [[ "$GITHUB_REF" == "refs/heads/$DEFAULT_BRANCH" || "$GITHUB_REF" == refs/heads/release/?* ]]; }

case $GITHUB_EVENT_NAME in
  push)
    protected || refuse "A push releases only the default branch and branches that begin with release/. To try another branch in dev or staging, start the workflow by hand."
    # Anybody who can write to the repo can make a release branch from any commit. Only what is merged into it was checked.
    [ "$CREATED" != true ] || refuse "A new branch releases nothing. Merge a pull request into it."
    ;;
  workflow_dispatch)
    [ "$ACTION" = "release this branch" ] && [[ "$GITHUB_REF" == refs/heads/?* ]] || refuse "By hand, only \"release this branch\" releases something, and only for a branch."
    # The cluster of prod checks this too, with what GitHub signed about the run.
    [ "$UNTIL" = dev ] || [ "$UNTIL" = staging ] || refuse "By hand, a branch goes to dev or staging only. Prod takes what is merged into the default branch or a release/ branch."
    [ "$ENVIRONMENT" != prod ] || refuse "Nothing goes to prod by hand."
    ;;
  *) refuse "Only a push or a person can release, and this run was started by $GITHUB_EVENT_NAME." ;;
esac
[ "$RUNNER_ENVIRONMENT" = github-hosted ] || refuse "Releases run only on machines that GitHub hosts."
[ "$ENVIRONMENTS" != '[]' ] || refuse "This app has no environments in the platform's registry."
