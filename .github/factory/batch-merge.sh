#!/usr/bin/env bash
# The batch merger (ADR-0082): the Executor of a Batch's steps, started by the Conductor through
# batch-merge.yml after executor-guard.sh. No agent, and no code from a branch runs: every gate is
# read from GitHub, and `update` merges with git alone, in a repository of its own.
#
#   batch-merge.sh open <spec>           create batch/<spec> from main's head
#   batch-merge.sh merge <ticket> <sha>  squash-merge the Ticket's pull request into its Batch branch,
#                                        or record the Owner's merge of it, as <sha>
#   batch-merge.sh update <spec> <sha>   merge main into batch/<spec>, which is at <sha>
#   batch-merge.sh pr <spec> <sha>       open the Batch pull request from batch/<spec>, at <sha>, and
#                                        start Retro on the Batch
#   batch-merge.sh spec <ticket>         print the Spec whose Batch the Ticket is in (empty for none)
#   batch-merge.sh base <ticket>         print the branch the Ticket builds into: batch/<spec> when
#                                        that branch exists, else main. factory.yml's build starts
#                                        there, and checks the other lane's branch against its own
#
# `merge` merges only when all of these hold on the head <sha>, read from GitHub, else the first that
# doesn't is the reason:
#   - the Ticket is open, its `ready` is the Owner's with nothing voiding it (`dispatch.sh --state`),
#     and it isn't `needs-human` or a `user-report` (ADR-0041);
#   - its parent issue is a Spec (not a Retro), and its open pull request into batch/<spec> is the
#     factory's: claude[bot]'s, from claude/issue-<ticket>-… in this repository, not
#     `needs-human`, still at <sha>. A draft (the build opens one when `pnpm check` still fails)
#     merges too once the gates below pass on <sha>: the batch merger marks it ready first. One
#     whose checks failed or whose review isn't ✅ is handed over rather than waited on;
#   - GitHub lists all its files (fewer than 3,000), and it changes no Owner path (`owner-paths`,
#     read from main beside this script);
#   - each migration it adds is a new folder of what `drizzle-kit generate` writes: every statement
#     of its SQL is in a form drizzle writes and touches none of identity's tables (a foreign key to
#     `users` only refers to one) (ADR-0073, ADR-0088).
#     CI's required `check` ran `check:migrations` on it, with the Batch branch's copy of that check
#     (main's as of the Batch's last update, plus what the Owner merged in by hand), not
#     necessarily main's: the Batch pull request's CI runs main's;
#   - every check run on the head completed and passed, among them each check `main`'s rules
#     require and the browser tests;
#   - the review, the workflow's first comment with its marker, says ✅ Ready for <sha>
#     (merge-gates.sh);
#   - GitHub says it's mergeable.
# It merges with <sha>, which GitHub refuses if the head has moved, then closes the Ticket with the
# marked comment naming the squash commit, which the Conductor and the dispatcher read as merged
# into the Batch. An Owner path or a migration it can't vouch for hands the Ticket over
# (`needs-human`, naming the files): the Owner merges it into the Batch by hand. A gate that may yet
# pass (checks running, a moved head) ends the run with the reason; mergeability, which GitHub
# works out after the base moves, is read again for up to two minutes first. The Conductor starts
# the merger once more on a head that stays open past `stale.batchMerge`, then hands it over.
#
# When the Ticket's pull request into batch/<spec> already merged as <sha>, which the Owner does
# after a hand-over, `merge` records it instead, the same way, and closes the Ticket (ADR-0088):
# the Conductor starts it for an open Ticket whose pull request merged into its Batch.
#
# A Ticket can join after the Batch pull request opened: the architecture review `pr` starts files one
# (ADR-0095). So `merge`, once it has closed a Ticket, writes its row into the table of an open Batch
# pull request's description. The merge is done by then, so a row it can't write is only a warning.
#
# `update` hands the Batch over, naming the files, when merging main conflicts, and when main brings
# in changes to `.github/workflows/`: GitHub refuses a push of those, even commits main already has,
# from a token without the `workflows` permission, which the batch merger's lacks on purpose. Both
# open with a marker of their own, `batch_update_marker` (hand-over.sh).
#
# Once every Ticket is closed, the Conductor no longer asks for `update`: `pr` opens the Batch pull
# request whether or not the branch contains main (ADR-0091), and taking main in is the Owner's. So
# `pr` takes off a `needs-human` that only those two hand-overs of `update` put on the Spec, saying
# so in a comment (ADR-0128). Any other hold, or one it can't read, still stops it.
#
# `pr` then starts Retro (retro.yml, ADR-0064) on the Spec, which runs the architecture review on
# batch/<spec> (ADR-0067) and leaves the Spec for the Batch pull request to close: the batch merger
# closes Tickets with the job's token, and a close made with it starts no workflow.
#
# Writes that must start workflows (the branch, the merges, the push, the Batch pull request) use
# the batch merger App's token, BATCH_MERGER_TOKEN, the one token the `batch/**` ruleset lets write
# a Batch branch. Everything else uses GH_TOKEN, the job's own, so the marked comments are the
# workflow's (github-actions[bot]), the only ones the Conductor reads; a `workflow_dispatch` with it
# is the one event the job's token starts.
# Env: GITHUB_REPOSITORY, BATCH_MERGER_TOKEN; GH, DISPATCH_SH, OWNER_PATHS and REPO_URL override
# the tools and files, and SLEEP the wait between reads of mergeability (tests).
set -euo pipefail

