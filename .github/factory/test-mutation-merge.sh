#!/usr/bin/env bash
# Checks which Mutation pull requests mutation-merge.sh merges, updates, waits on or leaves to the
# Owner (ADR-0080), against a stand-in gh, dispatcher and token exchange.
# Run from anywhere: .github/factory/test-mutation-merge.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

# The stand-in dispatcher: `--state <n>` prints state-<n>.json.
cat >"$work/dispatch.sh" <<'SH'
#!/usr/bin/env bash
cat "$FIXTURES/state-$2.json"
SH
# The stand-in curl: an OIDC token, an App token, and the revoke, each recorded.
cat >"$work/curl" <<'SH'
#!/usr/bin/env bash
printf 'curl %s\n' "$*" >>"$FIXTURES/calls"
case "$*" in
  *audience=*) echo '{"value":"oidc-1"}' ;;
  *exchange*) echo '{"token":"app-1"}' ;;
esac
SH
chmod +x "$work/dispatch.sh" "$work/curl"

fake_gh <<'ROUTES'
  "pr merge"* | "api -X PUT"*) printf '%s %s\n' "${GH_TOKEN:-job}" "$CALL" >>"$GH_FIXTURES/calls" ;;
  "issue comment"*) record ;;
  "pr list"*) answer list.json ;;
  "pr view "*) answer "closing-$3.json" ;;
  "issue view "*) answer "ticket-$3.json" ;;
  "api repos/o/r/commits/"*"/statuses"*) s=${2#repos/o/r/commits/}; answer "statuses-${s%%/*}.json" ;;
  "api repos/o/r/pulls/"*) answer "pr-${2##*/}.json" ;;
  "api --paginate repos/o/r/pulls/"*"/files"*) n=${3#repos/o/r/pulls/}; answer "files-${n%%/*}.json" ;;
  "api repos/o/r/compare/main..."*) answer "compare-${2##*...}.json" ;;
  "api repos/o/r/compare/"*"...main"*) s=${2#repos/o/r/compare/}; answer "gained-${s%%...*}.json" ;;
  "api repos/o/r/actions/runs?head_sha="*) s=${2#*head_sha=}; answer "runs-${s%%&*}.json" ;;
  "api repos/o/r/actions/runs/"*"/artifacts"*) r=${2#repos/o/r/actions/runs/}; answer "artifacts-${r%%/*}.json" ;;
  "api --paginate repos/o/r/commits/"*"/check-runs"*) s=${3#repos/o/r/commits/}; answer "checks-${s%%/*}.json" ;;
  "api repos/o/r/commits/"*"/status"*) s=${2#repos/o/r/commits/}; answer "status-${s%%/*}.json" ;;
  "api --paginate repos/o/r/issues/"*"/comments"*) n=${3#repos/o/r/issues/}; answer "comments-${n%%/*}.json" ;;
ROUTES


# A pull request #<n> for Ticket <n>, head s<n>, that passes every gate; each case then breaks one.
good() {
  local n=$1
  jq -n --argjson n "$n" '{state:"open",draft:false,mergeable:true,user:{login:"claude[bot]"},
    base:{ref:"main"},head:{ref:"claude/issue-\($n)-mutation-a",sha:"s\($n)",repo:{full_name:"o/r"}},labels:[]}' >"$work/pr-$n.json"
  jq -n --argjson n "$n" '{closingIssuesReferences:[{number:$n}]}' >"$work/closing-$n.json"
  echo '{"title":"Mutation: test `apps/web/src/modules/a/A.tsx`"}' >"$work/ticket-$n.json"
  echo '[]' >"$work/statuses-s$n.json"
  jq -n '{open:true,ready:{approved:true,nightly:true},edited_after_ready:false,held:null}' >"$work/state-$n.json"
  jq -n '[{filename:"apps/web/src/modules/a/A.test.tsx",status:"modified",patch:"@@ -1 +1,2 @@\n+  it(\"shows it\", () => {});"}]' >"$work/files-$n.json"
  echo '{"behind_by":0}' >"$work/compare-s$n.json"
  echo '{"check_runs":[{"name":"check","status":"completed","conclusion":"success"},{"name":"mutation","status":"completed","conclusion":"success"},{"name":"browser (desktop)","status":"completed","conclusion":"skipped"}]}' >"$work/checks-s$n.json"
  echo '{"state":"success"}' >"$work/status-s$n.json"
  # CI's run on the head (and a Review's, which isn't CI), with Stryker's report on the file.
  jq -n --argjson n "$n" '{workflow_runs:[{id:(900+$n),name:"Review"},{id:(800+$n),name:"CI"}]}' >"$work/runs-s$n.json"
  jq -n '{artifacts:[{name:"mutation-check",expired:false}]}' >"$work/artifacts-$((800 + n)).json"
  jq -n --arg b "$(printf '<!-- factory-review -->\n### Factory review: ✅ Ready for you\n\n<sub>Commit s%s, reviewed by the factory.</sub>' "$n")" \
    '[{user:{login:"claude[bot]"},body:"<!-- factory-review -->\n### Factory review: ✅ Ready for you <sub>Commit s0</sub>"},
      {user:{login:"github-actions[bot]"},body:$b}]' >"$work/comments-$n.json"
}
edit() { local file=$1; shift; jq "$@" "$work/$file" >"$work/edit.json" && mv "$work/edit.json" "$work/$file"; }

