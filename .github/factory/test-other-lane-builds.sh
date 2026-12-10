#!/usr/bin/env bash
# Checks which tickets other-lane-builds.sh names as built beside this one: only one whose build run
# overlapped this run and that is in the other lane (ADR-0080), or, in the nightly lane, any other
# Mutation ticket (ADR-0123), so the build job's check stops taking their pull requests for its own
# agent's (#486 and #492 flagged each other, then #647 and #648). Run from anywhere:
# .github/factory/test-other-lane-builds.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

fake_gh <<'ROUTES'
  "run list -R o/r --workflow factory.yml --event workflow_dispatch"*) answer runs.json ;;
ROUTES

# A stand-in dispatch.sh: the nightly lane's tickets are listed in $work/nightly, one that can't be
# read in $work/unreadable.
cat >"$work/dispatch" <<STUB
#!/usr/bin/env bash
grep -qx "\$2" "$work/unreadable" 2>/dev/null && exit 1
if grep -qx "\$2" "$work/nightly" 2>/dev/null; then nightly=true; else nightly=false; fi
echo "{\"ready\": {\"nightly\": \$nightly}}"
STUB
chmod +x "$work/dispatch"

since=2026-12-04T05:21:24Z
others() { # others <issue>: the script's answer, one line
  GH=$work/gh DISPATCH=$work/dispatch GITHUB_REPOSITORY=o/r \
    "$here/other-lane-builds.sh" "$1" "$since" 100 | tr '\n' ' ' | sed 's/ $//'
}
runs() { jq -n "$1" >"$work/runs.json"; }
run() { # run <id> <title> <status> <updatedAt>
  printf '{"databaseId": %s, "displayTitle": "%s", "status": "%s", "updatedAt": "%s"}' "$@"
}

: >"$work/nightly"
echo 492 >"$work/nightly"
runs "[$(run 100 'build #486 -' in_progress "$since"), $(run 99 'build #492 abc1234' in_progress 2026-12-04T05:30:00Z)]"
expect "the owner's build sees the nightly build running beside it" 492 "$(others 486)"
runs "[$(run 100 'build #492 -' in_progress "$since"), $(run 98 'build #486 -' in_progress 2026-12-04T05:30:00Z)]"
expect "and the nightly build sees the owner's" 486 "$(others 492)"

runs "[$(run 99 'build #492 -' completed 2026-12-04T05:33:00Z)]"
expect "one that finished after this run started overlapped it" 492 "$(others 486)"
runs "[$(run 99 'build #492 -' completed 2026-12-04T05:00:00Z)]"
expect "one that finished before this run started didn't" "" "$(others 486)"

runs "[$(run 99 'build #490 -' in_progress "$since")]"
expect "a build in the owner's lane is never listed beside the owner's" "" "$(others 486)"

echo 494 >>"$work/nightly"
runs "[$(run 100 'build #492 -' in_progress "$since"), $(run 99 'build #494 -' in_progress 2026-12-04T05:30:00Z)]"
expect "a Mutation build sees another Mutation build beside it" 494 "$(others 492)"
runs "[$(run 100 'build #494 -' in_progress "$since"), $(run 99 'build #492 -' in_progress 2026-12-04T05:30:00Z), $(run 98 'build #486 -' in_progress "$since")]"
expect "and the owner's beside both" "486 492" "$(others 494)"

echo 493 >>"$work/nightly"
echo 493 >"$work/unreadable"
runs "[$(run 99 'build #493 -' in_progress "$since")]"
expect "a ticket that can't be read isn't listed: its branch stays foreign" "" "$(others 486)"
: >"$work/unreadable"

echo 486 >"$work/unreadable"
runs "[$(run 99 'build #492 -' in_progress "$since")]"
expect "when this ticket can't be read, nothing is listed" "" "$(others 486)"
: >"$work/unreadable"

runs "[$(run 99 'ci-fix #492 -' in_progress "$since"), $(run 97 'review #492 -' in_progress "$since"), $(run 95 'Factory' in_progress "$since")]"
expect "only build runs count" "" "$(others 486)"

runs "[$(run 100 'build #492 -' in_progress "$since")]"
expect "this run itself is left out" "" "$(others 486)"

finish "Only overlapping builds that aren't this lane's one at a time are named"
