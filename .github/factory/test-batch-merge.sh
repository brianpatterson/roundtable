#!/usr/bin/env bash
# Checks the batch merger (ADR-0082): which Ticket pull requests batch-merge.sh merges into their
# Batch, waits on or hands to the Owner, and its other steps (open, update, pr), against a stand-in
# gh and dispatcher and a local origin. Run from anywhere: .github/factory/test-batch-merge.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

# The stand-in dispatcher: `--state <n>` prints state-<n>.json.
cat >"$work/dispatch.sh" <<SH
#!/usr/bin/env bash
cat "$work/state-\$2.json"
SH
chmod +x "$work/dispatch.sh"

# Each write is recorded with the token it was made with: `merger` is the batch merger App's.
fake_gh <<'ROUTES'
  "api -X PUT repos/o/r/pulls/"*"/merge"*) printf '%s %s\n' "$GH_TOKEN" "$CALL" >>"$GH_FIXTURES/calls"; answer merge.json ;;
  "api -X POST"* | "api -X PATCH"* | "pr create"* | "pr ready"* | "workflow run"*) printf '%s %s\n' "$GH_TOKEN" "$CALL" >>"$GH_FIXTURES/calls" ;;
  "issue view 50 -R o/r --json state"*) answer spec-state.json ;;
  "issue view "*"--json labels"*) answer "labels-$3.json" ;;
  "api repos/o/r/git/ref/heads/batch/"*) answer "ref-${2##*/}.json" ;;
  "api repos/o/r/commits/main"*) answer main.json ;;
  "api graphql"*"parent"*) answer parent.json ;;
  "api graphql"*"subIssues"*) answer sub-issues.json ;;
  "api --paginate repos/o/r/pulls?state=open&base=batch/50"*) answer pulls.json ;;
  "api --paginate repos/o/r/pulls?state=closed&base=batch/50"*) answer closed-pulls.json ;;
  "api --paginate repos/o/r/pulls/"*"/files"*) answer files.json ;;
  # Each read counted; pr-52-next.json, when there, is what the next read after this one answers.
  "api repos/o/r/pulls/52") echo x >>"$GH_FIXTURES/reads-52"; answer pr-52.json
    [ ! -f "$GH_FIXTURES/pr-52-next.json" ] || mv "$GH_FIXTURES/pr-52-next.json" "$GH_FIXTURES/pr-52.json" ;;
  "api repos/o/r/pulls/"*) answer "pr-${2##*/}.json" ;;
  "api repos/o/r/rules/branches/main"*) answer rules.json ;;
  "api --paginate repos/o/r/commits/"*"/check-runs"*) answer checks.json ;;
  "api --paginate repos/o/r/issues/"*"/comments"*) n=${3#repos/o/r/issues/}; answer "comments-${n%%/*}.json" ;;
  "api --paginate repos/o/r/issues/"*"/events"*) n=${3#repos/o/r/issues/}; answer "events-${n%%/*}.json" ;;
  "pr list"*) answer pr-list.json ;;
ROUTES

SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
MERGED=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb

# labeled <issue> <names as a JSON list>: its labels, as GitHub lists them.
labeled() { jq -n --argjson names "$2" '{labels: [$names[] | {name: .}]}' >"$work/labels-$1.json"; }

