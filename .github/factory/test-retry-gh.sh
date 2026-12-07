#!/usr/bin/env bash
# Checks that retry-gh.sh tries again when GitHub fails, and only then, against a stand-in gh.
# Run from anywhere: .github/factory/test-retry-gh.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

# A stand-in gh that fails the first $FAILS calls with $ERROR, printing an error body on stdout as
# gh api does, then answers. Each call is counted in $work/count.
cat >"$work/gh" <<'GH'
#!/usr/bin/env bash
n=$(( $(cat "$COUNT" 2>/dev/null || echo 0) + 1 ))
echo "$n" >"$COUNT"
if [ "$n" -le "$FAILS" ]; then
  echo '{"message":"error body"}'
  echo "gh: $ERROR" >&2
  exit 1
fi
echo "answer to $*"
GH
chmod +x "$work/gh"

run() { # run <fails> <error>; sets status, out, err and calls
  rm -f "$work/count"
  status=0
  out=$(COUNT="$work/count" FAILS=$1 ERROR=$2 GH_BIN="$work/gh" RETRY_DELAY=0 "$here/retry-gh.sh" api x 2>"$work/err") || status=$?
  err=$(cat "$work/err")
  calls=$(cat "$work/count")
}

run 0 ''
expect "an answer at once exits 0" 0 "$status"
expect "and is printed" "answer to api x" "$out"
expect "and calls gh once" 1 "$calls"

run 1 'Server Error (HTTP 502)'
expect "a 502 then an answer exits 0" 0 "$status"
expect "prints only the answer, not the failed try's error body" "answer to api x" "$out"
expect "calls gh twice" 2 "$calls"
expect_in "warns that it tried again" "$err" "failed (try 1 of 3); trying again"
expect_in "passes the failed try's stderr on" "$err" "HTTP 502"

run 2 'Post "https://api.github.com/graphql": read: connection reset by peer'
expect "a dropped connection is tried again" 0 "$status"
expect "up to the third try" 3 "$calls"

run 5 'Server Error (HTTP 503)'
expect "three failures fail" 1 "$status"
expect "after three tries" 3 "$calls"
expect "with the last try's stdout, as gh would print it" '{"message":"error body"}' "$out"

run 5 'Not Found (HTTP 404)'
expect "a refusal fails at once" 1 "$status"
expect "with one try" 1 "$calls"
expect "and gh's stdout" '{"message":"error body"}' "$out"

run 5 'GraphQL: Could not resolve to an Issue with the number of 9.'
expect "a GraphQL error fails at once" 1 "$calls"

finish "All gh retry checks passed"
