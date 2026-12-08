# Infrastructure

OpenTofu configuration for production: one DigitalOcean droplet, a data volume, a reserved IP, a
cloud firewall, and Cloudflare DNS. Why it looks like this:
[ADR-0012](../docs/adr/0012-hosting-single-vps.md) (single VPS) and
[ADR-0013](../docs/adr/0013-digitalocean-instead-of-hetzner.md) (DigitalOcean).

The app is called Roundtable, but three server-level names keep the original `interview-app`: the
data volume, the `/opt/interview-app` path and the `interview-app-prod` Compose project. Renaming
them means downtime or a new server ([ADR-0020](../docs/adr/0020-rename-to-roundtable.md)).

## Prerequisites

1. `brew install opentofu doctl`
2. An SSH key: `ssh-keygen -t ed25519` (use a passphrase). Its `.pub` goes on the server.
3. `cp terraform.tfvars.example terraform.tfvars` and fill it in:
   - `do_token`: DigitalOcean → API → Tokens → **Generate New Token**, with an expiry and
     **custom scopes**: full access (create/read/update/delete) to `droplet`, `block_storage`,
     `block_storage_action`, `reserved_ip`, `firewall`, `ssh_key`, `project`, `tag`, and read
     access to `regions`, `sizes`, `image`, `actions`. If `tofu apply` fails with a 403 naming a
     missing scope, edit the token to add it and apply again.
   - `cloudflare_api_token`: Cloudflare → My Profile → API Tokens → "Edit zone DNS", limited to
     this zone, plus the permissions **Account → Workers R2 Storage → Edit** (for the backup and
     state buckets) and **Account → Workers Scripts → Edit** (for the [factory clock](#factory-clock))
     for your account
   - `cloudflare_zone_id`: Cloudflare → the domain → Overview, right-hand column
   - `cloudflare_account_id`: same column, under **Account ID**
   - `domain`
   - `state_passphrase`: encrypts the state. Copy it from your password manager (see below).
   - `resend_dkim_public_key`: from Resend, after adding the sending domain (see [Email](#email)).
   - `github_factory_clock_token`: a GitHub token that starts the factory's sweeps (see
     [Factory clock](#factory-clock)).
4. Credentials for the state bucket, in `~/.aws/credentials` (see below).
5. That SSH key loaded in your agent (`ssh-add`) whenever you run `tofu apply`: after creating
   a droplet, OpenTofu logs in as `ops` to install the server's fixed SSH host key.

## State

OpenTofu's state (what exists, plus the deploy and host private keys) lives in the R2 bucket
`<domain>-tofu-state`, **encrypted on your machine** with `state_passphrase` before upload
([ADR-0016](../docs/adr/0016-remote-encrypted-state.md)). A lock file in the bucket stops two
`tofu` commands from changing it at once. `terraform.tfvars` and saved plans (`tfplan`, also
encrypted) are git-ignored.

**The passphrase is the only way to read the state.** Keep it in your password manager. Lose it
and OpenTofu can no longer manage the infrastructure (it keeps running, but you'd have to
re-import every resource).

### One-time setup on a new machine

1. R2 → **Manage API tokens** → **Create Account API token**: **Object Read & Write**, applied
   to the `<domain>-tofu-state` bucket only. Copy the **Access Key ID** (32 characters) and
   **Secret Access Key** (64 characters).
2. Save them under the profile the backend uses. Paste each value at its prompt:

   ```bash
   mkdir -p ~/.aws && touch ~/.aws/credentials && chmod 600 ~/.aws/credentials
   read -r "id?Access Key ID: " && read -rs "secret?Secret Access Key: " && echo &&
     printf '\n[roundtable-tofu-state]\naws_access_key_id = %s\naws_secret_access_key = %s\n' "$id" "$secret" \
     >> ~/.aws/credentials && unset id secret
   ```

3. `state_passphrase` in `terraform.tfvars`, from your password manager, then `tofu init`.

### Moving the existing local state into R2 (done once, 2026-11)

1. Do steps 1–2 above. Generate a passphrase, save it in your password manager, and put it in
   `terraform.tfvars` as `state_passphrase`:

   ```bash
   openssl rand -base64 30
   ```

2. Pull this change, then copy the state up (answer `yes` when asked to copy it):

   ```bash
   cd infra
   tofu init -migrate-state
   tofu plan   # must say "No changes": the same infrastructure, now read from R2
   ```

3. Check the copy in R2 is encrypted: in the Cloudflare dashboard, open the bucket and download
   `production/terraform.tfstate`. It should contain an `encrypted_data` field, not readable
   resources.
4. Delete the local copies, now that R2 has the state and your password manager has the
   passphrase. Also delete the old state backup in your password manager.

   ```bash
   rm terraform.tfstate terraform.tfstate.backup
   ```

5. A follow-up PR removed the `unencrypted` migration fallback from `versions.tf`.

## Create or update the infrastructure

```bash
cd infra
tofu init
tofu plan -out=tfplan    # read it: what will be created, changed, or destroyed?
tofu apply tfplan        # applies exactly what you reviewed, nothing else
```

The outputs show the IPs and the SSH command. cloud-init takes 2–4 minutes after the droplet is
created; `tofu apply` waits for it, then installs the fixed host key (`terraform_data.host_key`).
Until then the server shows a throwaway host key, so `ssh` warns that the host key doesn't match
your `known_hosts`. To check:

```bash
ssh ops@<ipv4> 'cloud-init status --long && findmnt /srv/data && free -h && docker version --format {{.Server.Version}} && id'
```

## Deploying the app

Every green CI run on `main` deploys automatically ([ADR-0014](../docs/adr/0014-push-based-deploys.md)).
The workflow is `.github/workflows/deploy.yml`; the server side is `deploy/deploy.sh`.

### One-time setup (after the first `tofu apply`)

```bash
cd infra

# 1. Production config on the server, with generated secrets (never leaves the server).
ssh ops@$(tofu output -raw ipv4) 'bash -s -- roundtableapp.us' < ../deploy/init-env.sh

# 2. GitHub environment that holds the deploy credentials. Deploys only from main.
gh api -X PUT repos/brianpatterson/roundtable/environments/production \
  -F 'deployment_branch_policy[protected_branches]=false' \
  -F 'deployment_branch_policy[custom_branch_policies]=true'
gh api -X POST repos/brianpatterson/roundtable/environments/production/deployment-branch-policies \
  -f name=main -f type=branch

# 3. Deploy key and pinned host key from OpenTofu, plus non-secret settings.
tofu output -raw deploy_private_key | gh secret set DEPLOY_SSH_KEY --env production
tofu output -raw known_hosts | gh secret set DEPLOY_KNOWN_HOSTS --env production
gh variable set DEPLOY_HOST --env production --body "$(tofu output -raw ipv4)"
gh variable set DOMAIN --env production --body roundtableapp.us
```

### Everyday operations

| Task                                                       | How                                                                                                                                                                     |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy                                                     | Merge to `main`. Watch it under **Actions → Deploy**.                                                                                                                   |
| Redeploy current `main` (e.g. after replacing the droplet) | **Actions → Deploy → Run workflow**, or `gh workflow run deploy.yml`                                                                                                    |
| Roll back to an earlier release                            | Open that release's successful **Deploy** run and click **Re-run all jobs**. It redeploys exactly that SHA. Only safe if migrations since then are backward-compatible. |
| What's live?                                               | `ssh ops@<ipv4> cat /opt/interview-app/.deployed`                                                                                                                       |
| Logs                                                       | `ssh ops@<ipv4> 'cd /opt/interview-app && docker compose -f compose.prod.yml --env-file .env logs --tail 100 api'`                                                      |
| Add OAuth credentials                                      | See [Sign in with GitHub and Google](#sign-in-with-github-and-google)                                                                                                   |

## Backups

Every night at 07:17 UTC, `.github/workflows/backup.yml` dumps the database (`pg_dump`, custom
format), encrypts it with [age](https://age-encryption.org), uploads it to the R2 bucket
`<domain>-backups`, then downloads that copy and restores it into a throwaway Postgres to prove
it works ([ADR-0015](../docs/adr/0015-backups.md)). Each run's summary shows the row counts. A
failed run emails you.

- **Retention:** 30 days, then R2 deletes them. Nothing can delete or overwrite a backup in its
  first 7 days (bucket lock).
- **Recovery point:** up to 24 hours of changes can be lost. **Recovery time:** about 15 minutes.
- **The age private key is the only way to read a backup.** It lives in your password manager and
  in the `backups` GitHub environment. Lose both and every backup is useless.

### One-time setup

1. Cloudflare dashboard → **R2** → enable it (the free plan asks for a payment method; nothing is
   charged within the free tier). Add the R2 permission to the OpenTofu token and
   `cloudflare_account_id` to `terraform.tfvars` (see Prerequisites), then `tofu plan` and
   `tofu apply` as usual. Expect 4 to add.
2. R2 → **Manage API tokens** → **Create Account API token**: permission **Object Read & Write**,
   applied to the `<domain>-backups` bucket only. Keep the page open for step 4.
3. The encryption key. `backups.agekey` holds a key pair: the public half encrypts backups, the
   private half is the **only** way to decrypt them. GitHub secrets can't be read back, so your
   own copy is what you'd restore with if GitHub were unavailable.

   ```bash
   brew install age
   age-keygen -o backups.agekey
   cat backups.agekey   # copy all three lines into a password-manager secure note
   ```

4. The `backups` GitHub environment (deploys from `main` only), from `infra/`. `gh secret set`
   without `--body` prompts for the value, so paste the two R2 values from step 2 there:

   ```bash
   gh api -X PUT repos/brianpatterson/roundtable/environments/backups \
     -F 'deployment_branch_policy[protected_branches]=false' \
     -F 'deployment_branch_policy[custom_branch_policies]=true'
   gh api -X POST repos/brianpatterson/roundtable/environments/backups/deployment-branch-policies \
     -f name=main -f type=branch
   gh secret set AGE_IDENTITY --env backups < backups.agekey
   # The public half, for the deploy's snapshot before post-deploy migrations (ADR-0073).
   # Public, so a repository variable: it can encrypt, never decrypt.
   gh variable set BACKUP_AGE_RECIPIENT --body "$(age-keygen -y backups.agekey)"
   rm backups.agekey   # only after it's in your password manager
   gh secret set R2_ACCESS_KEY_ID --env backups
   gh secret set R2_SECRET_ACCESS_KEY --env backups
   tofu output -raw deploy_private_key | gh secret set DEPLOY_SSH_KEY --env backups
   tofu output -raw known_hosts | gh secret set DEPLOY_KNOWN_HOSTS --env backups
   gh variable set DEPLOY_HOST --env backups --body "$(tofu output -raw ipv4)"
   gh variable set R2_ENDPOINT --env backups --body "$(tofu output -raw r2_endpoint)"
   gh variable set R2_BUCKET --env backups --body "$(tofu output -raw backup_bucket)"
   ```

5. Run the first backup (`gh workflow run backup.yml`) and read its summary.

### Restore production from a backup

Practice this on a local stack before you need it. You need the age key and an R2 token that can
read the bucket.

```bash
# 1. Download and check it. verify-backup.sh restores into a throwaway database, not production.
brew install awscli
export AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... AWS_DEFAULT_REGION=auto
aws s3 ls "s3://$(tofu output -raw backup_bucket)/daily/" --endpoint-url "$(tofu output -raw r2_endpoint)"
aws s3 cp "s3://$(tofu output -raw backup_bucket)/daily/<file>" app.dump.age --endpoint-url "$(tofu output -raw r2_endpoint)"
AGE_IDENTITY_FILE=backups.agekey ../deploy/verify-backup.sh app.dump.age
age -d -i backups.agekey -o app.dump app.dump.age

# 2. Stop the app, replace the database in one transaction, start the app.
scp app.dump ops@<ipv4>:/tmp/app.dump
ssh ops@<ipv4>
cd /opt/interview-app
docker compose -f compose.prod.yml --env-file .env stop web api
docker exec -i interview-app-prod-db-1 pg_restore -U app -d app --clean --if-exists \
  --no-owner --single-transaction --exit-on-error < /tmp/app.dump
docker compose -f compose.prod.yml --env-file .env start api web
shred -u /tmp/app.dump
```

Then delete `app.dump`, `app.dump.age` and any `backups.agekey` you saved from the password manager. If the restored data is from an older schema,
redeploy the release that matches it, or let the next deploy migrate it forward.

## Email

The API sends password resets and sign-up confirmations through [Resend](https://resend.com),
from `no-reply@mail.<domain>` ([ADR-0017](../docs/adr/0017-email-resend.md)). OpenTofu owns the
DNS records (`email.tf`). The API key lives only in the server's `.env`.

**Cost:** $0 on Resend's free plan (3,000 emails a month, 100 a day, one domain). The next plan
is $20/month for 50,000.

### One-time setup

Do these in order. If the app is deployed before step 4, the new API refuses to start without a
key, the health check fails, and the deploy rolls back to the previous version. Nothing breaks,
but the deploy shows as failed.

1. **Add the domain in Resend.** Sign up at resend.com → **Domains** → **Add domain** →
   `mail.<domain>`, region **North Virginia (us-east-1)**, the closest to the server. Don't click **Auto configure**: OpenTofu
   creates the records. Copy the value of the `resend._domainkey.mail` TXT record (starts with
   `p=`).
2. **Create the DNS records.** Put that value in `terraform.tfvars` as `resend_dkim_public_key`,
   then plan and apply. Expect 4 records to add (DKIM, the `send` and `rsend` CNAMEs, DMARC) and nothing else. If Resend's
   dashboard shows different CNAME targets, update them in `email.tf` first:

   ```bash
   tofu plan -out=tfplan && tofu apply tfplan
   ```

3. **Verify.** Resend → the domain → **Verify DNS records**. Usually a few minutes.
4. **Create the API key and put it on the server.** Resend → **API Keys** → **Create**,
   permission **Sending access**, domain `mail.<domain>`. Then paste it at the prompt (it isn't
   echoed or saved in shell history):

   ```bash
   ssh -t ops@$(tofu output -raw ipv4) 'read -rsp "Resend API key: " k && echo && printf "RESEND_API_KEY=%s\n" "$k" >> /opt/interview-app/.env && echo "✓ added"'
   ```

5. **Deploy** (merge the PR, or re-run the last deploy). Sign up with a real address to check
   that the confirmation email arrives, and look at its headers: `dkim=pass` and `dmarc=pass`.

To rotate the key: create a new one, replace the `RESEND_API_KEY=` line in `.env` on the server,
redeploy, then delete the old key in Resend.

## Sign in with GitHub and Google

The buttons appear on the sign-in page as soon as a provider's client ID and secret are in the
server's `.env` ([ADR-0011](../docs/adr/0011-authentication.md)). **Cost:** $0. Each provider's
callback is `https://<domain>/api/auth/callback/<provider>`.

### GitHub

1. GitHub → **Settings** → **Developer settings** → **OAuth Apps** → **New OAuth App** (an
   OAuth App, not a GitHub App).
   - Application name: `Roundtable`
   - Homepage URL: `https://<domain>`
   - Redirect URI (older GitHub pages call it "Authorization callback URL"):
     `https://<domain>/api/auth/callback/github`, exactly: `https`, no `www.`, no trailing slash.
     Anything else and GitHub stops users with "The redirect_uri is not associated with this
     application".
2. **Register application**, then **Generate a new client secret**. Keep the page open: the
   secret is shown once.

Local development needs `http://localhost:5173/api/auth/callback/github`. Add it as a second
redirect URI if the app accepts more than one; otherwise register a second app with
`http://localhost:5173` and that redirect URI, and put its ID and secret in your local `.env`.
Never put the development app's credentials on the server.

### Google

1. [Google Cloud console](https://console.cloud.google.com) → create a project (`Roundtable`).
2. **Google Auth Platform** (formerly "OAuth consent screen") → **Get started**:
   - App name `Roundtable`, your email as the support and developer contact.
   - Audience: **External**.
3. **Clients** → **Create client** → **Web application**:
   - Authorized JavaScript origins: `https://<domain>` (and `http://localhost:5173` for development)
   - Authorized redirect URIs: `https://<domain>/api/auth/callback/google` (and
     `http://localhost:5173/api/auth/callback/google`)

   Copy the client ID and secret.

4. **Audience** → **Publish app**. In "Testing" only listed test users can sign in. We only ask for
   `openid`, `email` and `profile`, which need no Google review.

### Put the credentials on the server

From `infra/`. Each value is asked for in turn without being shown; a provider left blank stays
off. Any existing line for the same key is replaced:

```bash
ssh -t ops@$(tofu output -raw ipv4) 'f=/opt/interview-app/.env; for k in GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET; do read -rsp "$k: " v; echo; [ -n "$v" ] && sed -i "/^$k=/d" "$f" && printf "%s=%s\n" "$k" "$v" >> "$f"; done; echo "✓ done"'
```

Then redeploy so the API reads them (Actions → **Deploy** → latest run → **Re-run all jobs**),
and check:

```bash
curl -s https://<domain>/api/auth-config   # {"providers":["github","google"]}
```

Finally, sign in with each provider in a private window.

**How accounts are joined:** signing in with GitHub or Google using an email that already has an
account joins the two only when both the provider and our account have verified that email.
Otherwise the user sees "That email already has an account here" and signs in with their
password instead. That blocks someone from pre-registering your address, or listing it unverified
on their GitHub account, to get into your account.

## Problem reports

"Report a problem" stores every report in Postgres, opens a GitHub issue in this repository with
safe context only (report id, page path, release, time, browser family; never what the user
typed), and emails the owner the full report
([ADR-0038](../docs/adr/0038-user-problem-reports.md)). Both are optional: without the GitHub
App no issue is opened, without the email no report is emailed. **Cost:** $0.

Issues are opened by a **GitHub App**, never with a personal token: the factory starts on a
`ready` label or an `@claude` comment on a pull request made by the owner (`github.actor == github.repository_owner`),
so a leaked token of the owner's could start the implementer on text an attacker wrote. The App's
issues are authored by `<app-name>[bot]`, which the factory doesn't trust.

### One-time setup

1. GitHub → **Settings** → **Developer settings** → **GitHub Apps** → **New GitHub App**:
   - Name: `roundtable-user-reports` (its bot will be `roundtable-user-reports[bot]`). Homepage
     URL: the site. **Webhook:** untick _Active_.
   - **Repository permissions:** **Issues: Read and write**. Nothing else (Metadata: read-only is
     added automatically). No organization or account permissions.
   - _Where can this GitHub App be installed?_ **Only on this account**.
2. On the App's page: note the **App ID**, then **Generate a private key** (a `.pem` downloads).
   **Install App** → this account → _Only select repositories_ → this repository. The
   installation's URL ends in its **installation ID** (`…/settings/installations/<id>`).
3. Put them, and the address reports go to, on the server. From `infra/`, as for the OAuth
   credentials above:

   ```bash
   ssh -t ops@$(tofu output -raw ipv4) 'f=/opt/interview-app/.env; for k in GITHUB_ISSUES_APP_ID GITHUB_ISSUES_INSTALLATION_ID REPORTS_EMAIL; do read -rsp "$k: " v; echo; [ -n "$v" ] && sed -i "/^$k=/d" "$f" && printf "%s=%s\n" "$k" "$v" >> "$f"; done; echo "✓ done"'
   # The private key, on one line with its newlines written as \n, then delete the .pem. It's in
   # single quotes because deploy.sh sources .env with bash: unquoted, the space in
   # "BEGIN RSA PRIVATE KEY" ends the value and the deploy fails with "RSA: command not found".
   awk '{printf "%s\\n", $0}' path/to/the-app.private-key.pem | ssh ops@$(tofu output -raw ipv4) 'f=/opt/interview-app/.env; read -r v; sed -i "/^GITHUB_ISSUES_PRIVATE_KEY=/d" "$f"; printf "GITHUB_ISSUES_PRIVATE_KEY='\''%s'\''\n" "$v" >> "$f"; echo "✓ done"'
   ```

4. Redeploy (Actions → **Deploy** → latest run → **Re-run all jobs**), then send a report from the
   sign-in page: an issue labelled `bug` and `user-report`, authored by the App's bot, appears,
   and the email arrives.

Issues go to `GITHUB_ISSUES_REPOSITORY` (`brianpatterson/roundtable` by default in
`compose.prod.yml`). The labels must exist in that repository; the API never applies `ready`.
For each issue the API asks for an installation token that lasts an hour, narrowed to this
repository and Issues: write. At most `REPORT_LIMIT_PER_DAY` (default 20) issues and report emails
go out per 24 hours (reports past that cap are still stored); one address (an IPv6 address's /64) may send 5 reports an hour, and everyone
together 50, past which the form answers "try again later".

**Rotating the key:** generate a new private key on the App's page, run the second command above,
redeploy, then delete the old key there. **If it leaks:** delete the key on the App's page first
(or suspend the installation). It can only read and write this repository's issues, as the App's
bot.

### Letting the factory read reports

With this set up, labeling a report's issue `ready` is enough: the factory reads what the user
wrote and what their browser saw, and fixes the bug
([ADR-0041](../docs/adr/0041-factory-reads-user-reports.md)). Without it, the implementer asks you
for the details instead.

1. From `infra/`, generate a token into a shell variable and put it on the server. The server
   refuses anything that isn't a hex token, so a stray paste can't end up in `.env`:

   ```bash
   token=$(openssl rand -hex 32)
   ```

   ```bash
   ssh ops@$(tofu output -raw ipv4) 'f=/opt/interview-app/.env; read -r v; case "$v" in *[!0-9a-f]*|"") echo "✗ not a hex token" >&2; exit 1;; esac; sed -i "/^FACTORY_REPORTS_TOKEN=/d" "$f"; printf "FACTORY_REPORTS_TOKEN=%s\n" "$v" >> "$f"; echo "✓ server done"' <<<"$token"
   ```

2. Put the same value in GitHub, as a secret of the `factory` environment, then forget it:

   ```bash
   gh secret set FACTORY_REPORTS_TOKEN --env factory <<<"$token" && unset token
   ```

   Run all three in the same terminal: the token lives only in that shell's `token` variable,
   never in the clipboard, where copying the next command would replace it.

3. Redeploy (Actions → **Deploy** → latest run → **Re-run all jobs**). Check with an issue the
   report App opened: label it `ready`, and the Factory run's "Fetch the user's report" step says
   `Fetched report <id>.`

**Rotating it:** run the steps again; each run makes a new token. **If it leaks:** replace it on the server
and redeploy first. It can only read reports under 30 days old, by id, never who sent them.

## Factory clock

GitHub starts this repository's scheduled workflows hours late and drops most of the runs in
between, so the factory's sweeps don't rely on GitHub's cron
([ADR-0060](../docs/adr/0060-factory-clock.md)). A Cloudflare Worker (`factory-clock.tf`,
`factory-clock/worker.js`) starts the **Factory sweeper** and the **Dispatcher** every 20
minutes through `workflow_dispatch`. Each sweep pings a Better Stack heartbeat when it succeeds,
and an hour without one opens an incident and emails you. **Cost:** $0 (Workers free plan: 5 Cron
Triggers; Better Stack free plan: 10 heartbeats, this uses 3).

### One-time setup

1. **The token.** GitHub → Settings → Developer settings → **Fine-grained tokens** → Generate:
   resource owner you, **Only select repositories** → this one, **Repository permissions → Actions
   → Read and write**, nothing else. With an expiry (a year at most); put a reminder in your
   calendar a week before it. Copy it into `terraform.tfvars` as `github_factory_clock_token`.
   What it can do, since GitHub can't narrow Actions access to a branch or a workflow: start any
   workflow with a `workflow_dispatch` trigger (Deploy, Backup, the agent workflows) on any
   branch, rerun or cancel runs (a deploy included), disable workflows and delete run logs. It
   can't read or push code, secrets or issues. Every job that uses a secret runs in an
   environment that admits only `main`, so a run it starts elsewhere gets none, except the
   sweeps' two heartbeat URLs (repository secrets, no environment): with those, all it could do
   is ping the heartbeats to hide a stalled factory.
2. **The Cloudflare token** needs **Account → Workers Scripts → Edit** (see Setup). Add it to
   the existing token if it's missing.
3. **Plan and apply.** Expect 4 to add (the Worker, its Cron Trigger and the two heartbeats) and
   nothing else:

   ```bash
   tofu plan -out=tfplan && tofu apply tfplan
   ```

4. **Connect the sweeps to their heartbeats**, without printing the URLs:

   ```bash
   tofu output -raw sweeper_heartbeat_url | gh secret set SWEEPER_HEARTBEAT_URL
   tofu output -raw dispatcher_heartbeat_url | gh secret set DISPATCHER_HEARTBEAT_URL
   ```

5. **Check it.** Within 20 minutes, **Actions → Factory sweeper** and **Actions → Dispatcher**
   each show a run whose event is `workflow_dispatch`, and both heartbeats in Better Stack turn
   green. Cloudflare → Workers → `roundtable-factory-clock` → **Logs** shows each tick.

**Rotating the token:** generate a new one, update `terraform.tfvars`, `tofu apply`, then revoke
the old one. **If it leaks:** revoke it first. Then check **Actions** for `workflow_dispatch` runs
started by your account that the clock didn't start (anything but the sweeper and the dispatcher,
or at other minutes than :07, :27, :47), and workflows newly disabled. On `main` it could start
the agent workflows (Security audit, Architecture review, the Factory) and use up Claude usage,
or cancel a deploy; the Factory's `verify` job still only builds tickets you approved.

## Monitoring

Better Stack watches the site and the backups from outside; Sentry collects API errors
([ADR-0019](../docs/adr/0019-monitoring-and-error-tracking.md)). Both email the account owner.
**Cost:** $0 on both free plans (Better Stack: 10 monitors, 10 heartbeats; Sentry: 5,000 errors a
month).

### One-time setup

1. **Better Stack.** Sign up at betterstack.com. Then **Settings → API tokens → Team-based
   tokens** → your team's **Incidents API token** (Better Stack's new name for Uptime; not a
   Global or Telemetry token). Copy it into `terraform.tfvars` as `betterstack_api_token`, and plan and
   apply. Expect 2 resources to add (the monitor and the heartbeat) and nothing else:

   ```bash
   tofu plan -out=tfplan && tofu apply tfplan
   ```

2. **Connect the backup workflow to the heartbeat.** This pipes the URL straight into the secret
   without printing it:

   ```bash
   tofu output -raw backup_heartbeat_url | gh secret set BACKUP_HEARTBEAT_URL --env backups
   ```

   Then run the backup once by hand (**Actions → Backup → Run workflow**) and check that the
   heartbeat in Better Stack turns green.

3. **Sentry.** Sign up at sentry.io (Developer plan) → **Create project** → platform **Node.js**,
   alert frequency **on every new issue**. Copy the **DSN**, then add it to the server the same
   way as the Resend key:

   ```bash
   ssh -t ops@$(tofu output -raw ipv4) 'read -rsp "Sentry DSN: " k && echo && printf "SENTRY_DSN=%s\n" "$k" >> /opt/interview-app/.env && echo "✓ added"'
   ```

   It takes effect on the next deploy (re-run the latest **Deploy** workflow if nothing is
   merging soon).

4. **Check it end to end.** From `infra/`, send a test event from inside the running API
   container. It uses the container's own DSN, so it proves the DSN is set, the droplet can reach
   Sentry, and Sentry accepts events:

   ```bash
   ssh ops@$(tofu output -raw ipv4) 'cd /opt/interview-app && docker compose -f compose.prod.yml --env-file .env exec -T api node --input-type=module -' < ../deploy/sentry-test.mjs
   ```

   Expect `✓ Sentry accepted test event …`, then find "Production Sentry test event" under
   **Issues** and resolve it. `SENTRY_DSN is not set` means the DSN isn't in `.env` or the API
   hasn't been redeployed since.

## Things that replace the droplet

Changing `cloud-init.yaml.tftpl`, `droplet_size`, `region` or the image **replaces** the droplet.
The reserved IP, the `/srv/data` volume (including `/opt/interview-app`: `.env` and deploy state) and the SSH host key survive. The AAAA record moves to the new
droplet's IPv6. `tofu plan` says "must be replaced" when this will happen. Afterwards, redeploy
the app.

## Runbook

| Situation                                       | Do this                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Droplet is unreachable                          | DigitalOcean console → droplet → **Recovery Console** (out-of-band), check status; or `tofu apply -replace=digitalocean_droplet.app`                                                                                                                                                                                                                                                                                                                                                                                                |
| Out of memory                                   | Check `free -h` and `docker stats`; then `droplet_size = "s-1vcpu-2gb"` and `tofu apply` (replaces the droplet)                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Disk full on `/srv/data`                        | Raise `data_volume_size`, `tofu apply`, then `sudo resize2fs /dev/disk/by-id/scsi-0DO_Volume_interview-app-data`                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Rotate the DigitalOcean token                   | Generate a new token, update `terraform.tfvars`, revoke the old one                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Rotate the SSH host key                         | `tofu apply -replace=tls_private_key.host` (the droplet stays; `terraform_data.host_key` installs the new key). Then set the new line in **both** environments: `tofu output -raw known_hosts \| gh secret set DEPLOY_KNOWN_HOSTS --env production`, and the same with `--env backups`. Until both are set, that environment's runs fail at SSH. The apply itself needs the admin key in ssh-agent and this machine's address in `ssh_allowed_cidrs`; afterwards `ssh-keygen -R <ip>` drops the old key from your own `known_hosts` |
| Backup run failed                               | Open the run's log. SSH or R2 errors: check the `backups` environment secrets. Restore check failed: the backup is unusable, so fix it today                                                                                                                                                                                                                                                                                                                                                                                        |
| `daily email limit reached` in the API log      | 80 emails in 24 hours: an attack or real growth. Check `select kind, count(*) from email_sends where sent_at > now() - interval '1 day' group by 1`. Real users: upgrade Resend, set `EMAIL_LIMIT_PER_DAY` in `.env`, redeploy                                                                                                                                                                                                                                                                                                      |
| Better Stack: site down                         | Open the incident for the failing check. Then `ssh ops@<ipv4>` and `docker compose -f compose.prod.yml --env-file .env ps`, and the API logs (above). `"db":"down"` means Postgres is the problem                                                                                                                                                                                                                                                                                                                                   |
| Better Stack: backup heartbeat missed or failed | Open the latest **Backup** run in GitHub Actions. No run at all: check the workflow isn't disabled (60 days without commits) and run it by hand                                                                                                                                                                                                                                                                                                                                                                                     |
| Better Stack: sweeper or dispatcher heartbeat   | No successful sweep for an hour. **Actions → Factory sweeper** (or **Dispatcher**): failing runs, open one. No `workflow_dispatch` runs: Cloudflare → Workers → `roundtable-factory-clock` → **Logs**; a 401 means the token expired (rotate it, above). Run the sweep by hand meanwhile                                                                                                                                                                                                                                            |
| Sentry: new issue                               | The issue shows the stack trace and the release (image tag). `Email send failed`: check Resend → **Emails** and the API key. `Daily email limit reached`: see the `daily email limit reached` row                                                                                                                                                                                                                                                                                                                                   |
| Emails not arriving                             | Resend → **Emails** shows each send and why it bounced. Not listed: check the API log for `Resend rejected the email`. Spam: check DKIM/DMARC pass in the headers                                                                                                                                                                                                                                                                                                                                                                   |
| Tear everything down                            | `tofu destroy` refuses because the volume and buckets have `prevent_destroy`. Remove those lines deliberately if you really mean it                                                                                                                                                                                                                                                                                                                                                                                                 |

Past incidents and what they taught us are in [docs/incidents/](../docs/incidents/).
