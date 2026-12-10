# shellcheck shell=bash
# Sourced, not run: what a Mutation pull request may change without the Owner (ADR-0080, ADR-0084,
# ADR-0123). mutation-merge.sh decides by it, and CI's `mutation-target` job reads it from main to
# skip the browser tests and image builds on a pull request in scope, so the two never disagree.
#
#   mutation_source <title>              the ticket's file from a Mutation ticket's title, or nothing
#   mutation_disables <files> <source>   how many of <files> are <source> gaining only disable comments
#   mutation_outside <files> <source>    the files out of scope, as "`<file>` (<status>)", comma-separated;
#                                        empty when every one is in scope
#   mutation_flagged <files> <source>    the in-scope files with an added line that $mutation_forbidden
#                                        matches, or no diff at all, as "`<file>`"; empty for none
#   mutation_inert <files> <pr files>    the files of a change to main that could change what a pull
#                                        request's tests run: anything but a module's test file, or
#                                        Stryker comments and blank lines, and any file the pull
#                                        request changes too (two tests in one file are only tested
#                                        together once main is merged in); empty for none
#
# <files> is GitHub's list of a pull request's (or a comparison's) files, as a JSON array of
# {filename, status, patch}. Needs jq.

# The files a Mutation pull request may change without the Owner: a module's own test files. Not
# helpers, setup, configs, apps/api/test/ or e2e/, which every test (or CI) runs.
mutation_scope='^apps/(web|api)/src/.+\.test\.tsx?$'

# Added lines in those files that skip or focus a test, or touch a Stryker comment (a disable is the
# Owner's) or Stryker's reports, which the killed-set check reads (a test that writes one could fake
# it). And, since a test runs on the Owner's laptop with their credentials (ADR-0123), any that
# reaches outside its process: a child process, the filesystem, the network, the environment, or
# code it builds or loads at run time.
mutation_forbidden='\.(skip|todo|only)\b|\b(skipIf|runIf)\b|Stryker|reports/mutation|mutation\.json|killed-set'
# A module that reaches out, imported, required or mocked: Node's own, and the network and
# filesystem clients the apps depend on. Named where it's loaded, so `{ category: 'http' }` isn't.
mutation_forbidden+='|\b(from|import|require|mock|importActual|importMock)\s*\(?\s*['"'"'"](node:)?(child_process|fs|fs/promises|net|http|https|http2|dgram|dns|tls|os|vm|worker_threads|cluster|inspector|module|process|undici|ws|pg|postgres|node-fetch|axios|@effect/platform-node|effect/unstable/(http|process|socket)|better-auth/client)(/[^'"'"'"]*)?['"'"'"]|child_process'
# The environment, however it's reached: `process.env`, `process['env']`, `const { env } = process`,
# and Vite's `import.meta.env`, which Vitest fills from it. Not `process.stdout`, which a test
# quiets or reads, `vi.spyOn(process.stdout, 'write')` included.
mutation_forbidden+='|\bprocess\s*(\.(?!std(out|err)\b)|\[|\))|=\s*process\b(?!\s*\.std(out|err)\b)|\(\s*process\b(?!\s*\.std(out|err)\b)|import\.meta\.env'
# The network, called as a function (not `fake.fetch(`), or taken from a global object (`globalThis`,
# `global`, `window`, `self`; not as a type,
# `typeof globalThis.fetch`, which a fake is written to).
mutation_forbidden+='|(^|[^.\w$])fetch\s*\(|(?<!typeof )\b(globalThis|global|window|self)\s*(\.|\[)\s*['"'"'"]?(fetch|process|require|eval|Function)\b|XMLHttpRequest|WebSocket|EventSource|sendBeacon'
# Files written outside a module's own test.
mutation_forbidden+='|\b(writeFile|appendFile|createWriteStream)\s*\(|\b(writeFile|appendFile|rm|rmdir|unlink|rename|copyFile|symlink|chmod|mkdir)Sync\s*\('
# Code built or loaded at run time. `import('./App')` or `import('i18next')` after `vi.mock` loads
# one named module, as a static import would; a computed one, or a `node:` or `data:` URL, isn't.
mutation_forbidden+='|\beval\b|\bFunction\s*\(|\brequire\s*\(|\bimport\s*\(\s*(?!['"'"'"][@\w./-]+['"'"'"]\s*\))'

# The only change a Mutation pull request may make to the ticket's file without the Owner: added
# disable comments naming their mutators (never `all`), which the disable check tests: a `next-line`
# one or a block `disable`, each with a reason, and a `restore`. This reads lines one at a time; the
# check decides whether each block `disable` has its `restore` (ADR-0084, ADR-0087). And blank lines.
mutation_disable='^\+\s*$|^\+\s*// Stryker (disable (next-line )?(?!(?i:all)\b)[A-Za-z]+(,(?!(?i:all)\b)[A-Za-z]+)*: \S|restore (?!(?i:all)\b)[A-Za-z]+(,(?!(?i:all)\b)[A-Za-z]+)*$)'

# A line of a change to main that changes no code: a Stryker comment, added or removed, or a blank.
mutation_comment='^[-+]\s*($|// Stryker (disable|restore) )'

mutation_source() {
  local title=$1
  if [[ "$title" =~ ^Mutation:\ test\ \`apps/(web|api)/(src/[A-Za-z0-9_./-]+\.tsx?)\`$ ]] && [[ "$title" != *..* ]]; then
    echo "apps/${BASH_REMATCH[1]}/${BASH_REMATCH[2]}"
  fi
}

mutation_disables() {
  jq -r --arg src "$2" --arg ok "$mutation_disable" '[.[] | select(.filename == $src and .status == "modified"
      and .patch != null and ([.patch | split("\n")[] | select(startswith("+"))] | length > 0)
      and ([.patch | split("\n")[] | select(startswith("-") or (startswith("+") and (test($ok) | not)))] | length == 0))]
      | length' <<<"$1"
}

# The files but the ticket's own, when all it gains is disable comments.
mutation_tests() {
  if [ "$(mutation_disables "$1" "$2")" -gt 0 ]; then
    jq -c --arg src "$2" 'map(select(.filename != $src))' <<<"$1"
  else
    echo "$1"
  fi
}

mutation_outside() {
  # A `*.verify.test.*` file is the disable verifier's name (ADR-0084); one of the pull request's
  # own could stand in for its tests.
  mutation_tests "$1" "$2" | jq -r --arg scope "$mutation_scope" '[.[] | select((.status == "added" or .status == "modified")
      and (.filename | test($scope)) and (.filename | test("\\.verify\\.test\\.") | not) | not)
      | "`\(.filename)` (\(.status))"] | join(", ")'
}

mutation_flagged() {
  mutation_tests "$1" "$2" | jq -r --arg bad "$mutation_forbidden" '[.[] | select(.patch == null or
      ([.patch | split("\n")[] | select(startswith("+") and test($bad))] | length > 0)) | "`\(.filename)`"]
      | join(", ")'
}

mutation_inert() {
  jq -r --arg scope "$mutation_scope" --arg ok "$mutation_comment" --argjson mine "$2" '
      [$mine[].filename] as $own | [.[] | select(.filename as $f | ($own | index($f)) != null or
      ((((.filename | test($scope)) and (.status == "added" or .status == "modified" or .status == "removed")) |
      not) and (.patch == null or ([.patch | split("\n")[]
        | select((startswith("+") or startswith("-")) and (test($ok) | not))] | length > 0))))
      | "`\(.filename)`"] | join(", ")' <<<"$1"
}
