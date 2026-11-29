# 0086. Let the disable check remove the empty files Claude Code's sandbox leaves at the root

- **Status:** Accepted
- **Date:** 2026-11-29
- **Amends:** [ADR-0084](0084-verify-stryker-disables.md) (what the tree may differ from the commit
  by before the last Stryker run)

## Context

[ADR-0084](0084-verify-stryker-disables.md)'s last run starts only once the working tree differs
from the commit by the ticket's file, the agent's `*.verify.test.*` files and what Stryker and Vite
write. Its first two checks, on #331, never got there: both stopped at that rule, on 15 untracked
files at the repository root (`.env`, `.env.local`, `.env.development`, `.env.development.local`,
`.env.production`, `.env.production.local`, `.env.test`, `.env.test.local`, `.gitmodules`, `.npmrc`,
`.yarnrc`, `.yarnrc.yml`, `bunfig.toml`, `package-lock.json`, `yarn.lock`). The verifier had
reported both mutants not killed, so the failed status handed the pull request to the Owner for no
reason, and every Mutation pull request with disable comments would have gone the same way.

The repository neither tracks nor writes any of them, and `sandbox.sh` can't create them: it mounts
the disk read-only and puts `/dev/null` only over paths that already exist. A logged run
([46314273666](https://github.com/brianpatterson/roundtable/actions/runs/46314273666), on #331 after #336 added the logging) settled
where they come from: none was there just before the verifier started, and all 15 were there, empty,
when the last run's step began. So they're made while the Claude action runs the agent's commands in
bubblewrap (`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`, [ADR-0029](0029-software-factory-credential-hardening.md)).
The likely mechanism is that, to protect a name that doesn't exist, bubblewrap must first create an
empty file to mount over, and the file stays after the sandbox exits.

## Options considered

1. **Remove those names when they're empty regular files, then run the tree check.** Pros: an empty
   file holds no setting and no code, so removing it hides nothing, and nothing later in the job
   reads it. Cons: a fixed list, which a new Claude Code version could outgrow; the check would then
   fail closed on the new name, as it did here.
2. **Leave them out of the tree check.** Pros: one pathspec. Cons: an `.npmrc` or `.env` with content
   would pass too, and the reinstall and the last run, outside the agent's sandbox, would read it.
3. **Stop the agent's sandbox from creating them.** The Claude action exposes no setting for it.
4. **Keep failing, and merge by hand.** The check would never merge anything, which is what
   ADR-0084 was for.

## Decision

Before the tree check, `.github/factory/sandbox-placeholders.sh clear` removes each of those 15 names
at the root that is an empty regular file, and logs each name it finds. Content, a symlink or a
directory by one of those names is kept, and the tree check fails on it as before. Like the job's
other scripts, it's copied from main to `$RUNNER_TEMP`, out of the pull request's reach. Its `list`
step, just before the agent, stays: one log line that shows a later run where such a file came from.

## Consequences

- The disable check reaches its last run, and `mutation-merge.sh` can merge a Mutation pull request
  whose disables hold (#331 is the first).
- A tracked file by one of those names, removed by mistake, fails the tree check as a deletion. None
  is tracked now.
- Revisit if the check fails on another name the sandbox leaves: add it to the script's list, once a
  run shows it empty and absent before the agent.
