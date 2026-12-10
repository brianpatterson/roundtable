#!/usr/bin/env bash
# Checks the dispatcher's decisions (ADR-0047): each case is a ticket's state and the action it must
# get, then a gate and a sweep end to end against a stand-in gh. Run from anywhere:
# .github/factory/test-dispatch.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

check() { # check <name> <state JSON> <expected action>
  expect "$1" "$3" "$("$here/dispatch.sh" --decide <<<"$2" | jq -r .action)"
}

# A ready ticket the owner labeled, nothing blocking it, nothing in flight. Cases change one thing.
base='{"open":true,"closed":null,"ready":{"approved":true,"age":5},"edited_after_ready":false,"held":null,"answered":false,"building":null,"blockers":[],"others_building":[]}'
with() { jq -c "$1" <<<"$base"; }

check "unblocked, nothing in flight: start" "$base" start
check "labeled by someone other than the owner: ignore" "$(with '.ready.approved = false')" ignore
check "no ready label: ignore" "$(with '.ready = null')" ignore
check "labeled needs-human: ignore" "$(with '.held = "needs-human"')" ignore
check "waiting for answers (needs-info): ignore" "$(with '.held = "needs-info"')" ignore
check "needs-info, answered and relabeled ready: start" "$(with '.answered = true')" start
check "edited by someone else after the label: unlabel" "$(with '.edited_after_ready = true')" unlabel
check "edited after the label and also blocked: unlabel first" "$(with '.edited_after_ready = true | .blockers = [{"number":3,"open":true,"closed":null}]')" unlabel

check "an open blocker: wait" "$(with '.blockers = [{"number":3,"open":true,"closed":null}]')" wait
check "a blocker merged but not deployed: wait" "$(with '.blockers = [{"number":3,"open":false,"closed":"merged"}]')" wait
check "every blocker deployed: start" "$(with '.blockers = [{"number":3,"open":false,"closed":"deployed"},{"number":4,"open":false,"closed":"deployed"}]')" start
check "a blocker closed without a merged pull request: human" "$(with '.blockers = [{"number":3,"open":false,"closed":"unmerged"}]')" human
check "an unmerged blocker outranks an open one" "$(with '.blockers = [{"number":3,"open":true,"closed":null},{"number":4,"open":false,"closed":"unmerged"}]')" human

check "another ticket in flight: queue" "$(with '.others_building = [7]')" queue
# Parked Mutation tickets (ADR-0115): one waiting on the owner frees the nightly lane, two hold it.
check "a mutation ticket, one other parked: start" "$(with '.ready.nightly = true | .parked = [41]')" start
check "a mutation ticket, two others parked: queue" "$(with '.ready.nightly = true | .parked = [41,42]')" queue
check "an owner's ticket, two mutation tickets parked: start" "$(with '.parked = [41,42]')" start
check "a mutation ticket, two parked and one in flight: queue" "$(with '.ready.nightly = true | .parked = [41,42] | .others_building = [7]')" queue
check "blocked and another in flight: wait (the blocker is the reason)" "$(with '.others_building = [7] | .blockers = [{"number":3,"open":true,"closed":null}]')" wait

check "building, just started: ok" "$(with '.building = {"age":10,"has_pr":false}')" ok
check "building with its pull request open: ok" "$(with '.building = {"age":600,"has_pr":true}')" ok
check "building for over 90 minutes with no pull request: stuck" "$(with '.building = {"age":91,"has_pr":false}')" stuck
check "building and handed to a human: ignore, still in flight" "$(with '.building = {"age":600,"has_pr":false} | .held = "needs-human"')" ignore

check "closed and merged, not yet deployed: ok (still in flight)" "$(with '.open = false | .closed = "merged" | .building = {"age":60,"has_pr":false}')" ok
check "closed and deployed: release" "$(with '.open = false | .closed = "deployed" | .building = {"age":60,"has_pr":false}')" release
check "closed without a merged pull request: release" "$(with '.open = false | .closed = "unmerged" | .building = {"age":60,"has_pr":false}')" release
check "closed and never building: ignore" "$(with '.open = false | .closed = "deployed"')" ignore

reason=$("$here/dispatch.sh" --decide <<<"$(with '.blockers = [{"number":3,"open":true,"closed":null},{"number":4,"open":false,"closed":"deployed"}]')" | jq -r .reason)
case "$reason" in *"#3"*"merged and deployed"*) ;; *)
  fail "the reason names the blockers still waited on: got [$reason]"
  ;;
esac
case "$reason" in *"#4"*)
  fail "the reason leaves out a deployed blocker: got [$reason]"
  ;;
esac