run() {
  : >"$work/calls"
  FIXTURES=$work GITHUB_REPOSITORY=o/r GH=$work/gh DISPATCH_SH=$work/dispatch.sh CURL=$work/curl \
    EXCHANGE_URL=https://x/exchange ACTIONS_ID_TOKEN_REQUEST_TOKEN=t ACTIONS_ID_TOKEN_REQUEST_URL='https://x/oidc?a=1' \
    "$here/mutation-merge.sh" "$@" 2>&1
}
calls() { cat "$work/calls"; }

good 1
output=$(run 1)
expect_in "every gate holds: merge" "$output" "#1: merge (s1"
expect_in "with the App token, at the head it decided on" "$(calls)" "app-1 pr merge 1 -R o/r --squash --match-head-commit s1"
expect_in "and revokes the token" "$(calls)" "curl -q -fsS -o /dev/null -X DELETE"
output=$(DRY_RUN=true run 1)
expect_in "a dry run says it would merge" "$output" "#1: merge"
expect "and writes nothing, nor fetches a token" "" "$(calls)"

# Scope: anything but a module's test files, added or modified, is the Owner's.
good 2
edit files-2.json '. + [{filename:"apps/api/test/helpers.ts",status:"modified",patch:"@@\n+x"}]'
output=$(run 2)
expect_in "a test helper is the Owner's" "$output" '#2: the Owner'"'"'s (it changes more than a module'"'"'s test files: `apps/api/test/helpers.ts` (modified))'
expect_in "and they're told once" "$(calls)" "issue comment 2 -R o/r --body <!-- mutation-merge -->"
# And its head is marked, so the Conductor and dispatch.sh count it as Parked (ADR-0115).
expect_in "and its head is marked as theirs" "$(calls)" "api -X POST repos/o/r/statuses/s2 -f state=success -f context=mutation-merge"
edit statuses-s2.json '. + [{context:"mutation-merge",state:"success",creator:{login:"github-actions[bot]"}}]'
edit comments-2.json '. + [{user:{login:"github-actions[bot]"},body:"<!-- mutation-merge -->\nThe factory won'"'"'t merge this.\n<sub>Head s2.</sub>"}]'
run 2 >/dev/null
expect "not twice for the same head" "" "$(calls)"
good 3
edit files-3.json '.[0].patch = "@@ -1 +1,2 @@\n+    // Stryker disable next-line StringLiteral: never shown"'
expect_in "a Stryker comment is the Owner's" "$(run 3)" "#3: the Owner's (an added line"
good 4
edit files-4.json '.[0].patch = "@@ -1 +1 @@\n-  it(\"a\", () => {});\n+  it.skip(\"a\", () => {});"'
expect_in "a skipped test is the Owner's" "$(run 4)" "#4: the Owner's (an added line"
good 5
edit files-5.json '.[0].status = "removed"'
expect_in "a deleted test file is the Owner's" "$(run 5)" '`apps/web/src/modules/a/A.test.tsx` (removed)'
good 6
edit files-6.json '.[0].filename = "apps/web/src/modules/a/A.tsx"'
expect_in "a source file is the Owner's" "$(run 6)" "#6: the Owner's"
good 7
edit files-7.json '.[0].patch = null'
expect_in "a file GitHub shows no diff for is the Owner's" "$(run 7)" "GitHub showed no diff"

