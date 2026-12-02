# shellcheck shell=bash
# The run limits (ADR-0093): Executor runs counted by their names (`<kind> #<item> <sha7>`), each
# limit the most it allows, the run being started included. executor-guard.sh enforces them;
# tools/conductor/policy.ts's `limits` holds the same numbers for `why`, and
# test-conductor-wiring.sh fails if the two differ.
# shellcheck disable=SC2034 # read by the scripts that source it
LIMIT_REPEAT=2 # runs of one name (kind, Work item, commit), since the Owner last handed it back
# shellcheck disable=SC2034
LIMIT_ITEM=20 # runs for one Work item in 24 hours, since the Owner last handed it back
# shellcheck disable=SC2034
LIMIT_HOUR=25 # runs in all in any 60 minutes, since the last stop ended
# shellcheck disable=SC2034
LIMIT_DAY=150 # runs in all in 24 hours, since the last stop ended
