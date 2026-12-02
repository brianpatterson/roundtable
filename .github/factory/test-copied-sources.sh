#!/usr/bin/env bash
# Checks that a job running main's factory scripts has every file they source beside them
# (`. "$here/x"`, `. "$(dirname "$0")/x"`): a script without one fails at its first line, and its
# own tests, run from .github/factory/, can't show it (PR #340's review). Three ways a job gets
# them: a step copying scripts into $RUNNER_TEMP, a sparse checkout listing them, and a run step
# sourcing one inline (`. "$RUNNER_TEMP/x"`, `. .github/factory/x`), which needs the job to have
# copied or checked it out (PR #418's review). A gap fails only on the rare run that reaches it.
# Run from anywhere: .github/factory/test-copied-sources.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

# What a workflow's jobs do with factory scripts, one per line as <job> TAB <kind> TAB <text>:
#   cp        a `cp … "$RUNNER_TEMP/"` command, continuation lines joined
#   sparse    a sparse checkout's paths, space-separated
#   temp      a file a run step sources from $RUNNER_TEMP
#   checkout  a file a run step sources from .github/factory/ in the workspace
steps() {
  awk '
    function emit(kind, text) { printf "%s\t%s\t%s\n", job, kind, text }
    /^jobs:/ { injobs = 1; next }
    injobs && /^  [A-Za-z0-9_-]+: *$/ { job = $1; sub(/:$/, "", job); next }
    sparse {
      match($0, /^ */)
      if ($0 !~ /^ *$/ && RLENGTH > sindent) { e = $0; gsub(/^ +| +$/, "", e); list = list " " e; next }
      emit("sparse", substr(list, 2)); sparse = 0; list = ""
    }
    /^ +sparse-checkout: *\| *$/ { sparse = 1; match($0, /^ */); sindent = RLENGTH; next }
    /^ +sparse-checkout: *[^ |]/ { v = $0; sub(/^ +sparse-checkout: */, "", v); emit("sparse", v); next }
    /^ *(- )?(run: *)?\. "\$RUNNER_TEMP\/[^"]+"/ {
      f = $0; sub(/^[^"]*"\$RUNNER_TEMP\//, "", f); sub(/".*/, "", f); emit("temp", f); next
    }
    /^ *(- )?(run: *)?\. "?\.github\/factory\// {
      f = $0; sub(/^[^.]*\. "?/, "", f); sub(/["; ].*/, "", f); emit("checkout", f); next
    }
    cmd != "" || /(^|[ :])cp / {
      line = $0
      sub(/^ *(- )?(run: *)?/, "", line)
      cont = sub(/ *\\$/, "", line)
      cmd = cmd " " line
      if (!cont) {
        gsub(/  +/, " ", cmd)
        if (cmd ~ /"\$RUNNER_TEMP\/"$/) emit("cp", cmd)
        cmd = ""
      }
    }
    END { if (sparse) emit("sparse", substr(list, 2)) }
  ' "$1"
}

# The files a script sources from its own directory.
sourced() {
  sed -nE 's/^[[:space:]]*\. "(\$here|\$\(dirname "\$0"\))\/([^"]+)".*/\2/p' "$1"
}

