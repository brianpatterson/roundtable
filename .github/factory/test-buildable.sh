#!/usr/bin/env bash
# Checks the line buildable.sh opens a retro or an architecture issue with: whether the factory can
# build it, from the files each finding names. Run from anywhere: .github/factory/test-buildable.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

finding() { jq -nc --arg severity "$1" --arg title "$2" '{severity: $severity, title: $title, files: $ARGS.positional}' --args "${@:3}"; }
retro() { jq -sc '{summary: "s", findings: .}' | "$here/buildable.sh" retro; }

# The paths it calls the factory's are the ones every agent job refuses a push of.
grep -qF "grep -E '$(sed -n "s/^protected='\(.*\)'$/\1/p" "$here/buildable.sh")'" "$here/protected-changes.sh" ||
  fail "buildable.sh's pattern isn't protected-changes.sh's"

out=$({ finding low docs docs/roadmap.md; finding high steering CLAUDE.md docs/agents/issue-tracker.md; } | retro)
expect "sorted most severe first" "steering docs" "$(jq -r '[.findings[].title] | join(" ")' <<<"$out")"
expect "each finding with its builder" "hand factory" "$(jq -r '[.findings[].builder] | join(" ")' <<<"$out")"
expect "one factory and one by hand: in part, by their numbers after sorting" \
  "**Factory-built?** In part. The factory can build finding 2 (file it as a sub-issue labeled \`ready\`). Finding 1 changes \`.github/\`, \`.claude/\` or \`CLAUDE.md\`, so it is built by hand. \`/plan-step <this issue>\` applies them all by hand in one pull request." \
  "$(jq -r .buildable <<<"$out")"

out=$({ finding low a .github/factory/x.sh; finding high b .claude/skills/s/SKILL.md; finding medium c CLAUDE.md; } | retro)
expect_in "all by hand: no" "$(jq -r .buildable <<<"$out")" "**Factory-built?** No: every finding changes"

out=$({ finding low a apps/web/src/x.ts; finding high b docs/architecture.md .github-notes.md; } | retro)
expect_in "none in the factory's protected paths: yes" "$(jq -r .buildable <<<"$out")" "**Factory-built?** Yes:"
expect "a path that only starts like one isn't one" "factory factory" "$(jq -r '[.findings[].builder] | join(" ")' <<<"$out")"

out=$({ finding high a apps/x.ts; finding medium b apps/y.ts; finding low c; finding low d .github/z.yml; finding low e; } | retro)
expect "several of each, listed with and" \
  "**Factory-built?** In part. The factory can build findings 1 and 2 (file each as a sub-issue labeled \`ready\`). Finding 4 changes \`.github/\`, \`.claude/\` or \`CLAUDE.md\`, so it is built by hand. Findings 3 and 5 name no files: check them yourself. \`/plan-step <this issue>\` applies them all by hand in one pull request." \
  "$(jq -r .buildable <<<"$out")"

expect "no findings: no line" "" "$(echo '{"summary": "s", "findings": []}' | "$here/buildable.sh" retro | jq -r .buildable)"

candidate() { jq -nc '{title: "t", files: $ARGS.positional}' --args "$@" | "$here/buildable.sh" candidate | jq -r .buildable; }
expect "a candidate in code: yes" "**Factory-built?** Yes: label it \`ready\`." "$(candidate apps/api/src/x.ts packages/contract/src/y.ts)"
expect "one in .github: no, naming it" \
  "**Factory-built?** No: it changes \`.github/factory/x.sh\` and \`CLAUDE.md\`, which the factory can't write. Build it by hand." \
  "$(candidate apps/x.ts .github/factory/x.sh CLAUDE.md)"
expect_in "one with no files: unknown" "$(candidate)" "**Factory-built?** Unknown:"

expect "anything else: usage" 2 "$("$here/buildable.sh" other </dev/null 2>/dev/null; echo $?)"

finish "buildable.sh says whether the factory can build each finding"