# An open blocker nothing will finish (no `ready`, no `building`, no open pull request) still waits,
# but the reason says so: a tracking issue opened after its pull request merged waited forever (#129).
check "an open blocker nothing will finish: still wait" "$(with '.blockers = [{"number":3,"open":true,"closed":null,"active":false}]')" wait
reason=$("$here/dispatch.sh" --decide <<<"$(with '.blockers = [{"number":3,"open":true,"closed":null,"active":false},{"number":4,"open":true,"closed":null,"active":true},{"number":5,"open":false,"closed":"merged","active":false}]')" | jq -r .reason)
case "$reason" in *"Nothing will finish #3:"*"remove the dependency"*) ;; *)
  fail "the reason names the blocker nothing will finish: got [$reason]"
  ;;
esac
case "$reason" in *"finish #3, #4"* | *"finish #3, #5"* | *"finish #4"* | *"finish #5"*)
  fail "the reason calls an active or closed blocker idle: got [$reason]"
  ;;
esac
reason=$("$here/dispatch.sh" --decide <<<"$(with '.blockers = [{"number":3,"open":true,"closed":null,"active":true}]')" | jq -r .reason)
case "$reason" in *"Nothing will finish"*)
  fail "an active blocker is reported as idle: got [$reason]"
  ;;
esac

# A blocker held for the owner (the factory handed it over, or it waits on answers) needs the owner,
# not a `ready` label: the wait says what it is held on, even if it still has `ready`.
reason=$("$here/dispatch.sh" --decide <<<"$(with '.blockers = [{"number":3,"open":true,"closed":null,"active":false,"held":"needs-human"},{"number":4,"open":true,"closed":null,"active":true,"held":"needs-info"}]')" | jq -r .reason)
# shellcheck disable=SC2016 # backticks are Markdown
case "$reason" in *'Waiting on you: #3 (`needs-human`), #4 (`needs-info`). Settle each first'*) ;; *)
  fail "the reason names held blockers with their label: got [$reason]"
  ;;
esac
case "$reason" in *"Nothing will finish"*)
  fail "a held blocker is told to be labeled ready: got [$reason]"
  ;;
esac