GH=${GH:-gh}
here=$(cd "$(dirname "$0")" && pwd)
DISPATCH_SH=${DISPATCH_SH:-$here/dispatch.sh}
OWNER_PATHS=${OWNER_PATHS:-$here/owner-paths}
SLEEP=${SLEEP:-15}
repo=${GITHUB_REPOSITORY:?}
REPO_URL=${REPO_URL:-https://github.com/$repo.git}
# The first line of the comment that closes a Ticket merged into its Batch: tools/conductor's
# markers.ts and dispatch.sh read it, with the line after it.
marker='<!-- factory-batch-merged -->'
handed='<!-- factory-batch-merger -->'
# How a Ticket the Owner merges into its Batch by hand gets recorded (ADR-0088).
by_hand=' and leave the Ticket open: the batch merger then records your merge and closes it.'
# Read per statement of a migration's SQL (split at drizzle's `--> statement-breakpoint`), ignoring
# case. A statement passes only in a form `drizzle-kit generate` writes, as one statement (no `;`
# but at its end), without a word it never writes, and not on identity's tables.
name='("?[a-z0-9_]+"?\s*\.\s*)?"?[a-z0-9_]+"?'
generated='\A\s*(CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?'$name'\s*\('
generated+='|CREATE\s+(UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(IF\s+NOT\s+EXISTS\s+)?'$name'\s+ON\s'
generated+='|CREATE\s+TYPE\s+'$name'\s+AS\s+ENUM\s*\('
generated+='|ALTER\s+TYPE\s+'$name'\s+ADD\s+VALUE\s'
generated+='|ALTER\s+TABLE\s+(ONLY\s+)?'$name'\s+(ADD|DROP|ALTER)\s+(COLUMN|CONSTRAINT)\s'
generated+='|DROP\s+(TABLE|INDEX|TYPE)\s+(IF\s+EXISTS\s+)?'$name'(\s+CASCADE)?\s*;?\s*\z)'
# `USING` only as drizzle writes it: an index's method, or a column cast to the type it's changed
# to (`ALTER COLUMN "c" SET DATA TYPE t USING "c"::t`). Any other expression rewrites every row.
methods='\bUSING\s+(btree|hash|gin|gist|brin|spgist)\b'
type='[a-z0-9_". \[\]]+?'
cast='\A\s*ALTER\s+TABLE\s+(ONLY\s+)?'$name'\s+ALTER\s+COLUMN\s+"?(?<col>[a-z0-9_]+)"?\s+SET\s+DATA\s+TYPE\s+'$type
cast+='\s+USING\s+"?\k<col>"?\s*::\s*'$type'\s*;?\s*\z'
# Before a `(`, only the names drizzle writes there: keywords, index methods, types' sizes, and the
# functions its defaults, checks and indexes call. Any other function may run once per row, with the
# migrator's privileges. A quoted name before a `(` is only a table's, after CREATE TABLE, ON or
# REFERENCES, and no call names a schema.
calls='check|enum|key|unique|and|or|not|in|btree|hash|gin|gist|brin|spgist|varchar|char|character|varying'
calls+='|numeric|decimal|timestamp|time|interval|bit|varbit|vector|now|gen_random_uuid|lower|upper|length|char_length'
call='(?<!["a-z0-9_$])([a-z_][a-z0-9_$]*)\s*\('
before_table='(CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?|\bON\s+(ONLY\s+)?|\bREFERENCES\s+)'$name
odd_call='"\s*\(|\.\s*"?[a-z_][a-z0-9_$]*"?\s*\('
# What it never writes, even inside those forms: reading or changing data, grants, ownership, roles,
# functions, triggers, connections out, dollar quoting, and comments.
not_generated='\b(SELECT|INSERT|UPDATE|DELETE|TRUNCATE|COPY|GRANT|REVOKE|OWNER|ROLE|USER|DATABASE|SYSTEM'
not_generated+='|SUBSCRIPTION|PUBLICATION|SERVER|SECURITY|EXECUTE|FUNCTION|TRIGGER|PROCEDURE|EXTENSION|POLICY)\b'
not_generated+='|\$\$|--|/\*'
# The actions it writes on every foreign key (`ON DELETE cascade ON UPDATE no action`), taken out
# before those checks.
fk_actions='\bON\s+(DELETE|UPDATE)\s+(CASCADE|RESTRICT|NO\s+ACTION|SET\s+NULL|SET\s+DEFAULT)\b'
# A statement that changes one of identity's tables (apps/api/src/modules/identity/schema.ts),
# indexes one or takes one's name: authentication is the Owner's. A foreign key that refers to one
# doesn't change it. Quoted or not, with the schema or without.
table='("?public"?\s*\.\s*)?"?(users|sessions|accounts|verifications)'
identity='^\s*(CREATE|ALTER|DROP)\s+TABLE\s+(IF\s+(NOT\s+)?EXISTS\s+)?(ONLY\s+)?'$table'"?\b'
identity+='|\bON\s+(ONLY\s+)?'$table'"?\b'
identity+='|\bRENAME\s+TO\s+'$table'"?\b'
identity+='|^\s*(ALTER|DROP)\s+INDEX\s+(CONCURRENTLY\s+)?(IF\s+EXISTS\s+)?'$table'_'

say() { echo "$1"; }

# gh as the batch merger.
as_merger() {
  [ -n "${BATCH_MERGER_TOKEN:-}" ] || {
    echo "::error::No batch merger token."
    return 1
  }
  GH_TOKEN=$BATCH_MERGER_TOKEN "$GH" "$@"
}

# Hands a Work item to the Owner, saying why once per reason (ADR-0094), and ends the run without
# failing it: the factory did what it should. <reason> follows `@<owner>, `. With a <marker> of its
# own it's said every time: held_by_batch_update reads the comment made with each label.
hand_over() { # hand_over <number> <reason> [<marker>]
  say "#$1: handed over ($2)"
  # Sourced here, as each step's own files are below: `spec` runs with nothing beside this file.
  # shellcheck source=.github/factory/hand-over.sh
  . "$here/hand-over.sh"
  if [ -n "${3:-}" ]; then
    hand_over_to_owner "$1" "$2" "$3"
  else
    hand_over_to_owner "$1" "$2" "$handed" once
  fi
  exit 0
}

# Leaves the step for the Conductor to ask again, saying why.
later() {
  say "$1"
  exit 0
}

labels_of() { "$GH" issue view "$1" -R "$repo" --json labels --jq '[.labels[].name]'; }

held() { labels_of "$1" | jq -e 'index("needs-human") != null' >/dev/null; }

# The Spec a Ticket's Batch is for: its parent issue, unless that's a Retro. Empty for none.
spec_of() {
  "$GH" api graphql -F owner="${repo%/*}" -F name="${repo#*/}" -F number="$1" -f query='
    query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) { parent { number labels(first: 100) { nodes { name } } } }
      }
    }' --jq '.data.repository.issue.parent // empty
      | select([.labels.nodes[].name] | index("retro") | not) | .number'
}

