#!/usr/bin/env bash
# The App's private key is in AWS KMS, which signs with it but never shows it. AWS lets only a job that release.yml on
# stable defines use the key, in any repo of the organization. The Terraform is in github-config/aws.
set -euo pipefail
ROLE=arn:aws:iam::035262716141:role/poc-myci-promoter
KEY=alias/poc-myci-promoter
APP=Iv23limvoMuyMQyl3F0l # the client ID of poc-myci-promoter
REPO=poc-myci/gitops
export AWS_REGION=eu-west-2

fail() { echo "::error title=Token::$1"; exit 1; }
secret() { echo "::add-mask::$1"; }
base64url() { base64 -w0 | tr '+/' '-_' | tr -d '='; }
api() { curl -sS --fail-with-body --retry 3 --max-time 30 -H "Authorization: Bearer $jwt" -H 'Accept: application/vnd.github+json' "$@"; }

identity=$(curl -sS --fail --retry 3 --max-time 30 -H "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com" | jq -er .value) ||
  fail "GitHub gave this job no identity. Its workflow needs the permission id-token: write."
secret "$identity"
session=$(aws sts assume-role-with-web-identity --role-arn "$ROLE" --role-session-name "${GITHUB_REPOSITORY_ID}-${GITHUB_RUN_ID}" \
  --duration-seconds 900 --web-identity-token "$identity" --output json) ||
  fail "AWS did not accept the identity of this job. Only release.yml on stable may sign."
AWS_ACCESS_KEY_ID=$(jq -er .Credentials.AccessKeyId <<<"$session")
AWS_SECRET_ACCESS_KEY=$(jq -er .Credentials.SecretAccessKey <<<"$session")
AWS_SESSION_TOKEN=$(jq -er .Credentials.SessionToken <<<"$session")
secret "$AWS_SECRET_ACCESS_KEY"; secret "$AWS_SESSION_TOKEN"
export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN

now=$(date +%s)
unsigned=$(printf '{"alg":"RS256","typ":"JWT"}' | base64url).$(jq -cnj --arg app "$APP" --argjson now "$now" '{iss: $app, iat: ($now - 60), exp: ($now + 300)}' | base64url)
signature=$(aws kms sign --key-id "$KEY" --signing-algorithm RSASSA_PKCS1_V1_5_SHA_256 --message-type RAW \
  --cli-binary-format raw-in-base64-out --message "$unsigned" --query Signature --output text) || fail "AWS KMS did not sign."
jwt=$unsigned.$(base64 -d <<<"$signature" | base64url)
secret "$jwt"

installation=$(api "$GITHUB_API_URL/repos/$REPO/installation" | jq -er .id) || fail "GitHub did not accept the App's signature."
token=$(api -X POST "$GITHUB_API_URL/app/installations/$installation/access_tokens" \
  -d "$(jq -cn --arg repo "${REPO#*/}" '{repositories: [$repo], permissions: {contents: "write"}}')" | jq -er .token) || fail "GitHub gave the App no token."
secret "$token"
echo "token=$token" >> "$GITHUB_OUTPUT"