# covered <path> <paths…>: the path is one of them, or inside one (a directory).
covered() {
  local path=$1 p
  shift
  for p in "$@"; do
    if [ "$path" = "$p" ] || [[ "$path" == "$p"/* ]]; then return 0; fi
  done
  return 1
}

# missing <paths…>: each file a listed script sources that the paths don't include.
missing() {
  local script file
  for script in "$@"; do
    [[ "$script" == .github/factory/* ]] && [ -f "$here/../../$script" ] || continue
    while read -r file; do
      [ -n "$file" ] && ! covered ".github/factory/$file" "$@" && echo "$(basename "$script") sources $file"
    done <<<"$(sourced "$here/../../$script")"
  done
}

# copied <cp command>: the factory files it copies.
copied() { grep -oE '\.github/factory/[^ "]+' <<<"$1" | sort -u; }

# gaps <workflow>: every file a job's scripts or run steps need that the job doesn't have.
gaps() {
  local all job kind text paths
  all=$(steps "$1")
  while IFS=$'\t' read -r job kind text; do
    case "$kind" in
      cp)
        # shellcheck disable=SC2046 # one path per word
        missing $(copied "$text") | sed 's/$/, which the step doesn'\''t copy into $RUNNER_TEMP/'
        ;;
      sparse)
        # shellcheck disable=SC2086 # one path per word
        missing $text | sed 's/$/, which the sparse checkout doesn'\''t list/'
        ;;
      temp)
        paths=$(awk -F'\t' -v j="$job" '$1 == j && $2 == "cp" { print $3 }' <<<"$all" | grep -oE '\.github/factory/[^ "]+' || true)
        # shellcheck disable=SC2086 # one path per word
        covered ".github/factory/$text" $paths || echo "job $job sources \$RUNNER_TEMP/$text, which it doesn't copy there"
        ;;
      checkout)
        # A job with no sparse checkout has the whole repository, or isn't one this can judge.
        paths=$(awk -F'\t' -v j="$job" '$1 == j && $2 == "sparse" { print $3 }' <<<"$all")
        # shellcheck disable=SC2086 # one path per word
        [ -z "$paths" ] || covered "$text" $paths || echo "job $job sources $text, which its sparse checkout doesn't list"
        ;;
    esac
  done <<<"$all"
}

# The guard itself catches each kind of gap.
expect "a copied script whose sourced file isn't copied is caught" "merge-main.sh sources clean-merge.sh" \
  "$(missing .github/factory/merge-main.sh .github/factory/claude-app-token.sh | grep clean-merge)"
cat >"$work/w.yml" <<'YML'
on: push
jobs:
  one:
    steps:
      - run: |
          cp .github/factory/a.sh \
            .github/factory/b.sh "$RUNNER_TEMP/"
      - run: cp .github/factory/c.sh "$RUNNER_TEMP/"
      - uses: actions/checkout@v7
        with:
          sparse-checkout: |
            .github/factory/attempt.sh
            .github/factory/d.sh
          sparse-checkout-cone-mode: false
      - run: |
          . "$RUNNER_TEMP/a.sh"
          . "$RUNNER_TEMP/hand-over.sh"
  two:
    steps:
      - uses: actions/checkout@v7
        with:
          sparse-checkout: .github/factory/e.sh
      - run: |
          if true; then
            . .github/factory/hand-over.sh
          fi
YML
expect "a workflow's jobs are read whole" \
  'one	cp	 cp .github/factory/a.sh .github/factory/b.sh "$RUNNER_TEMP/"
one	cp	 cp .github/factory/c.sh "$RUNNER_TEMP/"
one	sparse	.github/factory/attempt.sh .github/factory/d.sh
one	temp	a.sh
one	temp	hand-over.sh
two	sparse	.github/factory/e.sh
two	checkout	.github/factory/hand-over.sh' "$(steps "$work/w.yml")"
expect "each gap in it is caught, and nothing else" \
  "attempt.sh sources hand-over.sh, which the sparse checkout doesn't list
job one sources \$RUNNER_TEMP/hand-over.sh, which it doesn't copy there
job two sources .github/factory/hand-over.sh, which its sparse checkout doesn't list" "$(gaps "$work/w.yml")"

checked=0
for workflow in "$here"/../workflows/*.yml; do
  checked=$((checked + $(steps "$workflow" | grep -c . || true)))
  while read -r gap; do
    [ -n "$gap" ] && fail "$(basename "$workflow"): $gap"
  done <<<"$(gaps "$workflow")"
done
[ "$checked" -gt 0 ] || fail "found no step copying, checking out or sourcing factory scripts: has the workflows' layout changed?"

finish "Every job that runs factory scripts has the files they source ($checked steps)"
