#!/usr/bin/env bash
# Sourced, not run: a Claude App token for a step that has no agent and must push or merge as the
# App, because a push or merge made with the job's own token starts no workflows (CI, Deploy).
# The job's OIDC token is exchanged for it the way the Claude action does it. Used by
# merge-main.sh (ADR-0072) and mutation-merge.sh (ADR-0080); the job needs `id-token: write`.
#
#   claude_app_token          sets CLAUDE_APP_TOKEN, masked in the log; returns 1 without one.
#                             Not in a command substitution: its masks go to stdout, the log.
#   revoke_claude_app_token   revokes CLAUDE_APP_TOKEN, if set (call it from an EXIT trap)
#
# CURL overrides the curl binary and EXCHANGE_URL the exchange endpoint (tests). -q comes first in
# every curl call, so no ~/.curlrc takes part.

CURL=${CURL:-curl}
EXCHANGE_URL=${EXCHANGE_URL:-https://api.anthropic.com/api/github/github-app-token-exchange}

claude_app_token() {
  local oidc
  CLAUDE_APP_TOKEN=
  oidc=$("$CURL" -q -fsS -H "Authorization: bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN:?}" \
    "${ACTIONS_ID_TOKEN_REQUEST_URL:?}&audience=claude-code-github-action" | jq -r '.value // empty')
  echo "::add-mask::$oidc"
  CLAUDE_APP_TOKEN=$("$CURL" -q -fsS -X POST -H "Authorization: Bearer $oidc" "$EXCHANGE_URL" |
    jq -r '.token // .app_token // empty')
  [ -n "$CLAUDE_APP_TOKEN" ] || return 1
  echo "::add-mask::$CLAUDE_APP_TOKEN"
}

revoke_claude_app_token() {
  [ -n "${CLAUDE_APP_TOKEN:-}" ] || return 0
  "$CURL" -q -fsS -o /dev/null -X DELETE -H "Accept: application/vnd.github+json" \
    -H "Authorization: Bearer $CLAUDE_APP_TOKEN" https://api.github.com/installation/token || true
}