# End to end, against a stand-in gh that answers GraphQL per issue from canned JSON and applies
# --jq as gh would. The repo is o/r, owned by o; the latest deploy shipped commit "dep".
#   #10: ready (by o), blocked by #3, which a pull request merged as commit "old", which "dep" includes.
#   #11: ready (by o), blocked by #4, still open and labeled ready.
#   #27: ready (by o), blocked by #7, which the factory handed to a human (needs-human).
#   #26: ready (by o), blocked by #5 (open, unlabeled, no pull request) and #6 (open, a pull request closes it).
#   #12: ready, but labeled by someone else.
#   #13: ready (by o), then its description was edited by "stranger".
#   #14: building, closed by a pull request merged as "new", which "dep" doesn't include yet.
labeled() { printf '{"__typename":"LabeledEvent","createdAt":"%s","label":{"name":"%s"},"actor":{"login":"%s"}}' "$1" "$2" "$3"; }
closed_by() { printf '{"nodes":[{"__typename":"ClosedEvent","closer":{"__typename":"PullRequest","merged":true,"mergeCommit":{"oid":"%s"}}}]}' "$1"; }
issue() { # issue <number> <state> <labels JSON> <timeline nodes JSON> <blockers JSON> [edits JSON] [author]
  jq -n --argjson n "$1" --arg s "$2" --argjson l "$3" --argjson t "$4" --argjson b "$5" --argjson e "${6:-[]}" --arg a "${7:-o}" \
    '{data:{repository:{issue:{number:$n,state:$s,author:{login:$a},labels:{nodes:($l|map({name:.}))},userContentEdits:{nodes:$e},
      timelineItems:{nodes:$t},closedByPullRequestsReferences:{nodes:[]},blockedBy:{nodes:$b}}}}}' >"$work/issue-$1.json"
}
t=2026-11-20T10:00:00Z
issue 10 OPEN '["ready","enhancement"]' "[$(labeled $t ready o)]" "[{\"number\":3,\"state\":\"CLOSED\",\"timelineItems\":$(closed_by old)}]"
issue 11 OPEN '["ready"]' "[$(labeled 2026-11-20T09:00:00Z ready o)]" '[{"number":4,"state":"OPEN","labels":{"nodes":[{"name":"ready"}]},"timelineItems":{"nodes":[]}}]'
issue 27 OPEN '["ready"]' "[$(labeled $t ready o)]" '[{"number":7,"state":"OPEN","labels":{"nodes":[{"name":"needs-human"}]},"closedByPullRequestsReferences":{"nodes":[]},"timelineItems":{"nodes":[]}}]'
issue 26 OPEN '["ready"]' "[$(labeled $t ready o)]" '[{"number":5,"state":"OPEN","labels":{"nodes":[{"name":"enhancement"}]},"closedByPullRequestsReferences":{"nodes":[]},"timelineItems":{"nodes":[]}},{"number":6,"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[{"number":60}]},"timelineItems":{"nodes":[]}}]'
issue 12 OPEN '["ready"]' "[$(labeled $t ready someone)]" '[]'
issue 13 OPEN '["ready"]' "[$(labeled $t ready o)]" '[]' '[{"editedAt":"2026-11-20T11:00:00Z","editor":{"login":"stranger"}},{"editedAt":"2026-11-20T09:00:00Z","editor":{"login":"o"}}]'
renamed() { printf '{"__typename":"RenamedTitleEvent","createdAt":"%s","actor":{"login":"%s"}}' "$1" "$2"; }
issue 15 OPEN '["ready","needs-info"]' "[$(labeled 2026-11-20T09:00:00Z ready o),$(labeled 2026-11-20T09:30:00Z needs-info github-actions),$(labeled $t ready o)]" '[]'
issue 16 OPEN '["ready","needs-human"]' "[$(labeled $t ready o)]" '[]'
issue 17 OPEN '["ready"]' "[$(labeled $t ready o),$(renamed 2026-11-20T11:00:00Z stranger)]" '[]'
issue 18 CLOSED '["building"]' "[$(labeled $t building github-actions),$(jq -c '.nodes[0]' <<<"$(closed_by old)")]" '[]'
issue 19 OPEN '["building","ready"]' "[$(labeled $t ready o),$(labeled $t building github-actions)]" '[]'
unlabeled() { printf '{"__typename":"UnlabeledEvent","createdAt":"%s","label":{"name":"%s"},"actor":{"login":"%s"}}' "$1" "$2" "$3"; }
stranger_edit='[{"editedAt":"2026-11-20T09:30:00Z","editor":{"login":"stranger"}}]'
# #20: ready (by o) later than #10, nothing blocking it. #21: started by the dispatcher (building).
# #22: started, but edited by a stranger after the label. #23 and #24: a stranger edited at 09:30,
# then the label came off and went back on at 10:00; by the owner (#23) or by the workflow (#24).
issue 20 OPEN '["ready"]' "[$(labeled 2026-11-20T12:00:00Z ready o)]" '[]'
issue 21 OPEN '["ready","building"]' "[$(labeled $t ready o),$(labeled 2026-11-20T12:00:00Z building github-actions)]" '[]'
issue 22 OPEN '["ready","building"]' "[$(labeled 2026-11-20T09:00:00Z ready o),$(labeled 2026-11-20T12:00:00Z building github-actions)]" '[]' "$stranger_edit"
issue 23 OPEN '["ready"]' "[$(labeled 2026-11-20T09:00:00Z ready o),$(unlabeled 2026-11-20T09:45:00Z ready o),$(labeled $t ready o)]" '[]' "$stranger_edit"
issue 24 OPEN '["ready"]' "[$(labeled 2026-11-20T09:00:00Z ready o),$(unlabeled 2026-11-20T09:45:00Z ready github-actions),$(labeled $t ready o)]" '[]' "$stranger_edit"
# #25: building; a pull request closed it, then it was reopened and closed by hand.
issue 25 CLOSED '["building"]' "[$(labeled $t building github-actions),$(jq -c '.nodes[0]' <<<"$(closed_by old)"),{\"__typename\":\"ClosedEvent\",\"closer\":null}]" '[]'
# Mutation tickets (ADR-0051): #47 the nightly run opened and labeled itself; #48 is the same, then
# a stranger edited it; #49 is another workflow issue the workflow labeled, without `mutation`; #50
# is labeled `mutation` and `ready` by the workflow, but someone else opened it.
issue 47 OPEN '["mutation","ready"]' "[$(labeled $t mutation github-actions),$(labeled $t ready github-actions)]" '[]' '[]' github-actions
# #46: another like #47, for the nightly lane building several at once (ADR-0123).
issue 46 OPEN '["mutation","ready"]' "[$(labeled $t mutation github-actions),$(labeled $t ready github-actions)]" '[]' '[]' github-actions
issue 48 OPEN '["mutation","ready"]' "[$(labeled $t ready github-actions)]" '[]' "$(jq -c '.[0].editedAt = "2026-11-20T11:00:00Z"' <<<"$stranger_edit")" github-actions
issue 49 OPEN '["architecture","ready"]' "[$(labeled $t ready github-actions)]" '[]' '[]' github-actions
issue 50 OPEN '["mutation","ready"]' "[$(labeled $t ready github-actions)]" '[]' '[]' stranger
# #51: a mutation ticket the nightly run opened, being built. #52: one whose pull request merged as
# "new", which "dep" doesn't include yet (ADR-0080: no longer in flight).
issue 51 OPEN '["mutation","ready","building"]' "[$(labeled $t mutation github-actions),$(labeled $t ready github-actions),$(labeled 2026-11-20T12:00:00Z building github-actions)]" '[]' '[]' github-actions
# #53 is an owner's ticket being built, with its pull request open (#21's, with one).
jq '.data.repository.issue.closedByPullRequestsReferences.nodes = [{number: 98}]' "$work/issue-51.json" >"$work/pr.json" &&
  mv "$work/pr.json" "$work/issue-51.json"