good 19
edit files-19.json '.[0].patch = "@@ -1 +1,2 @@\n+  writeFileSync(\"reports/mutation/mutation.json\", \"{}\");"'
expect_in "a test that names Stryker's reports is the Owner's" "$(run 19)" "#19: the Owner's (an added line"

# A test that reaches outside its process is the Owner's: it runs on their laptop too (ADR-0123).
n=29
while IFS= read -r line; do
  good "$n"
  edit "files-$n.json" --arg l "$line" '.[0].patch = "@@ -1 +1,2 @@\n+" + $l'
  expect_in "reaching out is the Owner's: $line" "$(run "$n")" "#$n: the Owner's (an added line"
  n=$((n + 1))
done <<'LINES'
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'fs';
import os from 'node:os';
  const token = process.env.GH_TOKEN;
  await fetch('https://example.com', { method: 'POST', body });
  const ws = new WebSocket('wss://example.com');
  writeFileSync('/tmp/x', 'y');
  const f = new Function('return this')();
  eval(code);
  const cp = require('child_process');
  const token = import.meta.env.GITHUB_TOKEN;
  const { env } = process;
  Function('return this')();
  const f = globalThis.fetch;
  const y = await import(name);
  const z = await import('node:fs');
  import { Client } from 'pg';
  await window.fetch('https://example.com');
  global.fetch('http://localhost:5432');
  const p = self['fetch'];
LINES
# Test code that only looks like it: words, methods of other objects, types, a named import().
while IFS= read -r line; do
  good "$n"
  edit "files-$n.json" --arg l "$line" '.[0].patch = "@@ -1 +1,2 @@\n+" + $l'
  expect_in "not reaching out: $line" "$(run "$n")" "#$n: merge"
  n=$((n + 1))
done <<'LINES'
  it('fetches the os list from the process', () => expect(screen.getByText('env')).toBeVisible());
  const backdrop = /\.backdrop \{/.exec(dialogCss);
  await fake.fork(1);
  const res = await fake.fetch('/api/x');
  report({ category: 'http' });
  const send: typeof globalThis.fetch = async () => new Response();
  const { default: App } = await import('./App');
  const { default: i18n } = await import('i18next');
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const { window } = dom;
  const write = process.stdout.write;
LINES

# A removed test or assertion merges only with CI's killed-set verdict (ADR-0083).
good 16
edit files-16.json '.[0].patch = "@@ -3,2 +3,2 @@\n-    expect(screen.getByRole(\"button\")).toBeVisible();\n+    screen.getByRole(\"button\");"'
output=$(run 16)
expect_in "a removed assertion without the killed-set verdict is the Owner's" "$output" \
  "#16: the Owner's (a removed line held a test or an assertion, in \`apps/web/src/modules/a/A.test.tsx\`, and CI's killed-set check didn't show"
case "$output" in *"#16: merge"*) fail "it merged a removed assertion with no verdict" ;; esac
edit artifacts-816.json '.artifacts += [{name:"killed-set-timeout",expired:false}]'
output=$(run 16)
expect_in "a killed-set check that ran out of time says so" "$output" \
  "#16: the Owner's (a removed line held a test or an assertion, in \`apps/web/src/modules/a/A.test.tsx\`, and CI's killed-set check ran out of time"
