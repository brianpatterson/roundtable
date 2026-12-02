#!/usr/bin/env bash
# Prints the screenshot files the pull request's changed browser specs take, one per line, for
# load-screenshots.sh to copy before any other (ADR-0066):
#   gh pr diff <n> --name-only | preferred-screenshots.sh <pull request checkout>
#
# Reads the changed paths on stdin and keeps the `apps/web/e2e/*.spec.ts` ones. Each
# `screenshotThemes(…, '<name>')` call in them gives `<name>-light.png` and `<name>-dark.png`. The
# specs are the pull request's code, so only plain names come out, and load-screenshots.sh checks
# them again. Never fails the review.
set -euo pipefail

pr=$1

while IFS= read -r path || [ -n "$path" ]; do
  [[ "$path" =~ ^apps/web/e2e/[A-Za-z0-9_/-]+\.spec\.ts$ ]] || continue
  file="$pr/$path"
  [ -f "$file" ] && [ ! -L "$file" ] || continue
  # A long call wraps over lines, so the spec is read as one line.
  tr '\n' ' ' <"$file" | grep -oE "screenshotThemes\([^)]*'[A-Za-z0-9_-]+' *,? *\)" |
    sed -E "s/.*'([A-Za-z0-9_-]+)' *,? *\)$/\1/" || true
done | sort -u | while IFS= read -r name; do
  printf '%s-light.png\n%s-dark.png\n' "$name" "$name"
done