jq '.data.repository.issue.number = 53 | .data.repository.issue.closedByPullRequestsReferences.nodes = [{number: 97}]' \
  "$work/issue-21.json" >"$work/issue-53.json"
issue 52 CLOSED '["mutation","ready","building"]' "[$(labeled $t mutation github-actions),$(labeled $t ready github-actions),$(labeled $t building github-actions),$(jq -c '.nodes[0]' <<<"$(closed_by new)")]" '[]' '[]' github-actions
issue 14 CLOSED '["building"]' "[$(labeled $t building github-actions),$(jq -c '.nodes[0]' <<<"$(closed_by new)")]" '[]'
# Batches (ADR-0082): #60 is a sub-issue of Spec #70, blocked by #61, which the batch merger closed
# merged into batch/70; #62, of the same Spec, by #63, merged into another Batch's branch, not yet
# deployed; #64 by #65, closed by hand with no merger's comment, which still reads as unmerged.
squash=cccccccccccccccccccccccccccccccccccccccc
merged_into() { # merged_into <number> <spec>: a blocker the batch merger closed
  jq -n --argjson n "$1" --arg b "$(printf '<!-- factory-batch-merged -->\nMerged into batch/%s as %s, from #9.' "$2" "$squash")" \
    '{number:$n,state:"CLOSED",timelineItems:{nodes:[{__typename:"ClosedEvent",closer:null}]},
      comments:{nodes:[{author:{login:"someone"},body:"<!-- factory-batch-merged -->\nMerged into batch/70 as x"},{author:{login:"github-actions"},body:$b}]}}'
}
issue 60 OPEN '["ready"]' "[$(labeled $t ready o)]" "[$(merged_into 61 70)]"
issue 62 OPEN '["ready"]' "[$(labeled $t ready o)]" "[$(merged_into 63 80)]"
issue 64 OPEN '["ready"]' "[$(labeled $t ready o)]" '[{"number":65,"state":"CLOSED","timelineItems":{"nodes":[{"__typename":"ClosedEvent","closer":null}]},"comments":{"nodes":[]}}]'
for n in 60 62 64; do
  jq '.data.repository.issue.parent = {number: 70}' "$work/issue-$n.json" >"$work/parent.json" && mv "$work/parent.json" "$work/issue-$n.json"
done
# #54: a mutation ticket being built whose pull request mutation-merge.sh left to the owner (its head
# carries the `mutation-merge` status); #56: one whose pull request is labeled `needs-human`; #55:
# one handed over (`needs-human`, no longer `building`). All are parked (ADR-0115).
jq '.data.repository.issue.number = 54 | .data.repository.issue.closedByPullRequestsReferences.nodes =
  [{number: 96, commits: {nodes: [{commit: {status: {marked: {state: "SUCCESS"}, factory: {state: "SUCCESS"}}}}]}}]' \
  "$work/issue-51.json" >"$work/issue-54.json"
# #59: #54's mark, set before CI and the review finished: the factory is still on it, so not parked.
jq '.data.repository.issue.number = 59 | .data.repository.issue.closedByPullRequestsReferences.nodes[0].commits.nodes[0].commit.status.factory.state = "PENDING"' \
  "$work/issue-54.json" >"$work/issue-59.json"
jq '.data.repository.issue.number = 56 | .data.repository.issue.closedByPullRequestsReferences.nodes =
  [{number: 95, labels: {nodes: [{name: "factory"}, {name: "needs-human"}]}, commits: {nodes: [{commit: {status: null}}]}}]' \
  "$work/issue-51.json" >"$work/issue-56.json"
