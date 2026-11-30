#!/usr/bin/env bash
# Checks that a workflow step copying main's factory scripts into $RUNNER_TEMP also copies every
# file those scripts source beside themselves (`. "$here/x"`, `. "$(dirname "$0")/x"`): a script run
# from there without one fails at its first line, and its own tests, run from .github/factory/,
# can't show it (PR #340's review). Run from anywhere: .github/factory/test-copied-sources.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

# Each `cp … "$RUNNER_TEMP/"` command in a workflow, continuation lines joined, one per line.
copies() {
  awk '
    cmd != "" || /(^|[ :])cp / {
      line = $0
      sub(/^ *(- )?(run: *)?/, "", line)
      cont = sub(/ *\\$/, "", line)
      cmd = cmd " " line
      if (!cont) {
        gsub(/  +/, " ", cmd)
        if (cmd ~ /"\$RUNNER_TEMP\/"$/) print cmd
        cmd = ""
      }
    }
  ' "$1"
}

# The files a script sources from its own directory.
sourced() {
  sed -nE 's/^[[:space:]]*\. "(\$here|\$\(dirname "\$0"\))\/([^"]+)".*/\2/p' "$1"
}

# missing <cp command>: each file a copied script sources that the command doesn't copy.
missing() {
  local copied script file
  copied=$(grep -oE '\.github/factory/[^ "]+' <<<"$1" | sort -u)
  while read -r script; do
    [ -f "$here/../../$script" ] || continue
    while read -r file; do
      [ -n "$file" ] && ! grep -qxF ".github/factory/$file" <<<"$copied" && echo "$(basename "$script") sources $file"
    done <<<"$(sourced "$here/../../$script")"
  done <<<"$copied"
}

# The guard itself catches one.
expect "a copied script whose sourced file isn't copied is caught" "merge-main.sh sources clean-merge.sh" \
  "$(missing 'cp .github/factory/merge-main.sh .github/factory/claude-app-token.sh "$RUNNER_TEMP/"' | grep clean-merge)"
cat >"$work/w.yml" <<'YML'
      - run: |
          cp .github/factory/a.sh \
            .github/factory/b.sh "$RUNNER_TEMP/"
      - run: cp .github/factory/c.sh "$RUNNER_TEMP/"
YML
expect "copies across continuation lines are read whole" \
  ' cp .github/factory/a.sh .github/factory/b.sh "$RUNNER_TEMP/"
 cp .github/factory/c.sh "$RUNNER_TEMP/"' "$(copies "$work/w.yml")"

checked=0
for workflow in "$here"/../workflows/*.yml; do
  while read -r cmd; do
    [ -n "$cmd" ] || continue
    checked=$((checked + 1))
    while read -r gap; do
      [ -n "$gap" ] && fail "$(basename "$workflow"): $gap, which the step doesn't copy into \$RUNNER_TEMP"
    done <<<"$(missing "$cmd")"
  done <<<"$(copies "$workflow")"
done
[ "$checked" -gt 0 ] || fail "found no step copying factory scripts into \$RUNNER_TEMP: has the workflows' layout changed?"

finish "Every script copied into \$RUNNER_TEMP has the files it sources beside it ($checked copy steps)"
