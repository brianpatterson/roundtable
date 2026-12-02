#!/usr/bin/env bash
# Files an architecture review's findings into the Batch it reviewed (ADR-0095):
#
#   join-batch.sh which <ref> <spec>   prints <spec> when the review read <ref> = batch/<spec> and
#                                      the Spec is still open, so its findings join that Batch;
#                                      prints nothing otherwise (a review of main, or a Batch
#                                      already merged), and they're filed standalone
#   join-batch.sh link <issue> <spec>  makes <issue> a sub-issue of <spec>, which puts it in the
#                                      Batch: it then builds on batch/<spec>
#
# `link` that fails prints an `::error::` naming the issue and the Spec, so the Owner can add the
# sub-issue by hand (a re-run skips the issue by its title and never repairs it), and exits 1.
#
# Holds no secrets and runs no agent. GH overrides the gh binary (tests).
set -euo pipefail

GH=${GH:-gh}
repo=${GITHUB_REPOSITORY:?}
usage='usage: join-batch.sh which <ref> <spec> | link <issue> <spec>'
number='^[1-9][0-9]*$'

case "${1:-}" in
  which)
    ref=${2-}
    spec=${3-}
    [ -n "$ref" ] && [[ $spec =~ $number ]] && [ "$ref" = "batch/$spec" ] || exit 0
    state=$("$GH" issue view "$spec" -R "$repo" --json state --jq .state)
    [ "$state" != OPEN ] || echo "$spec"
    ;;
  link)
    issue=${2-}
    spec=${3-}
    [[ $issue =~ $number && $spec =~ $number ]] || {
      echo "$usage" >&2
      exit 2
    }
    if id=$("$GH" api "repos/$repo/issues/$issue" --jq .id) &&
      "$GH" api --method POST "repos/$repo/issues/$spec/sub_issues" -F "sub_issue_id=$id" >/dev/null; then
      echo "#$issue joins #$spec's Batch."
    else
      echo "::error::#$issue was filed for #$spec's Batch but couldn't be made its sub-issue, so it isn't in the Batch: add it as a sub-issue of #$spec by hand."
      exit 1
    fi
    ;;
  *)
    echo "$usage" >&2
    exit 2
    ;;
esac