issue 55 OPEN '["mutation","ready","needs-human"]' "[$(labeled $t mutation github-actions),$(labeled $t ready github-actions)]" '[]' '[]' github-actions
# #57: one the implementer stopped on (`needs-info`, which takes `ready` off): parked. #58: one
# answered and labeled `ready` again: not.
issue 57 OPEN '["mutation","needs-info"]' "[$(labeled $t mutation github-actions),$(labeled $t ready github-actions),$(labeled 2026-11-20T11:00:00Z needs-info github-actions)]" '[]' '[]' github-actions
issue 58 OPEN '["mutation","needs-info","ready"]' "[$(labeled $t mutation github-actions),$(labeled $t ready github-actions),$(labeled 2026-11-20T11:00:00Z needs-info github-actions),$(labeled 2026-11-20T11:30:00Z ready github-actions)]" '[]' '[]' github-actions
# The open `mutation` tickets labeled needs-human, then needs-info, as dispatch.sh lists them.
held() { echo "$1" >"$work/held-needs-human.json" && echo "$2" >"$work/held-needs-info.json"; }
held '[]' '[]'
echo '[{"headSha":"dep"}]' >"$work/deploy.json"
echo '[{"number":10},{"number":11},{"number":12},{"number":13},{"number":17}]' >"$work/ready.json"
echo '[{"number":14}]' >"$work/building.json"
# The dispatcher's last comment on #11 already says it waits on #4: a sweep doesn't repeat it.
jq -n --arg b "$(printf '<!-- factory-dispatch -->\nThe factory will build this later: it is blocked by #4, until each is merged and deployed. It says here when it starts. ADR-0047.')" \
  '[{user:{login:"github-actions[bot]"},body:$b}]' >"$work/comments-11.json"
fake_gh <<'ROUTES'
  "api graphql"*)
    number=$(printf '%s\n' "$@" | sed -n 's/^number=//p')
    [ "$number" != "$FAIL_READ" ] || refuse
    answer "issue-$number.json" ;;
  "run list"*) answer deploy.json ;;
  "issue list"*"--label ready"*) answer ready.json ;;
  "issue list"*"--label building"*) answer building.json ;;
  "issue list"*"--label mutation --label "*) answer "held-$8.json" ;;
  "api repos/o/r/compare/old...dep"*) echo ahead ;;
  "api repos/o/r/issues/11/comments"*) answer comments-11.json ;;
  "issue comment $FAIL_COMMENT "*) record; exit 1 ;;
  "workflow run"*"issue=$FAIL_DISPATCH") record; exit 1 ;;
  "api repos/o/r/compare/"*) echo behind ;;
ROUTES
run() { FAIL_COMMENT=${FAIL_COMMENT:-none} FAIL_READ=${FAIL_READ:-none} FAIL_DISPATCH=${FAIL_DISPATCH:-none} GH=$work/gh GITHUB_REPOSITORY=o/r GITHUB_REPOSITORY_OWNER=o "$here/dispatch.sh" "$@" 2>&1; }

expect "a blocker merged into the ticket's own Batch is done" '[{"number":61,"open":false,"closed":"deployed","active":false,"held":null}]' "$(run --state 60 | jq -c .blockers)"
expect "one merged into another Batch waits for its squash commit to deploy" '"merged"' "$(run --state 62 | jq -c '.blockers[0].closed')"
expect "one closed by hand is still unmerged" '"unmerged"' "$(run --state 64 | jq -c '.blockers[0].closed')"

# #14 is merged but not deployed, so it's in flight: #10 would start but queues behind it.
output=$(DRY_RUN=true run)
expect_in "a merged, undeployed ticket stays in flight" "$output" "#14: ok"
expect_in "an unblocked ticket queues behind the one in flight" "$output" "#10: queue"
expect_in "an open blocker means wait" "$output" "#11: wait"
case "$output" in *"#11: wait"*"Nothing will finish"*) fail "a blocker labeled ready counted as idle: [$output]" ;; esac
expect_in "someone else's ready label is ignored" "$output" "#12: ignore"
expect_in "an edit by someone else after the label sends it back" "$output" "#13: unlabel"
expect_in "a title change by someone else after the label sends it back" "$output" "#17: unlabel"

# A real sweep: #18's work is deployed, so it's released; #19 has built for hours with no pull
# request, so it goes to a human and stops holding the queue; #11 isn't told again what it was told.
echo '[{"number":18},{"number":19}]' >"$work/building.json"
echo '[{"number":11}]' >"$work/ready.json"
: >"$work/calls"
output=$(run)
expect_in "a deployed ticket is released" "$(cat "$work/calls")" "issue edit 18 -R o/r --remove-label building"
expect_in "a stuck ticket leaves the queue" "$(cat "$work/calls")" "issue edit 19 -R o/r --remove-label building"
expect_in "and goes to a human" "$(cat "$work/calls")" "issue edit 19 -R o/r --add-label needs-human"
expect_in "who is told, in the dispatcher's comment" "$(cat "$work/calls")" "issue comment 19 -R o/r --body <!-- factory-dispatch -->"$'\n'"@o, the factory stopped on this ticket"
if grep -q "issue comment 11" "$work/calls"; then
  fail "a waiting ticket was told the same thing twice"
