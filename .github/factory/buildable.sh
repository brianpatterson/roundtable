#!/usr/bin/env bash
# Says whether the factory can build a retro's findings or an architecture candidate, from the files
# each names, so the issue says so at its top. The factory may never change `.github/`, `.claude/`
# or `CLAUDE.md` (ADR-0029): a finding naming one of them is built by hand. The pattern is
# protected-changes.sh's, which every agent job checks its push with; test-buildable.sh keeps the
# two the same.
#
#   buildable.sh retro       stdin: the retro's result ({summary, findings: [{severity, files, …}]})
#                            stdout: the same, its findings sorted most severe first, each with
#                            `builder` ("factory", "hand" or "unknown" when it names no files), and
#                            `buildable`, the line the issue opens with
#   buildable.sh candidate   stdin: one architecture candidate ({files, …})
#                            stdout: the same, with `buildable`, the line the issue opens with
#
# Only the files named are read: a finding that leaves out a file it changes is judged without it.
set -euo pipefail

protected='^(\.github/|\.claude/|CLAUDE\.md$)'

case "${1:-}" in
  retro)
    jq --arg protected "$protected" '
      def list: if length == 1 then "\(.[0])" else "\(.[:-1] | join(", ")) and \(.[-1])" end;
      def numbers($b): [.findings | to_entries[] | select(.value.builder == $b) | .key + 1];
      .findings |= (sort_by({"high": 0, "medium": 1, "low": 2}[.severity]) | map(
        .builder = (if (.files // []) == [] then "unknown"
          elif any(.files[]; test($protected)) then "hand" else "factory" end))) |
      numbers("factory") as $factory | numbers("hand") as $hand | numbers("unknown") as $unknown |
      .buildable = (if (.findings | length) == 0 then "" else
        "**Factory-built?** " +
        (if $hand == [] and $unknown == [] then
          "Yes: no finding changes `.github/`, `.claude/` or `CLAUDE.md`, so each can be filed as a sub-issue and labeled `ready`."
        elif $factory == [] and $unknown == [] then
          "No: every finding changes `.github/`, `.claude/` or `CLAUDE.md`, which the factory can'"'"'t write. Apply it by hand with `/plan-step <this issue>`."
        else
          "In part. " +
          (if $factory != [] then "The factory can build finding\(if ($factory | length) > 1 then "s" else "" end) \($factory | list) (file \(if ($factory | length) > 1 then "each" else "it" end) as a sub-issue labeled `ready`). " else "" end) +
          (if $hand != [] then "Finding\(if ($hand | length) > 1 then "s" else "" end) \($hand | list) \(if ($hand | length) > 1 then "change" else "changes" end) `.github/`, `.claude/` or `CLAUDE.md`, so \(if ($hand | length) > 1 then "they are" else "it is" end) built by hand. " else "" end) +
          (if $unknown != [] then "Finding\(if ($unknown | length) > 1 then "s" else "" end) \($unknown | list) \(if ($unknown | length) > 1 then "name" else "names" end) no files: check \(if ($unknown | length) > 1 then "them" else "it" end) yourself. " else "" end) +
          "`/plan-step <this issue>` applies them all by hand in one pull request."
        end) end)
    '
    ;;
  candidate)
    jq --arg protected "$protected" '
      def list: if length == 1 then "\(.[0])" else "\(.[:-1] | join(", ")) and \(.[-1])" end;
      [(.files // [])[] | select(test($protected))] as $hand |
      .buildable = ("**Factory-built?** " +
        (if (.files // []) == [] then "Unknown: it names no files, so check it yourself before labeling it `ready`."
        elif $hand == [] then "Yes: label it `ready`."
        else "No: it changes \($hand | map("`\(.)`") | list), which the factory can'"'"'t write. Build it by hand." end))
    '
    ;;
  *)
    echo "usage: buildable.sh retro|candidate <json" >&2
    exit 2
    ;;
esac