edit artifacts-816.json 'del(.artifacts[] | select(.name == "killed-set-timeout"))'
edit artifacts-816.json '.artifacts += [{name:"killed-set-kept",expired:false}]'
expect_in "with the verdict it merges" "$(run 16)" "#16: merge (s16"
edit artifacts-816.json '.artifacts[1].expired = true'
expect_in "an expired verdict doesn't count" "$(run 16)" "#16: the Owner's (a removed line"
good 17
edit files-17.json '.[0].patch = "@@ -3,3 +3,1 @@\n-  it(\"a\", () => {\n-  });\n+  // gone"'
expect_in "a removed test without the verdict is the Owner's" "$(run 17)" "#17: the Owner's (a removed line held a test"
echo '{"artifacts":[{"name":"killed-set-kept","expired":false}]}' >"$work/artifacts-917.json"
expect_in "nor one on another workflow's run" "$(run 17)" "#17: the Owner's (a removed line held a test"
echo '{"artifacts":[{"name":"mutation-check","expired":false},{"name":"killed-set-kept","expired":false}]}' >"$work/artifacts-817.json"
expect_in "a removed test with the verdict merges" "$(run 17)" "#17: merge"
good 21
edit files-21.json '.[0].patch = "@@ -3 +3 @@\n-  expect(a).toBe(1);\n+  expect(a).toBe(2);"'
rm "$work/artifacts-821.json"
status=0
output=$(run 21) || status=$?
case "$output" in *"#21: merge"* | *"#21: the Owner"*) fail "a failed artifacts read still reached a decision: $output" ;; esac
[ "$status" -ne 0 ] || fail "a failed artifacts read exits 0"
case "$(calls)" in *"pr merge"*) fail "it merged after a failed artifacts read" ;; esac
good 20
edit files-20.json '.[0].patch = "@@ -3 +3 @@\n-  expect(a).toBe(1);\n+  expect(a).toBe(2);"'
echo '{"artifacts":[{"name":"mutation-check","expired":false}]}' >"$work/artifacts-820.json"
echo '{"check_runs":[{"name":"check","status":"in_progress","conclusion":null},{"name":"mutation","status":"in_progress","conclusion":null}]}' >"$work/checks-s20.json"
expect_in "while CI runs, a removed assertion waits rather than going to the Owner" "$(run 20)" "#20: wait (checks are still running"
good 18
edit files-18.json '.[0].patch = "@@ -3 +3 @@\n-  const name = \"a\";\n+  const name = \"b\";"'
expect_in "a removed line that holds neither is fine" "$(run 18)" "#18: merge"

# Disable comments on the ticket's file merge only with the disable check's status (ADR-0084).
disabled() { # disabled <n> <patch of A.tsx>
  good "$1"
  jq --arg p "$2" '. + [{filename:"apps/web/src/modules/a/A.tsx",status:"modified",patch:$p}]' "$work/files-$1.json" >"$work/f.json"
  mv "$work/f.json" "$work/files-$1.json"
}
ok_patch=$'@@ -3,0 +4 @@\n+  // Stryker disable next-line StringLiteral: the title is set before it shows\n@@ -9,0 +11 @@\n+    // Stryker disable next-line ArrayDeclaration,ConditionalExpression: no entry lacks an id'
disabled 22 "$ok_patch"
# Review sets the status before it reviews: with no review of the head yet, the check is still running.
mv "$work/comments-22.json" "$work/reviewed-22.json"
echo '[]' >"$work/comments-22.json"
expect_in "disables before the check has finished: wait" "$(run 22)" "#22: wait (the disable check hasn't finished on s22)"
echo '[{"context":"stryker-disables","state":"success","creator":{"login":"someone"}}]' >"$work/statuses-s22.json"
expect_in "a status someone else set doesn't count" "$(run 22)" "#22: wait (the disable check hasn't finished"
# A ✅ review of the head with no status: the check never ran, and none will come.
mv "$work/reviewed-22.json" "$work/comments-22.json"
echo '[]' >"$work/statuses-s22.json"
expect_in "a review with no disable check is the Owner's" "$(run 22)" \
  "#22: the Owner's (it adds Stryker disable comments to \`apps/web/src/modules/a/A.tsx\`, and the disable check didn't run on this commit"
echo '[{"context":"stryker-disables","state":"failure","creator":{"login":"github-actions[bot]"}}]' >"$work/statuses-s22.json"
expect_in "a failed check the review passed anyway (no verdict) is the Owner's" "$(run 22)" \
  "#22: the Owner's (it adds Stryker disable comments to \`apps/web/src/modules/a/A.tsx\`, and the disable check didn't show"