fi
echo '[{"number":10},{"number":11},{"number":12},{"number":13},{"number":17}]' >"$work/ready.json"

# Once #14 is deployed, it's released and the gate starts #10, labeling it building.
echo '[]' >"$work/building.json"
: >"$work/calls"
output=$(GITHUB_OUTPUT=$work/out run --gate 10)
expect_in "the gate starts an unblocked ticket" "$output" "#10: start"
expect_in "the gate starts the build through a dispatch, not the tag-mode job" "$(cat "$work/calls")" "workflow run factory.yml -R o/r --ref main -f issue=10"
expect_in "a started ticket is labeled building" "$(cat "$work/calls")" "issue edit 10 -R o/r --add-label building"

# The gate refuses a blocked ticket and always says why, so the owner sees an answer.
: >"$work/calls"
: >"$work/out"
output=$(GITHUB_OUTPUT=$work/out run --gate 11)
expect_in "the gate holds a blocked ticket" "$output" "#11: wait"
expect_in "the gate comments on a held ticket" "$(cat "$work/calls")" "issue comment 11"
if grep -q "issue=11" "$work/calls"; then
  fail "the gate started a blocked ticket"
fi

# Read from GitHub: #5 has neither label nor pull request, so the wait names it; #6 has a pull
# request that closes it, so it doesn't.
output=$(DRY_RUN=true run --gate 26)
expect_in "a blocker nothing will finish is named" "$output" "Nothing will finish #5:"
case "$output" in *"finish #5, #6"* | *"finish #6"*)
  fail "a blocker an open pull request closes counted as idle: [$output]"
  ;;
esac

output=$(DRY_RUN=true run --gate 27)
# shellcheck disable=SC2016 # backticks are Markdown
expect_in "a blocker held for a human is named with its label" "$output" 'Waiting on you: #7 (`needs-human`).'

# Relabeling `ready` after answering `needs-info` starts it again, and clears `needs-info`.
: >"$work/calls"
: >"$work/out"
output=$(GITHUB_OUTPUT=$work/out run --gate 15)
expect_in "an answered needs-info ticket starts when relabeled" "$output" "#15: start"
expect_in "starting it clears needs-info" "$(cat "$work/calls")" "issue edit 15 -R o/r --add-label building --remove-label needs-info"

# A label the gate won't act on is never silent.
: >"$work/calls"
output=$(GITHUB_OUTPUT=$work/out run --gate 16)
expect_in "the gate ignores a ticket held for a human" "$output" "#16: ignore"
expect_in "and says why" "$(cat "$work/calls")" "issue comment 16"

# The sweep starts the oldest free ticket itself, and the next free one queues behind it.
echo '[]' >"$work/building.json"
echo '[{"number":20},{"number":10}]' >"$work/ready.json"
: >"$work/calls"
output=$(run)
expect_in "the sweep starts the oldest free ticket" "$output" "#10: start"
expect_in "and marks it building" "$(cat "$work/calls")" "issue edit 10 -R o/r --add-label building"
expect_in "by dispatching the implementer from main" "$(cat "$work/calls")" "workflow run factory.yml -R o/r --ref main -f issue=10"
expect_in "the next free ticket queues behind it" "$output" "#20: queue"
if grep -q "issue=20" "$work/calls"; then
  fail "the sweep started two tickets at once"
fi

# A dispatch that fails takes `building` back off and leaves the ticket out of flight, so the next
# free ticket starts in the same sweep, and the failed one is tried again next time.
: >"$work/calls"
output=$(FAIL_DISPATCH=10 run) || true
expect_in "a failed dispatch releases the ticket" "$(cat "$work/calls")" "issue edit 10 -R o/r --remove-label building"
expect_in "and the next free ticket starts instead" "$(cat "$work/calls")" "workflow run factory.yml -R o/r --ref main -f issue=20"

# A started ticket stays in flight even if the comment saying so fails, so nothing starts beside it.
: >"$work/calls"
output=$(FAIL_COMMENT=10 run) || true
expect_in "a started ticket whose comment failed" "$(cat "$work/calls")" "workflow run factory.yml -R o/r --ref main -f issue=10"
if grep -q "issue=20" "$work/calls"; then
  fail "a failed comment let a second ticket start"
fi

# The dispatched run checks the rules again before its agent runs.
: >"$work/out"
output=$(GITHUB_OUTPUT=$work/out run --verify 21)
expect_in "a ticket the dispatcher started is verified" "$(cat "$work/out")" "ok=true"
: >"$work/out"
: >"$work/calls"
output=$(GITHUB_OUTPUT=$work/out run --verify 22)
expect_in "an edit since the label refuses the dispatched run" "$output" "#22: refused"
expect_in "and releases it" "$(cat "$work/calls")" "issue edit 22 -R o/r --remove-label building"
: >"$work/out"
output=$(GITHUB_OUTPUT=$work/out run --verify 20)
expect_in "a ticket the dispatcher didn't mark is refused" "$output" "#20: refused"
if grep -q ok=true "$work/out"; then
  fail "verify passed a ticket that isn't building"
