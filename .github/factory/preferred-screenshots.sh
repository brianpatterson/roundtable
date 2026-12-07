#!/usr/bin/env bash
# Prints the screenshot files a pull request's review should see first, one per line, for
# load-screenshots.sh to copy before any other (ADR-0066):
#   gh pr diff <n> --name-only | preferred-screenshots.sh <pull request checkout>
#
# Reads the changed paths on stdin. First come the screenshots of the `apps/web/e2e/*.spec.ts` files
# it changed. Then those of the specs that cover a module it changed, under
# `apps/web/src/modules/<module>/` (or `apps/web/src/shell/`, the module `shell`): each spec names
# what it exercises on its first line, `// Covers: <module>[, <module>…]`. A spec that names the
# module first comes before one that names it later, so a module's own pages come before the pages
# that only use it, and the per-project cap cuts the latter (retro #582: a pull request that
# restyled pages without changing their spec showed the reviewer none of them).
#
# Each `screenshotThemes(…, '<name>')` call gives `<name>-light.png` and `<name>-dark.png`. The specs
# are the pull request's code, so only plain names come out, a Covers line only matches modules
# named plainly, and load-screenshots.sh checks the names again. A spec with no Covers line gets a
# warning. Never fails the review.
set -euo pipefail

pr=$1
e2e=$pr/apps/web/e2e
module='^[a-z0-9-]+$'

# The screenshot names a spec takes. A long call wraps over lines, so the spec is read as one line.
names_in() {
  [ -f "$1" ] && [ ! -L "$1" ] || return 0
  tr '\n' ' ' <"$1" | grep -oE "screenshotThemes\([^)]*'[A-Za-z0-9_-]+' *,? *\)" |
    sed -E "s/.*'([A-Za-z0-9_-]+)' *,? *\)$/\1/" || true
}

# The modules a spec's Covers line names, in its order, one per line.
covers() {
  head -n 1 "$1" | sed -nE 's#^// Covers: *(.*)$#\1#p' | tr ',' '\n' | sed -E 's/^ +//; s/ +$//' |
    grep -E "$module" || true
}

specs='' modules=''
while IFS= read -r path || [ -n "$path" ]; do
  if [[ $path =~ ^apps/web/e2e/[A-Za-z0-9_/-]+\.spec\.ts$ ]]; then
    specs+="$path"$'\n'
  elif [[ $path =~ ^apps/web/src/modules/([a-z0-9-]+)/ ]]; then
    modules+="${BASH_REMATCH[1]}"$'\n'
  elif [[ $path =~ ^apps/web/src/shell/ ]]; then
    modules+=$'shell\n'
  fi
done

changed() { grep -qxF "$1" <<<"$modules"; }

# The specs that cover a changed module: rank 1 when the module is the first they name, else 2.
covering() { # covering <rank>
  local spec named first
  for spec in "$e2e"/*.spec.ts; do
    [ -f "$spec" ] && [ ! -L "$spec" ] || continue
    named=$(covers "$spec")
    if [ -z "$named" ]; then
      [ "$1" = 2 ] || echo "::warning::${spec#"$pr"/} has no \`// Covers: <module>\` first line, so a change to its pages doesn't bring its screenshots to the review." >&2
      continue
    fi
    first=$(head -n 1 <<<"$named")
    if [ "$1" = 1 ]; then
      ! changed "$first" || names_in "$spec"
    elif ! changed "$first"; then
      while IFS= read -r m; do
        if changed "$m"; then
          names_in "$spec"
          break
        fi
      done < <(tail -n +2 <<<"$named")
    fi
  done
}

{
  while IFS= read -r path; do
    [ -z "$path" ] || names_in "$pr/$path"
  done <<<"$specs" | sort -u
  if [ -n "$modules" ]; then
    covering 1 | sort -u
    covering 2 | sort -u
  fi
} | awk '!seen[$0]++' | while IFS= read -r name; do
  printf '%s-light.png\n%s-dark.png\n' "$name" "$name"
done