# The branch a Ticket builds into (ADR-0082): its Batch branch when it has one, else main. Fails
# when its Spec can't be read; a Batch branch that can't be read is taken as missing, as before.
base_of() {
  local spec
  spec=$(spec_of "$1") || return 1
  if [ -n "$spec" ] && [ -n "$(head_of "batch/$spec")" ]; then
    echo "batch/$spec"
  else
    echo main
  fi
}

# The head of a branch, or empty when it doesn't exist. On a 404, gh still prints the error's JSON
# on stdout, so only its exit status says whether there's a head.
head_of() {
  local sha
  sha=$("$GH" api "repos/$repo/git/ref/heads/$1" --jq .object.sha 2>/dev/null) || return 0
  printf '%s\n' "$sha"
}

# Whether a path is an Owner path, by owner-paths (see its header): a `+` line wins, and a `-` line
# only lifts the default rule, so an exemption can never open a listed Owner path.
owner_path() {
  local path=$1 line kind pattern
  while IFS= read -r line; do
    kind=${line%% *} pattern=${line#* }
    [ "$kind" = + ] && [[ $path =~ $pattern ]] && return 0
  done < <(grep -E '^[-+] ' "$OWNER_PATHS")
  while IFS= read -r line; do
    kind=${line%% *} pattern=${line#* }
    [ "$kind" = - ] && [[ $path =~ $pattern ]] && return 1
  done < <(grep -E '^[-+] ' "$OWNER_PATHS")
  # Unlisted at a root, or among scripts and tools: the Owner's until the list says otherwise.
  [[ $path != */* || $path =~ ^(apps|packages)/[^/]+/[^/]+$ || $path =~ ^(scripts|tools)/ ]]
}

open_branch() {
  local spec=$1 state main
  state=$("$GH" issue view "$spec" -R "$repo" --json state --jq .state)
  [ "$state" = OPEN ] || later "#$spec: skip (the Spec is closed)"
  ! held "$spec" || later "#$spec: skip (it's waiting for the Owner, \`needs-human\`)"
  [ -z "$(head_of "batch/$spec")" ] || later "#$spec: skip (batch/$spec already exists)"
  main=$("$GH" api "repos/$repo/commits/main" --jq .sha)
  as_merger api -X POST "repos/$repo/git/refs" -f ref="refs/heads/batch/$spec" -f sha="$main" >/dev/null
  say "#$spec: opened batch/$spec at ${main:0:7}"
}

# Closes a Ticket merged into its Batch with the marked comment naming the commit, which the
# Conductor and the dispatcher read as merged into the Batch.
close_merged() { # close_merged <ticket> <spec> <pr> <commit>
  "$GH" issue comment "$1" -R "$repo" --body "$marker
Merged into batch/$2 as $4, from #$3.

<sub>The batch merger, ADR-0082: it is Deployed when its Batch is.</sub>" >/dev/null
  "$GH" issue close "$1" -R "$repo" --reason completed >/dev/null
  # No longer in flight: its Batch carries it (ADR-0082).
  "$GH" issue edit "$1" -R "$repo" --remove-label building >/dev/null || true
  list_in_batch_pr "$@" ||
    echo "::warning::Merged #$1, but couldn't list it in the open Batch pull request of batch/$2: add its row by hand."
}

# What a Ticket merged as, from the batch merger's marked comment, for the Batch pull request's table.
merged_as() {
  "$GH" api --paginate "repos/$repo/issues/$1/comments?per_page=100" \
    --jq "[.[] | select(.user.login == \"github-actions[bot]\" and (.body | startswith(\"$marker\"))) | .body | split(\"\n\")[1]] | last // \"closed by hand\""
}

ticket_row() { printf '| #%s | %s |' "$1" "${2//|/\\|}"; } # ticket_row <ticket> <merged as>

# Adds a Ticket just merged to the table in its open Batch pull request's description, or replaces
# its row. The rest of the description is kept: the Owner may have written in it.
list_in_batch_pr() { # list_in_batch_pr <ticket> <spec> <pr> <commit>
  local open number body row
  open=$("$GH" pr list -R "$repo" --head "batch/$2" --base main --state open --json number,body) || return 1
  number=$(jq -r '.[0].number // empty' <<<"$open")
  [ -n "$number" ] || return 0
  row=$(ticket_row "$1" "Merged into batch/$2 as $4, from #$3.")
  body=$(jq -r --arg ticket "$1" --arg row "$row" '.[0].body | gsub("\r"; "") | split("\n")
    | (index("| Ticket | Merged as |") // error("no Ticket table")) as $top
    # The table ends at the first line after its header that is not a row: one the Owner added
    # further down is theirs.
    | (first(range($top; length + 1) as $i | select((.[$i] // "") | startswith("|") | not) | $i)) as $end
    | (.[$top:$end] | map(startswith("| #\($ticket) |")) | index(true)) as $own
    | if $own != null then .[$top + $own] = $row
      else .[:$end] + [$row] + .[$end:] end
    | join("\n")' <<<"$open") || return 1
  as_merger api -X PATCH "repos/$repo/pulls/$number" -f body="$body" >/dev/null || return 1
  say "#$1: listed in the Batch pull request #$number"
}

merge_ticket() {
  local ticket=$1 sha=$2 state labels spec pr info files owner migrations bad required checks failed mergeable merged ready draft
  state=$("$DISPATCH_SH" --state "$ticket")
  jq -e '.open' <<<"$state" >/dev/null || later "#$ticket: skip (it's closed)"
  labels=$(labels_of "$ticket")
  ! jq -e 'index("needs-human") != null' <<<"$labels" >/dev/null || later "#$ticket: skip (it's waiting for the Owner, \`needs-human\`)"
  spec=$(spec_of "$ticket")
  # Its pull request already merged into the Batch at <sha>: the Owner merged it after a hand-over
  # (the `batch/**` ruleset lets only them and the batch merger write a Batch branch), so it records
  # the merge as its own, whoever's `ready` it was (ADR-0088).
  if [ -n "$spec" ]; then
    pr=$("$GH" api --paginate "repos/$repo/pulls?state=closed&base=batch/$spec&per_page=100" \
      --jq ".[] | select((.head.ref | startswith(\"claude/issue-$ticket-\")) and .merged_at != null and .merge_commit_sha == \"$sha\") | .number" |
      tail -1)
    if [ -n "$pr" ]; then
      close_merged "$ticket" "$spec" "$pr" "$sha"
      say "#$ticket: recorded #$pr's merge into batch/$spec as ${sha:0:7}"
      return 0
    fi
  fi
  if jq -e 'index("user-report") != null' <<<"$labels" >/dev/null; then
    hand_over "$ticket" "it's a user report, so the batch merger doesn't merge it into its Batch (ADR-0074): merge its pull request into the Batch branch yourself, then remove \`needs-human\`$by_hand"
  fi
  if ! jq -e '.ready.approved == true and .ready.nightly != true and (.edited_after_ready | not) and .held == null' \
    <<<"$state" >/dev/null; then
    hand_over "$ticket" "its \`ready\` isn't yours, or it was edited since, so the batch merger doesn't merge it: reread it, label it \`ready\` again, then remove \`needs-human\`."
  fi
  [ -n "$spec" ] || hand_over "$ticket" "it isn't a sub-issue of a Spec, so it has no Batch to merge into: merge its pull request yourself, then remove \`needs-human\`."

  pr=$("$GH" api --paginate "repos/$repo/pulls?state=open&base=batch/$spec&per_page=100" \
    --jq ".[] | select(.head.ref | startswith(\"claude/issue-$ticket-\")) | .number" | sort -n | tail -1)
  [ -n "$pr" ] || later "#$ticket: skip (no open pull request into batch/$spec from claude/issue-$ticket-…)"
  info=$("$GH" api "repos/$repo/pulls/$pr")
  if ! jq -e '.user.login == "claude[bot]"' <<<"$info" >/dev/null; then
    hand_over "$ticket" "pull request #$pr isn't claude[bot]'s, so it isn't the factory's own and the batch merger doesn't merge it: merge it into batch/$spec yourself, then remove \`needs-human\`$by_hand"
  fi
  if ! jq -e --arg repo "$repo" '.head.repo.full_name == $repo' <<<"$info" >/dev/null; then
    hand_over "$ticket" "pull request #$pr is from a fork, so it isn't the factory's own and the batch merger doesn't merge it: merge it into batch/$spec yourself, then remove \`needs-human\`$by_hand"
  fi
  ! jq -e '[.labels[].name] | index("needs-human") != null' <<<"$info" >/dev/null || later "#$ticket: skip (#$pr is waiting for the Owner, \`needs-human\`)"
  [ "$(jq -r .head.sha <<<"$info")" = "$sha" ] || later "#$ticket: skip (#$pr has moved past ${sha:0:7})"
  # A draft is the build's way of saying `pnpm check` still failed; the CI fixer or Rework may have
  # fixed it since. It merges once CI and the review pass on <sha>, and is handed over when they
  # failed rather than waited on, as before (retro #582).
  draft=$(jq -r .draft <<<"$info")
  not_passed() { # not_passed <why>
    if [ "$draft" = true ]; then
      hand_over "$ticket" "pull request #$pr is a draft whose checks or Review haven't passed on ${sha:0:7} ($1), so the batch merger doesn't mark it ready: read why it's a draft in its description, finish it, and merge it into batch/$spec yourself, then remove \`needs-human\`$by_hand"
    fi
    later "#$ticket: wait ($1)"
  }

  # What it changes: no Owner path, and only migrations it can vouch for.
  files=$("$GH" api --paginate "repos/$repo/pulls/$pr/files?per_page=100" \
    --jq '.[] | {filename, previous_filename, status, patch}' | jq -sc .)
  # GitHub lists at most 3,000 of a pull request's files: past that, an Owner path could go unseen.
  if [ "$(jq length <<<"$files")" -ge 3000 ]; then
    hand_over "$ticket" "pull request #$pr changes 3,000 files or more, past what GitHub lists, so the batch merger can't see them all: review it and merge it into batch/$spec yourself, then remove \`needs-human\`$by_hand"
  fi
  owner=$(jq -r '.[] | .filename, (.previous_filename // empty)' <<<"$files" | while IFS= read -r path; do
    ! owner_path "$path" || printf '`%s`\n' "$path"
  done | sort -u | paste -sd, - | sed 's/,/, /g')
  if [ -n "$owner" ]; then
    hand_over "$ticket" "pull request #$pr changes Owner paths ($owner), which never merge into a Batch without you (ADR-0082): review and merge it into batch/$spec yourself, then remove \`needs-human\`$by_hand"
  fi
  migrations=$(jq -c '[.[] | select(.filename | startswith("apps/api/drizzle/"))]' <<<"$files")
  bad=$(jq -r --arg ok "$generated" --arg sql "$not_generated" --arg fk "$fk_actions" --arg identity "$identity" \
    --arg methods "$methods" --arg cast "$cast" --arg calls "^($calls)$" --arg call "$call" \
    --arg before_table "$before_table" --arg odd_call "$odd_call" '
    def using_ok: (gsub($methods; ""; "i") | test("\\bUSING\\b"; "i") | not) or test($cast; "i");
    def calls_ok: gsub($before_table; " 0 "; "i") as $s | ($s | test($odd_call; "i") | not)
      and ([$s | scan($call; "i")[0] | ascii_downcase] | all(test($calls)));
    def vouched: test("^\\s*$") or (test($ok; "i") and (sub(";\\s*$"; "") | contains(";") | not)
      and (test($sql; "i") | not) and (test($identity; "i") | not) and using_ok and calls_ok);
    .[]
    | select((.status != "added")
      or (.filename | test("^apps/api/drizzle/[0-9]{14}_[a-z0-9_]+/(migration\\.sql|snapshot\\.json)$") | not)
      or (.patch == null)
      or ((.filename | endswith(".sql")) and ([.patch | split("\n")[] | select(startswith("+")) | .[1:]] | join("\n")
        | split("--> statement-breakpoint") | map(gsub($fk; ""; "i")) | all(vouched) | not)))
    | "`\(.filename)`"' <<<"$migrations" | paste -sd, - | sed 's/,/, /g')
  if [ -n "$bad" ]; then
    hand_over "$ticket" "pull request #$pr has a migration the batch merger can't vouch for ($bad): only a new folder of what \`drizzle-kit generate\` writes, touching none of identity's tables, merges without you (ADR-0073). Review it and merge it into batch/$spec yourself, then remove \`needs-human\`$by_hand"
  fi

  # Its checks: every one passed, among them those main requires and the browser tests.
  required=$("$GH" api "repos/$repo/rules/branches/main" \
    --jq '[.[] | select(.type == "required_status_checks") | .parameters.required_status_checks[].context]')
  checks=$(check_runs "$sha")
  if ! jq -e --argjson required "$required" 'all(.status == "completed")
      and ([.[].name] as $names | all($required[]; . as $r | $names | index($r) != null))
      and any(.name | startswith("browser"))' <<<"$checks" >/dev/null; then
    later "#$ticket: wait (checks on ${sha:0:7} are still running, or a required check or the browser tests haven't run)"
  fi
  failed=$(failed_checks "$checks")
  [ -z "$failed" ] || not_passed "a check failed on ${sha:0:7}: $failed"

  ready=0
  reviewed_ready "$pr" "$sha" || ready=$?
  [ "$ready" -le 1 ] || return 1
  [ "$ready" -eq 0 ] || not_passed "the reviewer hasn't said ✅ Ready for ${sha:0:7}"
  # Every gate a draft lacked has passed on <sha>: GitHub won't merge a draft, so ready it first.
  if [ "$draft" = true ]; then
    as_merger pr ready "$pr" -R "$repo" >/dev/null
    say "#$ticket: marked draft #$pr ready, its checks and review passed on ${sha:0:7}"
  fi
  # GitHub works mergeability out in the background after the base moves, which every merge into
  # the Batch does: null until it has.
  for _ in 1 2 3 4 5 6 7 8; do
    mergeable=$(jq -r .mergeable <<<"$info")
    [ "$mergeable" = null ] || break
    sleep "$SLEEP"
    info=$("$GH" api "repos/$repo/pulls/$pr")
  done
  [ "$(jq -r .head.sha <<<"$info")" = "$sha" ] || later "#$ticket: skip (#$pr has moved past ${sha:0:7})"
  [ "$mergeable" = true ] || later "#$ticket: wait (GitHub says #$pr's mergeable is $mergeable)"

  # At the head every gate was read on: GitHub refuses the merge if it moved since.
  merged=$(as_merger api -X PUT "repos/$repo/pulls/$pr/merge" -f merge_method=squash -f sha="$sha" --jq .sha)
  [[ $merged =~ ^[0-9a-f]{40}$ ]] || {
    echo "::error::Merged #$pr, but GitHub named no commit."
    return 1
  }
  close_merged "$ticket" "$spec" "$pr" "$merged"
  say "#$ticket: merged #$pr into batch/$spec as ${merged:0:7}"
}

update_branch() {
  local spec=$1 sha=$2 workflows conflicts
  local no_longer="Once every Ticket is closed this no longer holds the Batch: its pull request opens without main (ADR-0128)."
  ! held "$spec" || later "#$spec: skip (it's waiting for the Owner, \`needs-human\`)"
  [ "$(head_of "batch/$spec")" = "$sha" ] || later "#$spec: skip (batch/$spec has moved past ${sha:0:7})"

  # A new repository of its own (clean-merge.sh): nothing but git's merge takes part.
  clean_checkout "batch/$spec" batch-merge
  [ "$(git rev-parse HEAD)" = "$sha" ] || later "#$spec: skip (batch/$spec has moved past ${sha:0:7})"
  if git merge-base --is-ancestor origin/main HEAD; then
    later "#$spec: skip (batch/$spec already contains main)"
  fi
  # Any commit main brings in that changes a workflow, renames by both names: GitHub would refuse
  # the push (see the header), and the Conductor would retry it until the run limits handed it over.
  workflows=$(git log --no-renames --name-only --format= HEAD..origin/main -- .github/workflows/ |
    sed '/^$/d' | sort -u | sed 's/.*/`&`/' | paste -sd, - | sed 's/,/, /g')
  if [ -n "$workflows" ]; then
    hand_over "$spec" "main changed workflows since batch/$spec last took it in ($workflows), and the batch merger's token can't push workflow changes (ADR-0082): merge main into batch/$spec yourself, then remove \`needs-human\`. $no_longer" "$batch_update_marker"
  fi
  if ! merge_main "batch merger"; then
    if [ -z "$MERGE_CONFLICTS" ]; then
      hand_over "$spec" "merging main into batch/$spec failed with no conflicted files (the run's log says why): merge main into batch/$spec yourself, then remove \`needs-human\`."
    fi
    conflicts=$(printf '%s\n' "$MERGE_CONFLICTS" | sed 's/.*/`&`/' | paste -sd, - | sed 's/,/, /g')
    hand_over "$spec" "merging main into batch/$spec conflicts in $conflicts, and the factory resolves conflicts only on its own pull requests (ADR-0082): merge main into batch/$spec yourself, then remove \`needs-human\`. $no_longer" "$batch_update_marker"
  fi
  [ -n "${BATCH_MERGER_TOKEN:-}" ] || {
    echo "::error::No batch merger token."
    return 1
  }
  # If the branch moved while this ran, the push fails and the Conductor asks again.
  push_branch "$BATCH_MERGER_TOKEN" "batch/$spec"
  say "#$spec: merged main into batch/$spec"
}

open_pull_request() {
  local spec=$1 sha=$2 open title tickets body labels release=false
  # Read on its own, so labels GitHub won't list fail the run rather than read as no hold.
  labels=$(labels_of "$spec")
  if jq -e 'index("needs-human") != null' <<<"$labels" >/dev/null; then
    held_by_batch_update "$spec" || later "#$spec: skip (it's waiting for the Owner, \`needs-human\`)"
    release=true
  fi
  [ "$(head_of "batch/$spec")" = "$sha" ] || later "#$spec: skip (batch/$spec has moved past ${sha:0:7})"
  [ -z "$("$GH" pr list -R "$repo" --head "batch/$spec" --base main --state open --json number --jq '.[].number')" ] ||
    later "#$spec: skip (its Batch pull request is already open)"
  tickets=$("$GH" api graphql -F owner="${repo%/*}" -F name="${repo#*/}" -F number="$spec" -f query='
    query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) { title subIssues(first: 100) { nodes { number title state } } }
      }
    }' --jq '.data.repository.issue')
  open=$(jq -r '[.subIssues.nodes[] | select(.state == "OPEN") | "#\(.number)"] | join(", ")' <<<"$tickets")
  [ -z "$open" ] || later "#$spec: skip ($open still open)"
  title=$(jq -r .title <<<"$tickets")

  # Each Ticket with the pull request and commit it merged as, from the batch merger's comment.
  body="Closes #$spec

The Batch of #$spec ([ADR-0082](../blob/main/docs/adr/0082-batch-branches-through-the-conductor.md)): its Tickets, each reviewed and merged into \`batch/$spec\` by the batch merger. Merge it with a merge commit, so each Ticket's commit stays revertible on its own.

| Ticket | Merged as |
| --- | --- |"
  while read -r number; do
    local merged
    merged=$(merged_as "$number")
    body+=$'\n'$(ticket_row "$number" "$merged")
  done < <(jq -r '.subIssues.nodes[].number' <<<"$tickets")

  # Only batch-update's hold, and every Ticket is closed: main isn't needed any more (ADR-0128). Read
  # again last thing, so a hold added since the first read stands. With the job's token: the
  # merger's can't write issues. The comment only explains, so it doesn't stop the pull request.
  if [ "$release" = true ]; then
    held_by_batch_update "$spec" || later "#$spec: skip (it's waiting for the Owner, \`needs-human\`)"
    "$GH" issue edit "$spec" -R "$repo" --remove-label needs-human >/dev/null
    "$GH" issue comment "$spec" -R "$repo" --body "The batch merger removed \`needs-human\`: every Ticket is closed, so main isn't needed before the Batch pull request (ADR-0091), and only its own hand-over for merging main held this Batch (ADR-0128). Taking main in is your call on that pull request." >/dev/null ||
      echo "::warning::Removed needs-human from #$spec, but GitHub refused the comment that says why."
    say "#$spec: removed its own \`needs-human\`, every Ticket is closed"
  fi

  "$GH" label create batch -R "$repo" --color 5319e7 --description "A Batch pull request (ADR-0082)" >/dev/null 2>&1 || true
  as_merger pr create -R "$repo" --base main --head "batch/$spec" --title "Batch: $title" --body "$body" --label batch >/dev/null
  say "#$spec: opened its Batch pull request"
  # Once: a later run finds the pull request open and skips. If this fails, start it by hand
  # (`gh workflow run retro.yml -f parent=<spec> -f batch=true`).
  "$GH" workflow run retro.yml -R "$repo" --ref main -f parent="$spec" -f batch=true
  say "#$spec: started its retrospective"
}

step=${1:-} number=${2:-} sha=${3:-}
[[ $number =~ ^[1-9][0-9]*$ ]] || {
  echo "usage: batch-merge.sh open|merge|update|pr|spec|base <number> [<sha>]" >&2
  exit 2
}
# Each step loads only the helpers it uses: `spec` and `base` run from $RUNNER_TEMP in factory.yml's build
# (test-copied-sources.sh checks what's copied there).
case "$step" in
  open) open_branch "$number" ;;
  merge)
    # shellcheck source=.github/factory/merge-gates.sh
    . "$here/merge-gates.sh"
    merge_ticket "$number" "${sha:?sha}"
    ;;
  update)
    # shellcheck source=.github/factory/clean-merge.sh
    . "$here/clean-merge.sh"
    # shellcheck source=.github/factory/hand-over.sh
    . "$here/hand-over.sh"
    update_branch "$number" "${sha:?sha}"
    ;;
  pr)
    # shellcheck source=.github/factory/hand-over.sh
    . "$here/hand-over.sh"
    open_pull_request "$number" "${sha:?sha}"
    ;;
  spec) spec_of "$number" ;;
  base) base_of "$number" ;;
  *)
    echo "usage: batch-merge.sh open|merge|update|pr|spec|base <number> [<sha>]" >&2
    exit 2
    ;;
esac