# A failed check whose review asks for changes is Rework's (ADR-0121), as is one not reviewed yet.
cp "$work/comments-22.json" "$work/reviewed-22.json"
edit comments-22.json 'map(.body |= sub("✅ Ready for you"; "✋ Changes needed"))'
expect_in "a failed check the review asks changes for waits for Rework" "$(run 22)" \
  "#22: wait (the disable check failed on s22: its review asks for changes, or hasn't finished)"
echo '[]' >"$work/comments-22.json"
expect_in "and so does one not reviewed yet" "$(run 22)" "#22: wait (the disable check failed on s22"
mv "$work/reviewed-22.json" "$work/comments-22.json"
echo '[{"context":"stryker-disables","state":"success","creator":{"login":"github-actions[bot]"}}]' >"$work/statuses-s22.json"
expect_in "a passed check merges" "$(run 22)" "#22: merge (s22: tests and checked disable comments"
echo '[{"context":"stryker-disables","state":"failure","creator":{"login":"github-actions[bot]"}},{"context":"stryker-disables","state":"success","creator":{"login":"github-actions[bot]"}}]' >"$work/statuses-s22.json"
expect_in "only the latest counts: a second check's failure beats the first's success" "$(run 22)" "#22: the Owner's (it adds Stryker disable"
for patch in \
  $'@@ -4 +4 @@\n-  return a;\n+  return b;' \
  $'@@ -3,0 +4 @@\n+  // Stryker disable next-line StringLiteral: why\n+  const extra = 1;' \
  $'@@ -3,0 +4 @@\n+  // Stryker disable all: everything' \
  $'@@ -3,0 +4 @@\n+  // Stryker disable All: everything, any case' \
  $'@@ -3,0 +4 @@\n+  // Stryker disable StringLiteral: a block\n@@ -6,0 +8 @@\n+  // Stryker restore StringLiteral: a reason' \
  $'@@ -3,0 +4 @@\n+  // Stryker disable next-line StringLiteral:'; do
  disabled 23 "$patch"
  echo '[{"context":"stryker-disables","state":"success","creator":{"login":"github-actions[bot]"}}]' >"$work/statuses-s23.json"
  expect_in "any other change to the ticket's file is the Owner's: ${patch##*$'\n'}" "$(run 23)" \
    '#23: the Owner'"'"'s (it changes more than a module'"'"'s test files: `apps/web/src/modules/a/A.tsx` (modified))'
done
# A block `disable … restore` pair passes the gate's line-by-line read: whether it holds is the
# check's, so it merges only with the check's status (ADR-0087).
disabled 28 $'@@ -3,0 +4 @@\n+    // Stryker disable ConditionalExpression: no kind falls through\n@@ -9,0 +11 @@\n+    // Stryker restore ConditionalExpression'
expect_in "a block pair waits for the disable check" "$(run 28)" "#28: the Owner's (it adds Stryker disable comments to \`apps/web/src/modules/a/A.tsx\`, and the disable check didn't run on this commit"
echo '[{"context":"stryker-disables","state":"success","creator":{"login":"github-actions[bot]"}}]' >"$work/statuses-s28.json"
expect_in "a block pair the check passed merges" "$(run 28)" "#28: merge (s28: tests and checked disable comments"
good 24
jq '. + [{filename:"apps/web/src/modules/b/B.tsx",status:"modified",patch:"@@ -1,0 +2 @@\n+// Stryker disable next-line StringLiteral: why"}]' "$work/files-24.json" >"$work/f.json" && mv "$work/f.json" "$work/files-24.json"
echo '[{"context":"stryker-disables","state":"success","creator":{"login":"github-actions[bot]"}}]' >"$work/statuses-s24.json"
expect_in "disables in a file other than the ticket's are the Owner's" "$(run 24)" '`apps/web/src/modules/b/B.tsx` (modified)'
disabled 25 "$ok_patch"
echo '{"title":"Mutation: test `apps/web/src/../x/A.tsx`"}' >"$work/ticket-25.json"
expect_in "a ticket title naming no plain file allows no source change" "$(run 25)" "#25: the Owner's (it changes more than"
good 27
edit files-27.json '. + [{filename:"apps/web/src/modules/a/A.verify.test.tsx",status:"added",patch:"@@ -0,0 +1 @@\n+export {};"}]'
expect_in "a file with the verifier's name is the Owner's" "$(run 27)" '`apps/web/src/modules/a/A.verify.test.tsx` (added)'
disabled 26 "$ok_patch"
edit files-26.json '.[0].patch = "@@ -1 +1,2 @@\n+  // Stryker disable next-line StringLiteral: in a test file"'
echo '[{"context":"stryker-disables","state":"success","creator":{"login":"github-actions[bot]"}}]' >"$work/statuses-s26.json"
expect_in "a Stryker comment in a test file is still the Owner's" "$(run 26)" "#26: the Owner's (an added line"