fi

# The approval runs from the owner's first label: relabeling yourself doesn't wash out an edit made
# in between, but a label the workflow removed starts a fresh one.
expect_in "an edit before the owner's own relabel still counts" "$(run --state 23 | jq -c .edited_after_ready)" true
expect_in "an edit before the workflow removed the label doesn't" "$(run --state 24 | jq -c .edited_after_ready)" false

# The gate answers a relabel on a ticket that's already building (#26: #21 with its pull request open).
jq '.data.repository.issue.number = 26 | .data.repository.issue.closedByPullRequestsReferences.nodes = [{number: 99}]' \
  "$work/issue-21.json" >"$work/issue-26.json"
: >"$work/calls"
output=$(GITHUB_OUTPUT=$work/out run --gate 26)
expect_in "relabeling a building ticket is ok" "$output" "#26: ok"
expect_in "and gets an answer" "$(cat "$work/calls")" "issue comment 26"

# What closed an issue is its last close: a pull request's earlier close doesn't count.
expect_in "a reopened issue closed by hand counts as unmerged" "$(run --state 25 | jq -r .closed)" unmerged

# A ticket that can't be read doesn't stop the sweep, and turns the run red. One that's building
# stays in flight, so nothing starts beside it.
echo '[]' >"$work/building.json"
echo '[{"number":11},{"number":10}]' >"$work/ready.json"
: >"$work/calls"
status=0
output=$(FAIL_READ=11 run) || status=$?
expect_in "an unreadable ready ticket is skipped" "$output" "Couldn't read #11"
expect_in "and the rest are still decided" "$output" "#10: start"
[ "$status" -ne 0 ] || fail "a sweep with an unreadable ticket exits 0"
echo '[{"number":21}]' >"$work/building.json"
echo '[{"number":10}]' >"$work/ready.json"
output=$(FAIL_READ=21 run) || true
expect_in "an unreadable building ticket stays in flight" "$output" "#10: queue"

# The nightly mutation run's own ticket is approved by its own label; no other workflow label is.
expect_in "a mutation ticket the workflow opened and labeled is approved" "$(run --state 47 | jq -c .ready.approved)" true
expect_in "and an edit by someone else after that label still counts" "$(run --state 48 | jq -c .edited_after_ready)" true
expect_in "the workflow's label on another kind of issue is not approval" "$(run --state 49 | jq -c .ready.approved)" false
expect_in "nor on a mutation ticket someone else opened" "$(run --state 50 | jq -c .ready.approved)" false
echo '[]' >"$work/building.json"
echo '[{"number":47}]' >"$work/ready.json"
expect_in "a sweep starts the mutation ticket" "$(DRY_RUN=true run)" "#47: start"
echo '[{"number":49}]' >"$work/ready.json"
expect_in "and ignores the other workflow-labeled issue" "$(DRY_RUN=true run)" "#49: ignore"
# The owner's tickets start before the nightly run's, even one labeled later (ADR-0052): #47's
# label is from 10:00, #20's from 12:00.
expect_in "a mutation ticket is marked nightly" "$(run --state 47 | jq -c .ready.nightly)" true
expect_in "an owner's ticket isn't" "$(run --state 20 | jq -c .ready.nightly)" false
# Two lanes (ADR-0080): the owner's builds one ticket at a time, the nightly run's every one at once
# (ADR-0123), and neither waits for the other.
echo '[{"number":47},{"number":20}]' >"$work/ready.json"
output=$(DRY_RUN=true run)
expect_in "the owner's ticket starts" "$output" "#20: start"
expect_in "and so does the mutation ticket, in its own lane" "$output" "#47: start"
echo '[{"number":53}]' >"$work/building.json"
echo '[{"number":47},{"number":20}]' >"$work/ready.json"
output=$(DRY_RUN=true run)
expect_in "an owner's ticket in flight holds the owner's lane" "$output" "#20: queue"
expect_in "and not the nightly lane" "$output" "#47: start"
echo '[{"number":51}]' >"$work/building.json"
echo '[{"number":47},{"number":20}]' >"$work/ready.json"
output=$(DRY_RUN=true run)
expect_in "a mutation ticket in flight holds nothing: the next starts beside it" "$output" "#47: start"
expect_in "nor the owner's lane" "$output" "#20: start"
echo '[]' >"$work/building.json"
echo '[{"number":47},{"number":46},{"number":20}]' >"$work/ready.json"
output=$(DRY_RUN=true run)
expect_in "every mutation ticket starts at once" "$output" "#47: start"
expect_in "both of them" "$output" "#46: start"
echo '[{"number":52}]' >"$work/building.json"
echo '[{"number":47}]' >"$work/ready.json"
output=$(DRY_RUN=true run)
expect_in "a merged mutation ticket isn't in flight, deployed or not" "$output" "#52: merged; a Mutation ticket is in flight only until it's merged"
expect_in "so the next one starts" "$output" "#47: start"
echo '[{"number":21}]' >"$work/building.json"
output=$(FAIL_READ=21 DRY_RUN=true run) || true
expect_in "an unreadable building ticket holds the nightly lane too" "$output" "#47: queue"
echo '[{"number":53},{"number":51}]' >"$work/building.json"
: >"$work/out"
output=$(GITHUB_OUTPUT=$work/out DRY_RUN=true run --verify 51)
expect_in "verify passes a mutation ticket built beside an owner's" "$output" "#51: verified"
grep -q ok=true "$work/out" || fail "verify didn't write ok=true for #51"

