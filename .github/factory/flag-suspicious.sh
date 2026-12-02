#!/usr/bin/env bash
# When report-denials.sh found the agent reaching for credentials or the factory's own rules
# (ADR-0029): hands the issue or pull request to the Owner (`needs-human`, ADR-0094), says why, and
# fails the step. Used by
# every agent job in factory.yml, copied from main before the agent runs.
#
#   GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_RUN_ID   from Actions
#   NUMBER   the issue or pull request the run was for
#   GH       overrides gh (tests)
set -euo pipefail

GH=${GH:-gh}
: "${NUMBER:?}" "${GITHUB_REPOSITORY:?}"
# shellcheck source=.github/factory/hand-over.sh
. "$(dirname "$0")/hand-over.sh"
hand_over_to_owner "$NUMBER" "the factory's agent tried tool calls that reach for credentials or the factory's own rules, and was refused. A human should read [the run]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID) (its summary lists the calls) before anything here is merged. ADR-0029."
exit 1