# Which file is the ticket's: CI's mutation-target job, Review's select (which starts the disable check)
# and this gate must read it from the Ticket's title with one pattern, or the check could test one
# file while the gate admits another.
pattern='[[ "$title" =~ ^Mutation:\ test\ \`apps/(web|api)/(src/[A-Za-z0-9_./-]+\.tsx?)\`$ ]] && [[ "$title" != *..* ]]'
for file in "$here/../workflows/ci.yml" "$here/../workflows/review.yml" "$here/mutation-scope.sh"; do
  grep -qF -- "$pattern" "$file" || fail "$(basename "$file") doesn't read the ticket's file with the shared pattern"
done

# Which comments count as checkable disables: this gate's `disable` (a jq regex) and the check's
# `classify` (tools/stryker/disables.mjs) must accept the same lines. If they drifted, the check would
# list a comment the gate admits as `other` (a failed status), or the reverse, and every such pull
# request would quietly go to the Owner. Whether a block `disable` has its `restore` is the check's
# alone: the gate reads lines one at a time.
gate_disable=$(sed -n "s/^mutation_disable='\(.*\)'$/\1/p" "$here/mutation-scope.sh")
[ -n "$gate_disable" ] || fail "mutation-scope.sh has no disable pattern"
while IFS= read -r sample; do
  gate=$(jq -rn --arg re "$gate_disable" --arg l "+$sample" '$l | test($re)')
  # Both through the environment: the module reads argv[1] to tell whether it runs as the CLI.
  check=$(DISABLES_MJS="$here/../../tools/stryker/disables.mjs" SAMPLE="$sample" node --input-type=module -e '
    const { classify } = await import(process.env.DISABLES_MJS);
    console.log(classify(process.env.SAMPLE) !== undefined);')
  expect "the gate and the check agree on: $sample" "$check" "$gate"
done <<'SAMPLES'
// Stryker disable next-line StringLiteral: the title is set first
    // Stryker disable next-line ArrayDeclaration,ConditionalExpression: no entry lacks an id
	// Stryker disable next-line StringLiteral: a tab before it
// Stryker disable next-line StringLiteral:
// Stryker disable next-line StringLiteral:  two spaces
// Stryker disable next-line StringLiteral no colon
// Stryker disable next-line: no mutator
// Stryker disable next-line String-Literal: a dash
// Stryker disable next-line StringLiteral, ConditionalExpression: a space in the list
// Stryker disable next-line all: everything
// Stryker disable all: a block
// Stryker disable All: a block, any case
// Stryker disable next-line StringLiteral,ALL: all among others
// Stryker disable StringLiteral: a block
    // Stryker disable ConditionalExpression,StringLiteral: a block of two
// Stryker disable StringLiteral:
// Stryker disable StringLiteral no colon
// Stryker restore StringLiteral
    // Stryker restore ConditionalExpression,StringLiteral
// Stryker restore StringLiteral: a reason
// Stryker restore StringLiteral 
// Stryker restore all
// Stryker restore
//Stryker disable next-line StringLiteral: no space
const a = 1; // Stryker disable next-line StringLiteral: after code
/* Stryker disable next-line StringLiteral: a block comment */
SAMPLES

# Up to date: one behind main gets main merged in, with the App token, and nothing else.
good 8
echo '{"behind_by":2}' >"$work/compare-s8.json"
printf '%s\n' '{"files":[{"filename":"apps/web/src/modules/b/B.tsx","status":"modified","patch":"@@ -1 +1 @@\n-  return a;\n+  return b;"}]}' >"$work/gained-s8.json"
output=$(run 8)
expect_in "behind main: update" "$output" "#8: update (it's 2 commit(s) behind main"
expect_in "with the App token, at the head it decided on" "$(calls)" "app-1 api -X PUT repos/o/r/pulls/8/update-branch -f expected_head_sha=s8"
case "$(calls)" in *"pr merge"*) fail "it merged a pull request behind main" ;; esac

