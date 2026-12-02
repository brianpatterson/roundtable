#!/usr/bin/env bash
# Checks hand-over.sh, the one way the factory hands a Work item to the Owner (ADR-0094): the label,
# a comment that mentions the Owner, the marker and `once`, against a stand-in gh; and that no other
# script or workflow labels `needs-human` itself, since a label alone tells no one.
# Run from anywhere: .github/factory/test-hand-over.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

fake_gh <<'ROUTES'
  "issue edit 8 "*) record; refuse ;;
  "api --paginate repos/o/r/issues/"*) answer comments.json ;;
ROUTES

# hand <args…>: hands over in a fresh shell, as a script sourcing the helper does; sets status.
status=0
hand() {
  : >"$work/calls"
  status=0
  (
    GH=$work/gh GITHUB_REPOSITORY=o/r
    # shellcheck source=.github/factory/hand-over.sh
    . "$here/hand-over.sh"
    hand_over_to_owner "$@"
  ) 2>/dev/null || status=$?
}
calls() { cat "$work/calls"; }

GITHUB_REPOSITORY_OWNER=owner hand 5 "the factory stopped."
expect "the label" "issue edit 5 -R o/r --add-label needs-human" "$(head -1 "$work/calls")"
expect "and a comment that mentions the Owner Actions names" "issue comment 5 -R o/r --body @owner, the factory stopped." "$(tail -1 "$work/calls")"
expect "it succeeds" 0 "$status"

(unset GITHUB_REPOSITORY_OWNER && hand 5 "the factory stopped." && calls >"$work/out")
expect_in "without GITHUB_REPOSITORY_OWNER, the repository's owner part" "$(cat "$work/out")" "--body @o, the factory stopped."

export GITHUB_REPOSITORY_OWNER=o
hand 5 "the factory stopped." "<!-- marker -->"
expect_in "a marker opens the comment, on its own line" "$(calls)" "--body <!-- marker -->"$'\n'"@o, the factory stopped."

hand 8 "the factory stopped."
expect "a label GitHub refuses fails the hand-over" 1 "$status"
expect_in "but the comment is still posted: the mention is what tells the Owner" "$(calls)" "issue comment 8 -R o/r --body @o,"

jq -n '[{user: {login: "github-actions[bot]"}, body: "<!-- m -->\n@o, the same reason."}]' >"$work/comments.json"
hand 5 "the same reason." "<!-- m -->" once
expect_in "once: labeled again" "$(calls)" "issue edit 5 -R o/r --add-label needs-human"
case "$(calls)" in *"issue comment"*) fail "once: the same comment isn't posted twice" ;; esac
hand 5 "another reason." "<!-- m -->" once
expect_in "once: a new reason is posted" "$(calls)" "@o, another reason."
jq -n '[{user: {login: "someone"}, body: "<!-- m -->\n@o, the same reason."}]' >"$work/comments.json"
hand 5 "the same reason." "<!-- m -->" once
expect_in "once: only the factory's own comments count" "$(calls)" "@o, the same reason."

jq -n '[{user: {login: "github-actions[bot]"}, body: "<!-- a \"quoted\" \\\\ m -->\n@o, the same reason."}]' >"$work/comments.json"
hand 5 "the same reason." '<!-- a "quoted" \\ m -->' once
case "$(calls)" in *"issue comment"*) fail "once: a marker with quotes or backslashes is read as text, not jq" ;; esac
# Two pages, as `gh api --paginate` prints them: one array after another.
jq -n '[{user: {login: "github-actions[bot]"}, body: "<!-- m -->\n@o, an old reason."}],
       [{user: {login: "github-actions[bot]"}, body: "<!-- m -->\n@o, the same reason."}]' >"$work/comments.json"
hand 5 "the same reason." "<!-- m -->" once
case "$(calls)" in *"issue comment"*) fail "once: the latest comment is the last page's" ;; esac

# Nothing else adds the label: GitHub sends no notification for one.
others=$(cd "$here/../.." && git grep -nE -- "--add-label[^|;]*needs-human|labels\[\]=needs-human" -- .github tools ':!.github/factory/hand-over.sh' ':!.github/factory/test-*.sh' ':!*.md' || true)
expect "every needs-human label goes through hand-over.sh" "" "$others"

finish "Every Hand-over labels needs-human and mentions the Owner"
