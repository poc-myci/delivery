# The calling workflow belongs to the app team, so it can start this with any event, from any
# branch and, with a runner of its own, on any machine.
set -euo pipefail

refuse() {
  echo "::error title=Release::$1"
  exit 1
}

case $GITHUB_EVENT_NAME in
  push | workflow_dispatch) ;;
  *) refuse "Only a push or a person can release, and this run was started by $GITHUB_EVENT_NAME." ;;
esac
# Any branch may go to dev and staging. The promotion to prod checks where the commit came from.
[[ "$GITHUB_REF" == refs/heads/?* ]] || refuse "Only a branch can release."
[ "$RUNNER_ENVIRONMENT" = github-hosted ] || refuse "Releases run only on machines that GitHub hosts."
[ "$ENVIRONMENTS" != '[]' ] || refuse "This app has no environments in the platform's registry."
