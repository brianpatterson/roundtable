#!/usr/bin/env bash
# Copies the browser tests' screenshots from a CI run's `browser-tests` artifact to where the
# reviewer reads them (ADR-0065, ADR-0066):
#   load-screenshots.sh <artifact dir> <destination dir> [preferred names file]
#
# The artifact was written by the pull request's code, so only `screenshots/<project>/<name>.png`
# files with plain names are copied: no other file, nothing nested deeper, no link. At most
# $MAX_FILES_PER_PROJECT files per project (desktop's can't crowd out phone's) and $MAX_FILES in
# all, of at most $MAX_BYTES each, so a pull request can't flood the reviewer's context.
#
# The preferred names file (one `<name>.png` per line, from preferred-screenshots.sh) lists the
# screenshots of the specs the pull request changed. Those are copied for every project before
# anything else; a line that isn't a plain name is ignored.
# Run from main (copied to $RUNNER_TEMP), so a branch can't loosen it. Never fails the review.
set -euo pipefail

src="$1/screenshots"
dest=$2
preferred=${3:-}
max_files=${MAX_FILES:-64}
max_per_project=${MAX_FILES_PER_PROJECT:-32}
max_bytes=${MAX_BYTES:-5000000}
plain_name='^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.png$'

mkdir -p "$dest"

if [ ! -d "$src" ]; then
  echo "No screenshots in the artifact."
  exit 0
fi

copied=0
skipped=0

# Copies one candidate unless it breaks a rule or is already there; counts what it skips.
consider() {
  local file=$1 project name in_project
  project=$(basename "$(dirname "$file")")
  name=$(basename "$file")

  [ ! -e "$dest/$project/$name" ] || return 0

  in_project=0
  [ ! -d "$dest/$project" ] || in_project=$(find "$dest/$project" -type f | wc -l | tr -d ' ')

  if ! [[ "$project" =~ ^[A-Za-z0-9_-]+$ && "$name" =~ $plain_name ]] ||
    [ -L "$file" ] || [ ! -f "$file" ] || [ "$(wc -c <"$file")" -gt "$max_bytes" ] ||
    [ "$copied" -ge "$max_files" ] || [ "$in_project" -ge "$max_per_project" ]; then
    skipped=$((skipped + 1))
    return 0
  fi

  mkdir -p "$dest/$project"
  cp "$file" "$dest/$project/$name"
  copied=$((copied + 1))
}

# The pull request's own screenshots first, in every project. Only plain names, so a line can't
# reach outside the project's folder.
if [ -n "$preferred" ] && [ -f "$preferred" ]; then
  while IFS= read -r -d '' dir; do
    while IFS= read -r name || [ -n "$name" ]; do
      [[ "$name" =~ $plain_name ]] || continue
      [ -e "$dir/$name" ] || [ -L "$dir/$name" ] || continue
      consider "$dir/$name"
    done <"$preferred"
  done < <(find "$src" -mindepth 1 -maxdepth 1 -type d -print0 | sort -z)
fi

while IFS= read -r -d '' file; do
  consider "$file"
done < <(find "$src" -mindepth 2 -maxdepth 2 -type f -name '*.png' -print0 | sort -z)

echo "$copied screenshots."
[ "$skipped" = 0 ] || echo "::warning::Skipped $skipped screenshot(s): an odd name, over $max_bytes bytes, or past $max_per_project per project or $max_files in all."
