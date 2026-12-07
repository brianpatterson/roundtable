#!/usr/bin/env bash
# Runs gh, and runs it again when GitHub failed rather than refused: a 5xx (a 502 lost Retro run
# 47718893488, the gather step of Spec #541) or a dropped connection. Up to three tries, a pause
# between them. A refusal (a 4xx, a GraphQL error) fails at once, as gh would: it won't change.
#
#   retry-gh.sh <gh arguments…>
#
# Only for reads: a write GitHub answers with a 502 may still have happened, and doing it again
# could do it twice. A script whose gh calls are all reads sets GH to this script, keeping the gh it
# would have run in GH_BIN:
#
#   GH_BIN=${GH:-gh} GH=$here/retry-gh.sh
#
# stdout is kept until gh exits and printed only for the last try, so a failed try's error body
# (gh api prints one) never mixes into the answer. Each try's stderr is passed on.
# Env: GH_BIN (the gh to run, default gh), RETRY_DELAY (seconds between tries, default 5; tests).
set -euo pipefail

bin=${GH_BIN:-gh}
tries=3
out=$(mktemp)
err=$(mktemp)
trap 'rm -f "$out" "$err"' EXIT

for try in $(seq "$tries"); do
  status=0
  "$bin" "$@" >"$out" 2>"$err" || status=$?
  cat "$err" >&2
  if [ "$status" = 0 ] || [ "$try" = "$tries" ] ||
    ! grep -Eqi 'HTTP 5[0-9]{2}|connection reset|connection refused|i/o timeout|timed out|unexpected EOF|TLS handshake' "$err"; then
    cat "$out"
    exit "$status"
  fi
  echo "::warning::gh $1 failed (try $try of $tries); trying again." >&2
  sleep "${RETRY_DELAY:-5}"
done
