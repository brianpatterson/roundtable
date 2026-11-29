# shellcheck shell=bash
# The dispatch budget (ADR-0076): Executor runs started in any 24 hours, per Work item and in all.
# executor-guard.sh enforces it; tools/conductor/policy.ts's `budget` stops asking at the same
# numbers, and test-conductor-wiring.sh fails if the two differ.
# shellcheck disable=SC2034 # read by the scripts that source it
BUDGET_ITEM=20
# shellcheck disable=SC2034 # read by the scripts that source it
BUDGET_ALL=60
