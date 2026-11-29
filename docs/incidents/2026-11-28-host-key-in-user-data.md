# 2026-11-28: The SSH host private key was in the droplet's user_data

**Impact:** none known. No one is known to have read the key. Fixing it took a droplet
replacement: under 10 minutes of downtime on 2026-11-29, from destroying the old droplet until
the redeploy finished.
**Status:** resolved. Advisory [GHSA-x4hr-58gj-7hqx](https://github.com/brianpatterson/roundtable/security/advisories/GHSA-x4hr-58gj-7hqx)
(low), fixed in `088d82a`, and the host key rotated.

## What happened

1. The nightly security auditor ([ADR-0036](../adr/0036-weekly-security-audit.md)) filed a draft
   advisory: `infra/main.tf` passed the SSH host key's private half into the cloud-init template,
   which wrote it under `ssh_keys.ed25519_private` in the droplet's `user_data`.
2. DigitalOcean keeps a droplet's `user_data` for the droplet's lifetime. It serves it without
   authentication at `http://169.254.169.254/metadata/v1/user-data` to any process on the
   droplet, the app's containers included, and through the API to any token that can read
   droplets.
3. Whoever read it could pose as the production server to the deploy and backup jobs, which pin
   this key in `DEPLOY_KNOWN_HOSTS` ([ADR-0014](../adr/0014-push-based-deploys.md)).
4. There was no known path to it: the API makes outbound requests only to fixed URLs, and nothing
   else on the server fetches a URL it's given. That is why the advisory was rated low.

## Root cause

`infra/keys.tf` said the generated private keys "live only in OpenTofu state". For the host key
that was false: `user_data` is a second copy that lasts the droplet's lifetime, and any process on
the droplet can read it. cloud-init's `ssh_keys` makes it easy to supply a fixed key, and the
metadata service reads like setup-time plumbing rather than something served to anything on the
droplet.

## Why the checks didn't catch it

- `infra/test-cloud-init.sh` checked that the private key **arrived** intact; nothing checked
  where else it went.
- The comment in `keys.tf` stated the intended property, so a reader took it as true.

## What changed

- **No private key in `user_data`.** cloud-init now carries public keys only. The server boots
  with a throwaway ed25519 host key, and `terraform_data.host_key` in `infra/main.tf` logs in as
  `ops` after cloud-init finishes and installs the fixed key (mode 600, root), then restarts sshd.
  It runs again whenever the droplet or the key is replaced. Until it runs, CI's pinned
  `known_hosts` rejects the server, so a deploy fails rather than trusting the wrong key.
- **`tofu apply` needs the admin key in `ssh-agent`** and this machine's address in
  `ssh_allowed_cidrs` (see `infra/README.md`).
- **Containers can't reach the metadata service.** A systemd unit adds an iptables rule to
  Docker's `DOCKER-USER` chain that drops traffic to `169.254.169.254`, and adds it again whenever
  Docker starts. The host still reaches it.
- **`test-cloud-init.sh` fails if the rendered cloud-init contains `PRIVATE KEY`**, and checks
  that the metadata-block unit is written and enabled.
- **The key was rotated:** `tofu apply -replace=tls_private_key.host` replaced the droplet (the
  `user_data` change forces that anyway), and `DEPLOY_KNOWN_HOSTS` was updated in the `production`
  and `backups` environments.

The order kept the problem private until production had the fix: the change was written and
applied to production from the advisory's private fork, then landed on `main` as one commit
that describes the change only, and the advisory was published last.

## Lessons

- A secret's "only copy" is a claim to check, not a comment to trust: follow every place the
  value is passed, including into templates.
- Anything put in `user_data` should be treated as readable by everything on the server, for as
  long as the server exists.
- Test where a secret must **not** be, not only that it arrives where it should.