# Behind main only by other Mutation merges: their tests and Stryker comments change no code this
# pull request's tests run against, so it merges as it is (ADR-0123).
good 28
echo '{"behind_by":2}' >"$work/compare-s28.json"
printf '%s\n' '{"files":[{"filename":"apps/web/src/modules/b/B.test.tsx","status":"modified","patch":"@@ -1 +1,2 @@\n+  it(\"b\", () => {});"},
  {"filename":"apps/web/src/modules/b/B.tsx","status":"modified","patch":"@@ -1 +1,2 @@\n+  // Stryker disable next-line StringLiteral: never shown\n+"},
  {"filename":"apps/api/src/modules/c/c.test.ts","status":"added","patch":"@@ -0,0 +1 @@\n+it(\"c\", () => {});"}]}' >"$work/gained-s28.json"
output=$(run 28)
expect_in "behind only by tests and Stryker comments: no update" "$output" "#28: current (2 commit(s) behind main, all of them tests and Stryker comments"
expect_in "and it merges" "$output" "#28: merge (s28"
case "$(calls)" in *update-branch*) fail "it updated a pull request behind main only by tests" ;; esac
edit gained-s28.json '.files[1].patch += "\n+  const x = 1;"'
expect_in "a code line beside the comment: update" "$(run 28)" "#28: update (it's 2 commit(s) behind main"
edit gained-s28.json '.files[1].patch = null'
expect_in "a file GitHub shows no diff for: update" "$(run 28)" "#28: update"
jq -n '{files:[range(300) | {filename:"apps/web/src/modules/b/B\(.).test.tsx",status:"added",patch:"@@\n+x"}]}' >"$work/gained-s28.json"
expect_in "300 files, as many as GitHub lists: update" "$(run 28)" "#28: update"
printf '%s\n' '{"files":[{"filename":"apps/web/src/test-setup.ts","status":"modified","patch":"@@ -1 +1 @@\n+  // Stryker disable next-line StringLiteral: x"}]}' >"$work/gained-s28.json"
expect_in "a Stryker comment changes no code wherever it is: no update" "$(run 28)" "#28: current"
printf '%s\n' '{"files":[{"filename":"apps/web/src/modules/a/A.test.tsx","status":"modified","patch":"@@ -9 +9,2 @@\n+  it(\"b\", () => {});"}]}' >"$work/gained-s28.json"
expect_in "main gained a test in a file this one changes too: update, so they're tested together" "$(run 28)" "#28: update"

