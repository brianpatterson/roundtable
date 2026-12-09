#!/usr/bin/env bash
# Checks which screenshots preferred-screenshots.sh puts first for a pull request's review
# (ADR-0066): the changed specs' own, then those of the specs whose `// Covers:` line names a module
# the pull request changed (retro #582). Run from anywhere: .github/factory/test-preferred-screenshots.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

pr=$work/pr
e2e=$pr/apps/web/e2e
mkdir -p "$e2e"
spec() { # spec <file> <first line> <screenshot names...>
  local file=$1 first=$2
  shift 2
  {
    printf '%s\n' "$first"
    for name in "$@"; do printf "  await screenshotThemes(page, testInfo, '%s');\n" "$name"; done
  } >"$e2e/$file"
}
spec personas.spec.ts '// Covers: personas' personas-list persona-page
spec documents.spec.ts '// Covers: personas' version
spec forks.spec.ts '// Covers: applications, personas' fork-editor
spec applications.spec.ts '// Covers: applications' applications
spec shell.spec.ts '// Covers: shell' not-found
spec signed-out.spec.ts '// Covers: identity, support' sign-in
spec bare.spec.ts "import { test } from '@playwright/test';" bare
spec odd.spec.ts '// Covers: personas' 'bad name' odd-ok
spec forged.spec.ts '// Covers: $(touch pwned), ../personas, personas;x' forged

# looks <name...>: the screenshots of those names in the order it lists them: each name's
# fantasy-light and corporate-dark, then each name's other two.
looks() {
  local name
  for name in "$@"; do printf '%s-fantasy-light.png %s-corporate-dark.png ' "$name" "$name"; done
  for name in "$@"; do printf '%s-corporate-light.png %s-fantasy-dark.png ' "$name" "$name"; done
}

# preferred <changed path...>: what it prints for that diff, on one line.
preferred() { printf '%s\n' "$@" | "$here/preferred-screenshots.sh" "$pr" 2>"$work/stderr" | tr '\n' ' '; }

got=$(preferred apps/web/src/modules/personas/VersionPage.tsx)
expect "a personas file alone: every spec covering personas, its own first" \
  "$(looks odd-ok persona-page personas-list version fork-editor)" "$got"
expect_in "a spec with no Covers line is warned about" "$(cat "$work/stderr")" \
  "::warning::apps/web/e2e/bare.spec.ts has no \`// Covers: <module>\` first line"
case "$got" in *bad* | *forged* | *pwned*) fail "only plain names and plainly named modules count: [$got]" ;; esac
[ ! -e pwned ] && [ ! -e "$pr/pwned" ] || fail "a Covers line ran something"

got=$(preferred apps/web/e2e/applications.spec.ts apps/web/src/modules/personas/PersonaPage.module.css)
expect "the changed spec's own screenshots come first" "applications-fantasy-light.png applications-corporate-dark.png odd-ok-fantasy-light.png" \
  "$(cut -d' ' -f1-3 <<<"$got")"
got=$(preferred apps/web/e2e/forks.spec.ts apps/web/src/modules/applications/ForkPage.tsx)
expect "and aren't listed twice" "$(looks fork-editor applications)" "$got"
expect "each name's first pair shows both Themes and both Modes, the other two after every name's pair" \
  "fork-editor-fantasy-light.png fork-editor-corporate-dark.png applications-fantasy-light.png applications-corporate-dark.png fork-editor-corporate-light.png fork-editor-fantasy-dark.png applications-corporate-light.png applications-fantasy-dark.png " "$got"

expect "a shell file: the shell's spec" "$(looks not-found)" "$(preferred apps/web/src/shell/Layout.tsx)"
expect "a module no spec covers: nothing" "" "$(preferred apps/web/src/modules/billing/x.ts)"
expect "the design system or the API: nothing" "" "$(preferred apps/web/src/design-system/Button.tsx apps/api/src/server.ts)"
expect "a module path that isn't plain: nothing" "" "$(preferred 'apps/web/src/modules/../modules/personas/x.ts' 'apps/web/src/modules/Personas/x.ts')"
: >"$work/stderr"
preferred apps/web/src/design-system/Button.tsx >/dev/null
expect "no warning when no module changed" "" "$(cat "$work/stderr")"

finish "preferred-screenshots.sh prefers the changed specs, then those covering a changed module"