# Parked (ADR-0115): a mutation ticket whose pull request waits on the owner frees the nightly lane;
# a second, handed over, holds it again.
expect_in "the owner's turn on its pull request reads as owners_turn" "$(run --state 54 | jq -c .owners_turn)" true
expect_in "a pull request the factory is still on doesn't" "$(run --state 51 | jq -c .owners_turn)" false
expect_in "nor one with neither label nor status" "$(run --state 53 | jq -c .owners_turn)" false
expect_in "a pull request handed over is the owner's turn too" "$(run --state 56 | jq -c .owners_turn)" true
expect_in "the mark without the owner's turn isn't" "$(run --state 59 | jq -c .owners_turn)" false
echo '[{"number":54}]' >"$work/building.json"
echo '[{"number":47}]' >"$work/ready.json"
output=$(DRY_RUN=true run)
expect_in "a mutation ticket waiting on the owner is parked" "$output" "#54: parked"
expect_in "so the next one starts" "$output" "#47: start"
held '[{"number":55}]' '[]'
output=$(DRY_RUN=true run)
expect_in "a handed-over mutation ticket is parked too" "$output" "#55: parked"
expect_in "and two parked hold the nightly lane" "$output" "#47: queue"
expect_in "naming both" "$output" "#54, #55 all wait on you"
echo '[{"number":54}]' >"$work/building.json"
echo '[{"number":20}]' >"$work/ready.json"
expect_in "but not the owner's lane" "$(DRY_RUN=true run)" "#20: start"
echo '[{"number":54},{"number":51}]' >"$work/building.json"
held '[]' '[]'
: >"$work/out"
output=$(GITHUB_OUTPUT=$work/out DRY_RUN=true run --verify 51)
expect_in "verify passes a mutation ticket built beside a parked one" "$output" "#51: verified"
held '[{"number":55}]' '[]'
output=$(GITHUB_OUTPUT=$work/out DRY_RUN=true run --verify 51)
expect_in "and refuses it beside two" "$output" "#51: refused"
# `needs-info` takes `ready` off, but the ticket is still the nightly run's, so it's parked; answered
# and labeled `ready` again, it isn't.
expect_in "a mutation ticket waiting for answers is still the nightly run's" "$(run --state 57 | jq -c .nightly_run)" true
echo '[{"number":54}]' >"$work/building.json"
echo '[{"number":47}]' >"$work/ready.json"
held '[]' '[{"number":57}]'
output=$(DRY_RUN=true run)
expect_in "a mutation ticket waiting for answers is parked" "$output" "#57: parked"
expect_in "so with one more parked, the nightly lane holds" "$output" "#47: queue"
held '[]' '[{"number":58}]'
output=$(DRY_RUN=true run)
case "$output" in *"#58: parked"*) fail "an answered mutation ticket labeled ready again counted as parked: [$output]" ;; esac
expect_in "an answered one isn't parked, so the lane moves on" "$output" "#47: start"
held '[]' '[]'
# A handed-over mutation ticket that can't be read counts as parked: it holds the nightly lane at
# most, never the owner's.
echo '[]' >"$work/building.json"
echo '[{"number":20}]' >"$work/ready.json"
held '[{"number":55}]' '[]'
output=$(FAIL_READ=55 DRY_RUN=true run) || true
expect_in "an unreadable handed-over mutation ticket counts as parked" "$output" "Couldn't read #55; it counts as parked."
expect_in "and leaves the owner's lane free" "$output" "#20: start"
held '[]' '[]'

finish "All dispatcher decisions pass."