# Ticket #10 of Spec #50, its pull request #52 into batch/50 at SHA, passing every gate; each case
# then breaks one.
good() {
  rm -f "$work"/*.json
  jq -n '{open:true,ready:{approved:true,nightly:false},edited_after_ready:false,held:null}' >"$work/state-10.json"
  labeled 10 '["ready","building","enhancement"]'
  labeled 50 '[]'
  echo '{"data":{"repository":{"issue":{"parent":{"number":50,"labels":{"nodes":[]}}}}}}' >"$work/parent.json"
  jq -n --arg sha "$SHA" '[{number:52,head:{ref:"claude/issue-10-documents"}},{number:51,head:{ref:"claude/issue-11-other"}}]' >"$work/pulls.json"
  echo '[]' >"$work/closed-pulls.json"
  jq -n --arg sha "$SHA" '{number:52,draft:false,mergeable:true,user:{login:"claude[bot]"},labels:[{name:"factory"}],
    head:{ref:"claude/issue-10-documents",sha:$sha,repo:{full_name:"o/r"}}}' >"$work/pr-52.json"
  jq -n '[{filename:"apps/api/src/modules/personas/documents.ts",status:"added",patch:"+export const x = 1;"},
    {filename:"apps/api/drizzle/20261201120000_documents/migration.sql",status:"added",patch:"@@ -0,0 +1 @@\n+CREATE TABLE \"documents\" (\"id\" uuid PRIMARY KEY);"},
    {filename:"apps/api/drizzle/20261201120000_documents/snapshot.json",status:"added",patch:"+{}"},
    {filename:"GLOSSARY.md",status:"modified",patch:"+- **Document**"}]' >"$work/files.json"
  echo '[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"check"},{"context":"analyze (javascript-typescript)"}]}},{"type":"deletion"}]' >"$work/rules.json"
  echo '{"check_runs":[{"name":"check","status":"completed","conclusion":"success"},{"name":"analyze (javascript-typescript)","status":"completed","conclusion":"success"},{"name":"browser (desktop)","status":"completed","conclusion":"success"},{"name":"mutation","status":"completed","conclusion":"skipped"}]}' >"$work/checks.json"
  jq -n --arg b "$(printf '<!-- factory-review -->\n### Factory review: ✅ Ready for you\n\n<sub>Commit %s, reviewed by the factory.</sub>' "$SHA")" \
    '[{user:{login:"github-actions[bot]"},body:$b}]' >"$work/comments-52.json"
  echo '[]' >"$work/comments-10.json"
  echo '[]' >"$work/comments-50.json"
  echo '[]' >"$work/pr-list.json"
  jq -n --arg sha "$MERGED" '{sha:$sha}' >"$work/merge.json"
  rm -f "$work/reads-52"
}
edit() { jq "$2" "$work/$1" >"$work/edit.json" && mv "$work/edit.json" "$work/$1"; }

run() {
  : >"$work/calls"
  GITHUB_REPOSITORY=o/r GITHUB_REPOSITORY_OWNER=o GH=$work/gh GH_TOKEN=job BATCH_MERGER_TOKEN=merger DISPATCH_SH=$work/dispatch.sh SLEEP=0 \
    "$here/batch-merge.sh" "$@" 2>&1
}
calls() { cat "$work/calls"; }

# --- merge ---

good
output=$(run merge 10 "$SHA")
expect_in "every gate holds: merge" "$output" "#10: merged #52 into batch/50 as bbbbbbb"
expect_in "as the batch merger, squashed, at the head every gate was read on" "$(calls)" \
  "merger api -X PUT repos/o/r/pulls/52/merge -f merge_method=squash -f sha=$SHA"
expect_in "closes the Ticket with the marked comment naming the squash commit" "$(calls)" \
  "issue comment 10 -R o/r --body <!-- factory-batch-merged -->
Merged into batch/50 as $MERGED, from #52."
expect_in "as completed" "$(calls)" "issue close 10 -R o/r --reason completed"
expect_in "and takes building off" "$(calls)" "issue edit 10 -R o/r --remove-label building"

expect_out() { [[ $2 != *"$3"* ]] || fail "$1: found [$3] in [$2]"; }

# A Ticket that merges once the Batch pull request is open, as the architecture review's does (the
# review of #907 found #908 missing), joins the table in its description.
batch_pr() { jq -n --arg b "$1" '[{number:60,body:$b}]' >"$work/pr-list.json"; } # batch_pr <body>
table=$'Closes #50\n\n| Ticket | Merged as |\n| --- | --- |'
row="| #10 | Merged into batch/50 as $MERGED, from #52. |"
patched="merger api -X PATCH repos/o/r/pulls/60 -f body="
good
batch_pr "$table"$'\n| #9 | closed by hand |\n\nThe Owner\'s note, about #10.'
output=$(run merge 10 "$SHA")
expect_in "listed in the open Batch pull request, after the last row, the rest kept" "$(calls)" \
  "$patched$table"$'\n| #9 | closed by hand |\n'"$row"$'\n\nThe Owner\'s note, about #10.'
expect_in "and says so" "$output" "#10: listed in the Batch pull request #60"
batch_pr "$table"$'\r\n| #10 | closed by hand |\r\n| #100 | closed by hand |'
run merge 10 "$SHA" >/dev/null
expect_in "a row it already has is replaced, whatever line ends GitHub's editor left" "$(calls)" \
  "$patched$table"$'\n'"$row"$'\n| #100 | closed by hand |'
batch_pr "$table"
run merge 10 "$SHA" >/dev/null
expect_in "a table with no rows yet gets its first" "$(calls)" "$patched$table"$'\n'"$row"
theirs=$'\n\n| Follow-up | Why |\n| --- | --- |\n| #10 | later |'
batch_pr "$table"$'\n| #9 | closed by hand |'"$theirs"
run merge 10 "$SHA" >/dev/null
expect_in "a table the Owner added below is left alone" "$(calls)" \
  "$patched$table"$'\n| #9 | closed by hand |\n'"$row$theirs"
batch_pr 'Rewritten by the Owner.'
status=0 && output=$(run merge 10 "$SHA") || status=$?
expect "a description with no table doesn't fail a merge that's done" 0 "$status"
expect_in "it warns" "$output" "::warning::Merged #10, but couldn't list it"
expect_out "and leaves the description alone" "$(calls)" "api -X PATCH"
echo '[]' >"$work/pr-list.json"
output=$(run merge 10 "$SHA")
expect_out "no Batch pull request yet: nothing to list it in" "$(calls)" "api -X PATCH"
expect_out "and no warning" "$output" "::warning::"

# The Owner merged its pull request into the Batch by hand after a hand-over: the batch merger
# records that merge, which the Conductor starts it on, whatever gate stopped it (ADR-0088).
hand_merged() { # hand_merged <ref> <merged_at> <merge commit>
  jq -n --arg ref "$1" --arg at "$2" --arg sha "$3" \
    '[{number:52,head:{ref:$ref},merged_at:(if $at == "" then null else $at end),merge_commit_sha:$sha}]' >"$work/closed-pulls.json"
}
good
hand_merged claude/issue-10-documents 2026-12-01T12:00:00Z "$MERGED"
labeled 10 '["ready","building","user-report"]'
output=$(run merge 10 "$MERGED")
expect_in "a pull request merged by hand: recorded" "$output" "#10: recorded #52's merge into batch/50 as bbbbbbb"
expect_in "with the marked comment naming its merge commit" "$(calls)" \
  "issue comment 10 -R o/r --body <!-- factory-batch-merged -->
Merged into batch/50 as $MERGED, from #52."
expect_in "the Ticket closed" "$(calls)" "issue close 10 -R o/r --reason completed"
expect_in "and building taken off" "$(calls)" "issue edit 10 -R o/r --remove-label building"
expect_out "nothing merged again" "$(calls)" "pulls/52/merge"
for case in "closed unmerged|claude/issue-10-documents||$MERGED" \
  "another Ticket's|claude/issue-11-other|2026-12-01T12:00:00Z|$MERGED" \
  "merged as another commit|claude/issue-10-documents|2026-12-01T12:00:00Z|$SHA"; do
  IFS='|' read -r what ref at commit <<<"$case"
  good
  hand_merged "$ref" "$at" "$commit"
  edit pulls.json '[]'
  output=$(run merge 10 "$MERGED")
  expect_in "$what: not recorded" "$output" "#10: skip (no open pull request into batch/50"
  expect "$what: nothing written" "" "$(calls)"
done
good
hand_merged claude/issue-10-documents 2026-12-01T12:00:00Z "$MERGED"
labeled 10 '["ready","needs-human"]'
output=$(run merge 10 "$MERGED")
expect_in "still \`needs-human\`: not recorded" "$output" "#10: skip (it's waiting for the Owner"
expect "still \`needs-human\`: nothing written" "" "$(calls)"

# A step that may still pass is left for the Conductor to ask again, with nothing written.
waits() { # waits <what> <expected output>
  local output
  output=$(run merge 10 "$SHA")
  expect_in "$1" "$output" "$2"
  expect "$1: nothing written" "" "$(calls)"
}
good
edit checks.json '.check_runs[0].status = "in_progress" | .check_runs[0].conclusion = null'
waits "a check still running" "#10: wait (checks on aaaaaaa are still running"
good
edit checks.json 'del(.check_runs[1])'
waits "a required check missing" "a required check or the browser tests haven't run"
good
edit checks.json 'del(.check_runs[2])'
waits "no browser tests" "a required check or the browser tests haven't run"
good
edit checks.json '.check_runs[0].conclusion = "failure"'
waits "a check failed" "#10: wait (a check failed on aaaaaaa: check)"
good
edit comments-52.json '.[0].body |= sub("✅ Ready for you"; "✋ Changes needed")'
waits "the review isn't ready" "the reviewer hasn't said ✅ Ready"
# An agent's text posted as the workflow after the review, imitating a ✅: the review is the first.
good
edit comments-52.json '[(.[0] | .body |= sub("✅ Ready for you"; "✋ Changes needed")), .[0]]'
waits "a forged ✅ after the review" "the reviewer hasn't said ✅ Ready"
good
edit comments-52.json '.[0].user.login = "someone"'
waits "a review comment that isn't the workflow's" "the reviewer hasn't said ✅ Ready"
good
edit pr-52.json '.head.sha = "cccccccccccccccccccccccccccccccccccccccc"'
waits "the head moved" "#10: skip (#52 has moved past aaaaaaa)"
good
edit pr-52.json '.mergeable = false'
waits "not mergeable" "mergeable is false"
# GitHub works mergeability out after the base moves: it reads again while it's null.
good
cp "$work/pr-52.json" "$work/pr-52-next.json"
edit pr-52.json '.mergeable = null'
output=$(run merge 10 "$SHA")
expect_in "mergeable null, then true: merged" "$output" "#10: merged #52 into batch/50"
good
edit pr-52.json '.mergeable = null'
waits "mergeable still null after eight more reads" "mergeable is null"
expect "read once, then eight more times" 9 "$(wc -l <"$work/reads-52" | tr -d ' ')"
good
jq '.mergeable = true | .head.sha = "cccccccccccccccccccccccccccccccccccccccc"' "$work/pr-52.json" >"$work/pr-52-next.json"
edit pr-52.json '.mergeable = null'
waits "the head moved while mergeability was worked out" "#10: skip (#52 has moved past aaaaaaa)"
good
echo '[]' >"$work/pulls.json"
waits "no pull request into the Batch" "no open pull request into batch/50"
good
labeled 10 '["ready","needs-human"]'
waits "already handed over" "#10: skip (it's waiting for the Owner"

# A gate the Owner must settle hands the Ticket over, naming why, and merges nothing.
hands_over() { # hands_over <what> <text in the reason>
  local output
  output=$(run merge 10 "$SHA")
  expect_in "$1" "$output" "#10: handed over ("
  expect_in "$1: labeled" "$(calls)" "issue edit 10 -R o/r --add-label needs-human"
  expect_in "$1: says why" "$(calls)" "$2"
  expect_in "$1: to the Owner" "$(calls)" "<!-- factory-batch-merger -->"$'\n'"@o, "
  case "$(calls)" in *merge_method*) fail "$1: merged anyway" ;; esac
}
for path in package.json apps/web/package.json pnpm-lock.yaml .github/workflows/ci.yml .claude/settings.json CLAUDE.md \
  scripts/check-adrs.sh tools/conductor/decide.ts tools/oxlint/x.js apps/web/vite.config.ts apps/web/index.html apps/api/src/server.ts \
  apps/api/src/platform/config/env.ts apps/api/src/modules/identity/auth.ts apps/api/Dockerfile apps/web/stryker.config.mjs \
  apps/web/playwright.config.ts apps/web/e2e/support.ts infra/main.tf deploy/deploy.sh compose.prod.yml .oxlintrc.json \
  new.config.ts apps/web/new.config.ts packages/contract/tsconfig.json packages/contract/src/identity.ts \
  apps/web/src/modules/identity/SignInPage.tsx .vscode/tasks.json docker/postgres-init.sql; do
  good
  edit files.json ". + [{filename:\"$path\",status:\"modified\",patch:\"+x\"}]"
  hands_over "an Owner path: $path" "\`$path\`"
done
# A `-` line lifts only the default rule: one that also matches a `+` line exempts nothing.
good
{ cat "$here/owner-paths"; echo '- ^scripts/'; } >"$work/owner-paths"
edit files.json '. + [{filename:"scripts/check-adrs.sh",status:"modified",patch:"+x"}]'
OWNER_PATHS=$work/owner-paths hands_over "an exemption that overlaps an Owner path" "\`scripts/check-adrs.sh\`"
good
edit files.json '. + [{filename:"apps/web/src/x.ts",previous_filename:"apps/api/src/server.ts",status:"renamed",patch:"+x"}]'
hands_over "a rename from an Owner path" "\`apps/api/src/server.ts\`"
for sql in 'INSERT INTO "skills" VALUES (1);' 'UPDATE "personas" SET "name" = 1;' 'GRANT ALL ON "documents" TO x;' \
  'CREATE FUNCTION f() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql;' 'ALTER TABLE "users" ADD COLUMN "x" text;' 'DO $$ BEGIN END $$;' \
  'DROP TABLE "public"."accounts";' 'CREATE INDEX "sessions_x_idx" ON "sessions" USING btree ("x");' 'DROP INDEX "users_email_unique";' \
  'ALTER TABLE users ADD COLUMN is_admin boolean DEFAULT true;' 'CREATE INDEX x ON public.users (email);' \
  '/* */ ALTER TABLE "users" ADD COLUMN "x" text;' 'CREATE TABLE "x" ("id" uuid); -- a note' \
  'CREATE TABLE "x" AS SELECT * FROM "accounts";' 'ALTER TABLE "documents" RENAME TO "users";' \
  "CREATE ROLE r SUPERUSER LOGIN PASSWORD 'x';" "ALTER USER app PASSWORD 'x';" 'ALTER DATABASE app SET x = 1;' \
  'ALTER SYSTEM SET x = 1;' "CREATE SUBSCRIPTION s CONNECTION 'host=x' PUBLICATION p;" 'SET ROLE r;' \
  "CREATE SERVER s FOREIGN DATA WRAPPER w;" 'ALTER TABLE "documents" OWNER TO r;' \
  'CREATE TABLE "x" ("id" uuid); CREATE ROLE r;' 'COMMENT ON TABLE "documents" IS $$x$$;' \
  "ALTER TABLE \"applications\" ALTER COLUMN \"user_id\" SET DATA TYPE text USING 'u1';" \
  "ALTER TABLE \"documents\" ALTER COLUMN \"x\" SET DATA TYPE text USING '';" \
  'ALTER TABLE "documents" ALTER COLUMN "x" SET DATA TYPE text USING "y"::text;' \
  'ALTER TABLE "documents" ALTER COLUMN "x" SET DATA TYPE text USING "x"::text || "y";' \
  "ALTER TABLE \"documents\" ADD COLUMN \"x\" text DEFAULT pg_read_file('/etc/passwd');" \
  "ALTER TABLE \"documents\" ADD COLUMN \"x\" text DEFAULT \"pg_read_file\"('/etc/passwd');" \
  'ALTER TABLE "documents" ADD COLUMN "x" timestamp DEFAULT pg_catalog.now();' \
  "ALTER TABLE \"documents\" ADD CONSTRAINT \"c\" CHECK (set_config('a', 'b', false) <> '');" \
  'CREATE INDEX "i" ON "documents" USING btree (pg_sleep(1));' \
  'ALTER TABLE "documents" ADD CONSTRAINT "d_fk" FOREIGN KEY ("x") REFERENCES "users"("id") ON DELETE cascade;--> statement-breakpoint
+DELETE FROM "documents";'; do
  good
  jq --arg sql "+$sql" '.[1].patch = $sql' "$work/files.json" >"$work/edit.json" && mv "$work/edit.json" "$work/files.json"
  hands_over "a migration that isn't only generated DDL: $sql" "drizzle-kit generate"
done

# What `drizzle-kit generate` writes for a user-data table: its foreign key to `users` (rule 8)
# refers to identity's table and carries ON DELETE / ON UPDATE actions, and still merges.
patch() { jq -Rs '"@@ -0,0 +1 @@\n" + (rtrimstr("\n") | split("\n") | map("+" + .) | join("\n"))' "$1"; }
good
jq --argjson patch "$(patch "$here/../../apps/api/drizzle/20261126162813_personas/migration.sql")" '.[1].patch = $patch' \
  "$work/files.json" >"$work/edit.json" && mv "$work/edit.json" "$work/files.json"
expect_in "a real generated migration with a foreign key to users merges" "$(run merge 10 "$SHA")" "#10: merged #52"
good
edit files.json '.[1].patch = "@@ -0,0 +1,2 @@\n+CREATE TABLE \"documents\" (\"user_id\" text NOT NULL);--> statement-breakpoint\n+ALTER TABLE \"documents\" ADD CONSTRAINT \"documents_user_id_users_id_fk\" FOREIGN KEY (\"user_id\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE cascade ON UPDATE no action;"'
expect_in "and one in the public schema, with both actions" "$(run merge 10 "$SHA")" "#10: merged #52"
# Forms drizzle writes merge: a column cast to its new type, its defaults, index methods, sizes.
for sql in 'ALTER TABLE "applications" ALTER COLUMN "status" SET DATA TYPE "application_status" USING "status"::"application_status";' \
  'ALTER TABLE "documents" ADD COLUMN "at" timestamp with time zone DEFAULT now() NOT NULL;' \
  'CREATE INDEX "documents_user_id_idx" ON "documents" USING btree ("user_id");' \
  'ALTER TABLE "documents" ADD COLUMN "name" varchar(255);' \
  'ALTER TABLE "documents" ADD CONSTRAINT "documents_name_check" CHECK (char_length("name") <= 200);'; do
  good
  jq --arg sql "+$sql" '.[1].patch = $sql' "$work/files.json" >"$work/edit.json" && mv "$work/edit.json" "$work/files.json"
  expect_in "drizzle's own SQL merges: $sql" "$(run merge 10 "$SHA")" "#10: merged #52"
done
# Every migration in the repository merges, but identity's own and the two with hand-written SQL.
# Identity's are told by their SQL, so a new one needs no edit here: a statement that creates,
# alters or drops one of identity's tables. A foreign key that only REFERENCES users doesn't count.
# This pattern is written apart from batch-merge.sh's on purpose, so each checks the other.
identity_table='^\s*(CREATE|ALTER|DROP)\s+TABLE\s+"(users|sessions|accounts|verifications)"'
replay() {
  local sql=$1 folder
  folder=$(basename "$(dirname "$sql")")
  good
  jq --argjson patch "$(patch "$sql")" '.[1].patch = $patch' "$work/files.json" >"$work/edit.json" && mv "$work/edit.json" "$work/files.json"
  if grep -Eiq "$identity_table" "$sql"; then
    expect_in "the repository's $folder changes identity's tables, so it's the Owner's" "$(run merge 10 "$SHA")" "#10: handed over ("
  else
    case "$folder" in
      *_application_status_rework | *_drop_screening_status)
        expect_in "the repository's $folder has hand-written SQL, so it's the Owner's" "$(run merge 10 "$SHA")" "#10: handed over (" ;;
      *) expect_in "the repository's $folder merges" "$(run merge 10 "$SHA")" "#10: merged #52" ;;
    esac
  fi
}
for sql in "$here"/../../apps/api/drizzle/*/migration.sql; do
  replay "$sql"
done

good
edit files.json '.[1].status = "modified"'
hands_over "an existing migration edited" "migration.sql"
good
edit files.json '. + [{filename:"apps/api/drizzle/meta/_journal.json",status:"added",patch:"+{}"}]'
hands_over "a file in drizzle/ that isn't a migration folder's" "_journal.json"
good
jq '. + [range(3000) | {filename: "apps/web/src/f\(.).ts", status: "added", patch: "+x"}]' "$work/files.json" >"$work/edit.json" && mv "$work/edit.json" "$work/files.json"
hands_over "more files than GitHub lists" "3,000 files or more"
good
edit files.json '. + [range(2995) | {filename: "apps/web/src/f\(.).ts", status: "added", patch: "+x"}]'
expect_in "just under the limit merges" "$(run merge 10 "$SHA")" "#10: merged #52"
good
labeled 10 '["ready","user-report"]'
hands_over "a user report" "user report"
good
edit state-10.json '.edited_after_ready = true'
hands_over "an Approval voided by an edit" "isn't yours, or it was edited"
good
edit state-10.json '.ready.approved = false'
hands_over "a ready that isn't the Owner's" "isn't yours"
good
echo '{"data":{"repository":{"issue":{"parent":{"number":50,"labels":{"nodes":[{"name":"retro"}]}}}}}}' >"$work/parent.json"
hands_over "a Retro's finding is in no Batch" "isn't a sub-issue of a Spec"
good
edit pr-52.json '.user.login = "o"'
hands_over "a pull request that isn't claude[bot]'s" "isn't claude[bot]'s"
good
edit pr-52.json '.head.repo.full_name = "fork/r"'
hands_over "a fork's" "is from a fork"
good
edit pr-52.json '.draft = true | .user.login = "o"'
hands_over "a draft that isn't claude[bot]'s: that reason, not the draft" "isn't claude[bot]'s"

# A draft the build opened because `pnpm check` failed, which the CI fixer or Rework then fixed:
# with CI and the review passed on its head, the batch merger readies it and merges it (retro #582).
good
edit pr-52.json '.draft = true'
output=$(run merge 10 "$SHA")
expect_in "a draft whose gates passed: readied" "$output" "#10: marked draft #52 ready"
expect_in "as the batch merger" "$(calls)" "merger pr ready 52 -R o/r"
expect_in "then merged" "$output" "#10: merged #52 into batch/50 as bbbbbbb"
expect_out "with no hand-over" "$(calls)" "needs-human"
case "$(calls)" in *"pr ready"*"pulls/52/merge"*) ;; *) fail "readied before it merged: $(calls)" ;; esac
good
expect_out "a pull request that isn't a draft isn't readied" "$(run merge 10 "$SHA" >/dev/null; calls)" "pr ready"
# One whose checks failed or whose review isn't ✅ is handed over, saying it's a draft whose checks
# haven't passed, and isn't readied.
good
edit pr-52.json '.draft = true'
edit checks.json '.check_runs[2].conclusion = "failure"'
hands_over "a draft with a failed check" "is a draft whose checks or Review haven't passed on aaaaaaa (a check failed on aaaaaaa: browser (desktop))"
expect_out "a draft with a failed check: not readied" "$(calls)" "pr ready"
good
edit pr-52.json '.draft = true'
edit comments-52.json '.[0].body |= sub("✅ Ready for you"; "✋ Changes needed")'
hands_over "a draft the reviewer hasn't passed" "is a draft whose checks or Review haven't passed on aaaaaaa (the reviewer hasn't said ✅ Ready"
expect_out "a draft the reviewer hasn't passed: not readied" "$(calls)" "pr ready"
# Checks still running may yet pass: it waits, as for any pull request.
good
edit pr-52.json '.draft = true'
edit checks.json '.check_runs[0].status = "in_progress" | .check_runs[0].conclusion = null'
waits "a draft whose checks are still running" "#10: wait (checks on aaaaaaa are still running"
good
edit pr-52.json '.draft = true'
edit files.json '. + [{filename:"apps/web/e2e/support.ts",status:"modified",patch:"+x"}]'
hands_over "a draft that changes an Owner path: that reason" "changes Owner paths (\`apps/web/e2e/support.ts\`)"
expect_out "a draft that changes an Owner path: not readied" "$(calls)" "pr ready"

good
printf '[{"user":{"login":"github-actions[bot]"},"body":"<!-- factory-batch-merger -->\\n@o, pull request #52 changes Owner paths (`package.json`), which never merge into a Batch without you (ADR-0082): review and merge it into batch/50 yourself, then remove `needs-human` and leave the Ticket open: the batch merger then records your merge and closes it."}]' >"$work/comments-10.json"
edit files.json '. + [{filename:"package.json",status:"modified",patch:"+x"}]'
run merge 10 "$SHA" >/dev/null
case "$(calls)" in *"issue comment"*) fail "the same hand-over reason is posted again" ;; esac

# --- open ---

good
echo '{"state":"OPEN"}' >"$work/spec-state.json"
echo "{\"sha\":\"$SHA\"}" >"$work/main.json"
output=$(run open 50)
expect_in "opens the branch" "$output" "#50: opened batch/50 at aaaaaaa"
expect_in "from main's head, as the batch merger" "$(calls)" "merger api -X POST repos/o/r/git/refs -f ref=refs/heads/batch/50 -f sha=$SHA"
echo "{\"object\":{\"sha\":\"$SHA\"}}" >"$work/ref-50.json"
expect_in "not when it exists" "$(run open 50)" "batch/50 already exists"
expect "and writes nothing then" "" "$(calls)"
rm "$work/ref-50.json"
labeled 50 '["needs-human"]'
expect_in "not while the Spec is handed over" "$(run open 50)" "waiting for the Owner"
labeled 50 '[]'
echo '{"state":"CLOSED"}' >"$work/spec-state.json"
expect_in "not for a closed Spec" "$(run open 50)" "the Spec is closed"

# --- pr ---

good
echo "{\"object\":{\"sha\":\"$SHA\"}}" >"$work/ref-50.json"
echo '[]' >"$work/pr-list.json"
echo '{"data":{"repository":{"issue":{"title":"Spec: Documents","subIssues":{"nodes":[{"number":10,"title":"A","state":"CLOSED"},{"number":11,"title":"B","state":"CLOSED"}]}}}}}' >"$work/sub-issues.json"
printf '[{"user":{"login":"github-actions[bot]"},"body":"<!-- factory-batch-merged -->\\nMerged into batch/50 as %s, from #52.\\n\\n<sub>x</sub>"}]' "$MERGED" >"$work/comments-10.json"
echo '[]' >"$work/comments-11.json"
output=$(run pr 50 "$SHA")
expect_in "opens the Batch pull request" "$output" "#50: opened its Batch pull request"
expect_in "as the batch merger, labeled batch, into main" "$(calls)" "merger pr create -R o/r --base main --head batch/50 --title Batch: Spec: Documents"
expect_in "closing the Spec" "$(calls)" "Closes #50"
expect_in "listing each Ticket with what it merged as" "$(calls)" "| #10 | Merged into batch/50 as $MERGED, from #52. |"
expect_in "and one closed by hand" "$(calls)" "| #11 | closed by hand |"
expect_in "labeled" "$(calls)" "--label batch"
expect_in "then starts Retro on the Batch, with the job's token (a dispatch is what it can start)" "$(calls)" \
  "job workflow run retro.yml -R o/r --ref main -f parent=50 -f batch=true"
expect_in "and says so" "$output" "#50: started its retrospective"
jq '.data.repository.issue.subIssues.nodes[1].state = "OPEN"' "$work/sub-issues.json" >"$work/edit.json" && mv "$work/edit.json" "$work/sub-issues.json"
expect_in "not while a Ticket is open" "$(run pr 50 "$SHA")" "#11 still open"
expect "and writes nothing then" "" "$(calls)"
echo '[{"number":60}]' >"$work/pr-list.json"
expect_in "not when it's open already" "$(run pr 50 "$SHA")" "already open"
echo '[]' >"$work/pr-list.json"
expect_in "not when the branch moved" "$(run pr 50 cccccccccccccccccccccccccccccccccccccccc)" "has moved past"
edit sub-issues.json '.data.repository.issue.subIssues.nodes[1].state = "CLOSED"'

# A Spec labeled `needs-human` (ADR-0128). Only batch-update's own hold is taken off, and only once
# every Ticket is closed: label_events and spec_comments say who put it on and what was said since.
event() { # event <labeled|unlabeled> <login> <time>
  jq -n --arg e "$1" --arg by "$2" --arg at "$3" '{event:$e,actor:{login:$by},label:{name:"needs-human"},created_at:$at}'
}
comment() { # comment <login> <time> <body>
  jq -n --arg by "$1" --arg at "$2" --arg b "$3" '{user:{login:$by},created_at:$at,body:$b}'
}
bot='github-actions[bot]'
update_said='<!-- factory-batch-update -->
@o, main changed workflows.'
by_update() { # the Spec held only by batch-update, the state comment edited since
  labeled 50 '["needs-human"]'
  { event labeled "$bot" 2026-12-21T05:23:36Z; } | jq -s . >"$work/events-50.json"
  { comment "$bot" 2026-12-21T01:48:27Z '<!-- factory-state -->
**State:** `needs-human`'
    comment "$bot" 2026-12-21T05:23:37Z "$update_said"; } | jq -s . >"$work/comments-50.json"
}
by_update
output=$(run pr 50 "$SHA")
expect_in "batch-update's own hold, every Ticket closed: taken off" "$(calls)" "issue edit 50 -R o/r --remove-label needs-human"
expect_in "saying why" "$(calls)" "every Ticket is closed, so main isn't needed before the Batch pull request (ADR-0091)"
expect_in "and the Batch pull request opens" "$output" "#50: opened its Batch pull request"
expect "in that order" "issue edit 50|issue comment 50|merger pr create" \
  "$(grep -oE '^(issue (edit|comment) 50|merger pr create)' "$work/calls" | paste -sd'|' -)"

# still_held <what>: skipped, with nothing written.
still_held() {
  expect_in "$1: still waits for the Owner" "$(run pr 50 "$SHA")" "waiting for the Owner"
  expect "$1: writes nothing" "" "$(calls)"
}
by_update
event labeled o 2026-12-21T05:23:36Z | jq -s . >"$work/events-50.json"
still_held "a label the Owner added"
by_update
{ event labeled "$bot" 2026-12-21T05:23:36Z; event unlabeled o 2026-12-21T06:00:00Z
  event labeled o 2026-12-21T07:00:00Z; } | jq -s . >"$work/events-50.json"
still_held "a label the Owner added after batch-update's"
by_update
comment "$bot" 2026-12-21T05:23:37Z '<!-- factory-batch-merger -->
@o, pull request #52 changes Owner paths.' | jq -s . >"$work/comments-50.json"
still_held "an Owner path's hand-over"
by_update
{ comment "$bot" 2026-12-21T05:23:37Z "$update_said"
  comment "$bot" 2026-12-21T06:00:00Z "@o, the factory's guards refused to start the batch-pr Executor."; } | jq -s . >"$work/comments-50.json"
still_held "a second hand-over on top, which leaves no label event"
by_update
{ event labeled "$bot" 2026-12-21T05:23:36Z; event unlabeled o 2026-12-21T06:00:00Z
  event labeled "$bot" 2026-12-21T07:00:00Z; } | jq -s . >"$work/events-50.json"
still_held "a later hold whose own comment is missing"
by_update
comment someone 2026-12-21T05:23:37Z "$update_said" | jq -s . >"$work/comments-50.json"
still_held "a stranger's look-alike comment"
by_update
rm "$work/events-50.json"
still_held "a hold whose events can't be read"
by_update
rm "$work/comments-50.json"
still_held "a hold whose comments can't be read"
by_update
rm "$work/labels-50.json"
status=0 && run pr 50 "$SHA" >/dev/null || status=$?
expect "labels that can't be read fail the run" "1 " "$status $(calls)"
by_update
edit sub-issues.json '.data.repository.issue.subIssues.nodes[1].state = "OPEN"'
expect_in "its own hold stays while a Ticket is open" "$(run pr 50 "$SHA")" "#11 still open"
expect "and nothing is written" "" "$(calls)"

# --- spec ---

good
expect "spec: the Ticket's parent Spec" "50" "$(run spec 10)"
mkdir "$work/alone" && cp "$here/batch-merge.sh" "$work/alone/"
expect "spec: runs with nothing beside it" "50" "$(GITHUB_REPOSITORY=o/r GH=$work/gh "$work/alone/batch-merge.sh" spec 10 2>&1)"
echo '{"data":{"repository":{"issue":{"parent":{"number":50,"labels":{"nodes":[{"name":"retro"}]}}}}}}' >"$work/parent.json"
expect "spec: none for a Retro's finding" "" "$(run spec 10)"
echo '{"data":{"repository":{"issue":{"parent":null}}}}' >"$work/parent.json"
expect "spec: none without a parent" "" "$(run spec 10)"

# --- base ---

good
echo '{"object":{"sha":"'"$SHA"'"}}' >"$work/ref-50.json"
expect "base: the Ticket's Batch branch" "batch/50" "$(run base 10)"
expect "base: runs with nothing beside it" "batch/50" "$(GITHUB_REPOSITORY=o/r GH=$work/gh "$work/alone/batch-merge.sh" base 10 2>&1)"
rm "$work/ref-50.json"
expect "base: main while the Batch branch doesn't exist" "main" "$(run base 10)"
echo '{"data":{"repository":{"issue":{"parent":null}}}}' >"$work/parent.json"
expect "base: main without a Spec (a Mutation ticket)" "main" "$(run base 10)"
rm "$work/parent.json"
status=0 && run base 10 >/dev/null 2>&1 || status=$?
expect "base: fails when the Spec can't be read" 1 "$status"

# --- update, against a local origin ---

# The bare origin is read with --git-dir: a factory agent's sandbox sets safe.bareRepository=explicit,
# which refuses `git -C` into a bare repository (retro #394).
origin=$work/origin.git
seed=$work/seed
git init -q --bare -b main "$origin"
git init -q -b main "$seed"
commit() { # commit <file> <text> <message>
  printf '%s\n' "$2" >"$seed/$1"
  git -C "$seed" add "$1"
  git -C "$seed" -c user.name=t -c user.email=t@t commit -q -m "$3"
}
commit a.txt one "main"
git -C "$seed" push -q "$origin" main
git -C "$seed" switch -q -c batch/50
commit b.txt two "a Ticket"
git -C "$seed" push -q "$origin" batch/50
git -C "$seed" switch -q main
commit c.txt three "main moves on"
git -C "$seed" push -q "$origin" main
head=$(git --git-dir="$origin" rev-parse batch/50)
good
echo "{\"object\":{\"sha\":\"$head\"}}" >"$work/ref-50.json"

update() { REPO_URL=$origin MERGE_DIR=$work/merge-$1 run update 50 "$2"; }
output=$(update 1 "$head")
expect_in "a clean merge of main is pushed" "$output" "#50: merged main into batch/50"
git --git-dir="$origin" merge-base --is-ancestor main batch/50 || fail "batch/50 doesn't contain main after the update"
git --git-dir="$origin" cat-file -e batch/50:b.txt || fail "the Batch lost its Ticket's change"

head=$(git --git-dir="$origin" rev-parse batch/50)
echo "{\"object\":{\"sha\":\"$head\"}}" >"$work/ref-50.json"
expect_in "nothing to do when it contains main" "$(update 2 "$head")" "already contains main"

# Main changes a workflow (renamed, so both names count): the merger's token couldn't push it.
git -C "$seed" switch -q main
mkdir -p "$seed/.github/workflows"
commit .github/workflows/ci.yml "on: push" "main adds a workflow"
git -C "$seed" mv .github/workflows/ci.yml .github/workflows/checks.yml
git -C "$seed" -c user.name=t -c user.email=t@t commit -q -m "main renames it"
git -C "$seed" push -q "$origin" main
output=$(update 5 "$head")
expect_in "main's workflow changes hand the Batch over" "$output" "#50: handed over ("
expect_in "naming each workflow, by both names" "$(calls)" "(\`.github/workflows/checks.yml\`, \`.github/workflows/ci.yml\`)"
expect_in "with batch-update's own marker (ADR-0128)" "$(calls)" "issue comment 50 -R o/r --body <!-- factory-batch-update -->"
# The same again, after the Owner took the label off without merging main: said again, since who
# holds the Spec is read from the comment made with each label.
grep -A9 'issue comment 50' "$work/calls" | sed '1s/^.*--body //' | jq -Rs '[{user:{login:"github-actions[bot]"},body:rtrimstr("\n")}]' >"$work/comments-50.json"
update 7 "$head" >/dev/null
expect_in "and said each time it holds the Batch" "$(calls)" "issue comment 50 -R o/r --body <!-- factory-batch-update -->"
echo '[]' >"$work/comments-50.json"
expect "and pushes nothing" "$head" "$(git --git-dir="$origin" rev-parse batch/50)"
# The Owner takes main in by hand.
git -C "$seed" fetch -q "$origin" batch/50
git -C "$seed" switch -q batch/50
git -C "$seed" reset -q --hard FETCH_HEAD
git -C "$seed" -c user.name=t -c user.email=t@t merge -q --no-edit main
git -C "$seed" push -q "$origin" batch/50
git -C "$seed" switch -q main

# The Batch as the update left it, then a change of its own that main's next commit conflicts with.
git -C "$seed" fetch -q "$origin" batch/50
git -C "$seed" switch -q batch/50
git -C "$seed" reset -q --hard FETCH_HEAD
commit a.txt batch "the Batch changes a.txt"
git -C "$seed" push -q "$origin" batch/50
git -C "$seed" switch -q main
commit a.txt main "main changes a.txt too"
git -C "$seed" push -q "$origin" main
head=$(git --git-dir="$origin" rev-parse batch/50)
echo "{\"object\":{\"sha\":\"$head\"}}" >"$work/ref-50.json"
output=$(update 3 "$head")
expect_in "a conflict hands the Batch over" "$output" "#50: handed over ("
expect_in "naming the files" "$(calls)" "conflicts in \`a.txt\`"
expect_in "with batch-update's own marker too" "$(calls)" "issue comment 50 -R o/r --body <!-- factory-batch-update -->"
expect_in "on the Spec" "$(calls)" "issue edit 50 -R o/r --add-label needs-human"
expect "and pushes nothing" "$head" "$(git --git-dir="$origin" rev-parse batch/50)"
expect_in "not when the branch moved" "$(update 4 cccccccccccccccccccccccccccccccccccccccc)" "has moved past"

# A merge that fails with no conflicted file (here, git told to fast-forward only) says so.
git -C "$seed" switch -q main
commit c.txt main "main moves on"
git -C "$seed" push -q "$origin" main
output=$(GIT_CONFIG_PARAMETERS="'merge.ff'='only'" update 6 "$head")
expect_in "a merge failing without conflicts hands the Batch over" "$output" "#50: handed over ("
expect_in "saying the merge failed, with no empty list of files" "$(calls)" "failed with no conflicted files"
expect_in "a failure no one has read keeps holding the Batch: the merger's other marker" "$(calls)" "issue comment 50 -R o/r --body <!-- factory-batch-merger -->"
expect "and pushes nothing" "$head" "$(git --git-dir="$origin" rev-parse batch/50)"

finish "The batch merger merges, opens, updates and hands over as ADR-0082 says"