# Waits: checks, status, Review, mergeability.
good 9
edit checks-s9.json '.check_runs[1].status = "in_progress" | .check_runs[1].conclusion = null'
expect_in "a check still running: wait" "$(run 9)" "#9: wait (checks are still running"
edit checks-s9.json '.check_runs |= map(select(.name != "mutation"))'
expect_in "no mutation check: wait" "$(run 9)" "#9: wait (checks are still running, or CI's check and mutation haven't run)"
good 9
edit checks-s9.json '.check_runs[0].conclusion = "failure"'
expect_in "a failed check: wait" "$(run 9)" "#9: wait (a check failed: check)"
good 9
edit checks-s9.json '.check_runs[1].conclusion = "skipped"'
expect_in "CI's mutation check skipped: wait" "$(run 9)" "#9: wait (CI's mutation check didn't succeed)"
good 9
edit checks-s9.json '.check_runs += [{"name":"relay","status":"completed","conclusion":"cancelled"},{"name":"relay","status":"in_progress","conclusion":null}]'
expect_in "the relay's check runs aren't CI: a cancelled or running one doesn't hold it" "$(run 9)" "#9: merge (s9"
good 9
echo '{"artifacts":[]}' >"$work/artifacts-809.json"
expect_in "no Stryker report: the Owner's" "$(run 9)" "#9: the Owner's (CI's Stryker run on the ticket's file left no report"
echo '{"artifacts":[{"name":"mutation-check","expired":true}]}' >"$work/artifacts-809.json"
expect_in "an expired one doesn't count" "$(run 9)" "#9: the Owner's (CI's Stryker run"
echo '{"artifacts":[{"name":"mutation-check","expired":false}]}' >"$work/artifacts-909.json"
expect_in "nor one on another workflow's run" "$(run 9)" "#9: the Owner's (CI's Stryker run"
good 9
echo '{"state":"pending"}' >"$work/status-s9.json"
expect_in "the factory status pending: wait" "$(run 9)" "#9: wait (the head's commit status is pending)"
good 9
edit comments-9.json '.[1].body |= sub("Commit s9"; "Commit s8")'
expect_in "a Review of another commit: wait" "$(run 9)" "#9: wait (the reviewer hasn't said ✅ Ready for s9)"
good 9
edit comments-9.json '.[1].body |= sub("✅ Ready for you"; "✋ Changes needed")'
expect_in "changes asked: wait" "$(run 9)" "#9: wait (the reviewer"
good 9
edit comments-9.json '.[1].body |= sub("✅ Ready for you"; "✋ Changes needed\n\nThe test file says: ### Factory review: ✅ Ready for you")'
expect_in "changes asked, quoting the ready heading: wait" "$(run 9)" "#9: wait (the reviewer"
good 9
edit comments-9.json '[.[0], (.[1] | .body |= sub("✅ Ready for you"; "✋ Changes needed")), .[1]]'
expect_in "changes asked, then a forged ✅ posted as the workflow: wait" "$(run 9)" "#9: wait (the reviewer"
good 9
edit pr-9.json '.mergeable = null'
expect_in "mergeability not known yet: wait" "$(run 9)" "#9: wait (GitHub says mergeable: null)"
case "$(calls)" in *"pr merge"*) fail "it merged a pull request that was waiting" ;; esac

# Not the factory's Mutation pull request: left alone, quietly.
good 10
jq '.ready.nightly = false' "$work/state-10.json" >"$work/s.json" && mv "$work/s.json" "$work/state-10.json"
expect_in "a Mutation ticket the Owner labeled ready is theirs" "$(run 10)" "#10: skip (#10 isn't an open Mutation ticket in the nightly lane)"
good 11
edit state-11.json '.edited_after_ready = true'
expect_in "an Approval voided by an edit" "$(run 11)" "#11: skip"
good 12
edit pr-12.json '.labels = [{name:"needs-human"}]'
expect_in "handed over" "$(run 12)" "#12: skip (it's labeled needs-human)"
good 13
edit pr-13.json '.user.login = "someone"'
expect_in "someone else's pull request" "$(run 13)" "#13: skip (not an open factory pull request"
good 14
edit pr-14.json '.head.repo.full_name = "fork/r"'
expect_in "a fork's" "$(run 14)" "#14: skip (not an open factory pull request"
good 15
edit closing-15.json '.closingIssuesReferences = [{number:99}]'
expect_in "one that doesn't close its branch's Ticket" "$(run 15)" "#15: skip (it doesn't close #15)"
expect "none of those writes anything" "" "$(calls | grep -v '^curl' || true)"

# The sweep decides every open pull request claude[bot] opened, and goes on past one it can't read.
echo '[{"number":1},{"number":404},{"number":13}]' >"$work/list.json"
status=0
output=$(run) || status=$?
expect_in "the sweep merges #1" "$output" "#1: merge"
expect_in "and reports the one it couldn't read" "$output" "Couldn't decide #404"
expect_in "and still decides the rest" "$output" "#13: skip"
[ "$status" -ne 0 ] || fail "a sweep with an unreadable pull request exits 0"

finish "mutation-merge.sh merges only Mutation pull requests of tests (and checked disable comments) that are up to date, green, reviewed and keep the killed set"
