# 0094. Send every Hand-over through one helper that mentions the Owner

- **Status:** Accepted; how often `batch-update` says its reason amended by [ADR-0128](0128-release-batch-updates-own-hold.md)
- **Date:** 2026-12-01

## Context

[ADR-0093](0093-run-limits-by-what-is-abnormal.md) found that no Hand-over had ever reached the
Owner: GitHub sends no notification for a label, and emails a failed run only to whoever started
it, here `github-actions[bot]`. Its "Telling the Owner" made the guard's and the Conductor's
Hand-overs mention the Owner, and checked that a mention posted with `GITHUB_TOKEN` emails them.

Every other Hand-over still labeled `needs-human` and nothing more, from thirteen places in six
scripts and two workflows: two Attempts spent (`attempt.sh`), a stuck pull request (`sweep-prs.sh`),
a stuck or orphaned Ticket (`dispatch.sh`), a gate only the Owner can settle (`batch-merge.sh`), a
suspicious agent run (`flag-suspicious.sh`, and copies of it inline in `review.yml`), a run that
quoted a user's report (`takedown-report-quotes.sh`), an implementer that pushed where it may not,
and an `@claude` answer that needs the Owner (`factory.yml`). Each was written on its own, so each
would have to remember the mention, and a new one would forget it.

## Options considered

1. **A mention at each site.** Thirteen edits; the next Hand-over written forgets it, as all of
   these did.
2. **One sourced helper, `.github/factory/hand-over.sh`, that every Hand-over calls**, and a test
   that fails if anything else adds the label. Where a script already posts its own comment (a
   marked one the factory counts or deduplicates), the mention goes in that comment, not a second
   one.
3. **Have the Conductor notice `needs-human` and mention the Owner.** One place, but only while
   the Conductor is on, and a step later than the Hand-over.

## Decision

Option 2. `hand_over_to_owner <number> <message> [<marker> [once]]` labels `needs-human` and posts
`@<owner>, <message>`, after the script's marker when it has one; `once` keeps `batch-merge.sh`'s
"say each reason once". A script whose own marked comment carries the Hand-over (`attempt.sh`'s
report) uses the helper's `label_needs_human` and `owner_mention`. The owner is
`GITHUB_REPOSITORY_OWNER`, as in ADR-0093. `test-hand-over.sh` fails if any script or workflow
outside the helper adds `needs-human`. The Conductor's Hand-over comment stays in `act.ts`: it
already mentions the Owner, and the Conductor is TypeScript.

## Consequences

- **Easier:** the Owner hears about every Hand-over, and a new one gets the mention by calling the
  only function that labels.
- **Harder:** a workflow step that hands over needs `hand-over.sh` from main: copied into
  `$RUNNER_TEMP` with the scripts that source it (`test-copied-sources.sh` checks those copies), or
  sparse-checked-out where the job had nothing (Review's `disables-status`).
- **Louder, as ADR-0093 says:** if Hand-overs stop being rare, that is the problem to fix.
- **Amends** ADR-0093's "Telling the Owner", which named only the guard's and the Conductor's
  Hand-overs. The rest of it stands.
