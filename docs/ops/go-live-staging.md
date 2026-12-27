# Go live on staging: accounts sign-in (owner runbook)

ROADMAP A1-06, A1-07; OD-26 (owner, 2026-11-09: "yes staging first, just my github account for now"); DECISIONS D1, D31, D37, D39.

OD-26 described the first owner-only staging rollout. The current release
uses roles (OD-38), account storage (OD-39) and public staging hosts (OD-40).
Use this runbook to verify an approved release. The checked-in settings do
not establish what is live. Only the owner authorizes operational changes.

## 0. Before you start (checks only)

Review [D39 account controls](account.md), the proposed commits and the
environment approvals. Use CI only. Never use a local `wrangler login` for
Run or Accounts. Keep secret values out of terminals, logs, issues and PRs.
Keep production approval separate from staging.

## 1. GitHub

### 1.1 Verify both repositories

Check protected `main` branches, required checks, protected `staging` and
`production` environments and owner approval for production in both
repositories. Both use `CLOUDFLARE_ACCOUNT_ID`. Run also uses
`RUN_WORKERS_DEV_SUBDOMAIN` for smoke checks.

The deploy jobs require a push to `main` and the corresponding repository
variable set to `true` (`ACCOUNTS_DEPLOY_ENABLED` or `RUN_DEPLOY_ENABLED`).
Changing a variable alone does not trigger a deploy. Each production job
depends on its own staging job. Coordinate the two repositories manually.

### 1.2 Verify the existing GitHub App (OD-37)

Use **Synthetos**, App ID `5562809`, Client ID `Iv23liIlkNxE7f3oEyX4`.
Verify both callbacks on that app.

- `https://staging.accounts.synthetos.com/auth/github/callback`
- `https://accounts.synthetos.com/auth/github/callback`

Keep the existing production webhook and zero app permissions. Use the
approved client secret for each environment. Keep production credentials
separate from staging.

## 2. Cloudflare (dashboard, hardware key)

### 2.1 Separate deploy and database credentials

Verify both repositories' protected environment secrets against
[account.md §2](account.md). `CLOUDFLARE_API_TOKEN` covers Workers Scripts
Edit, Workers R2 Storage Edit and Access Apps and Policies Read. Keep D1
permission off it. `CLOUDFLARE_D1_API_TOKEN` has only D1 Edit, which can
reach every database in the account (H46). CI uses it for migrations,
registration and provisioning. Backup provisioning uses both credentials.
Keep both out of repository secrets and local tools.

### 2.2 Check existing staging resources

Verify `identity-staging` and `run-auth-staging` against the reviewed D1 IDs.
Run CI resolves or provisions `run-data-staging` and `run-files-staging` by
name. The staging data ID placeholder is intentional in source.

### 2.3 No Cloudflare Access on staging (OD-40)

Both hosts are public. Check each repository's [Access checks](access.md)
before and after deployment. A green public check does not prove sign-in.

### 2.4 DNS

Verify the custom domains in §3, DNSSEC, CAA, registrar lock and certificate
monitoring. Check the registrar lock separately from Run smoke. Private
data and backup Workers must have no public routes.

## 3. Compare reviewed configuration

| Source | Staging | Production |
|---|---|---|
| Accounts `workers/accounts/wrangler.json` | `staging.accounts.synthetos.com`, `IDENTITY` → `identity-staging` | `accounts.synthetos.com`, `IDENTITY` → `identity` |
| Run `workers/run/wrangler.jsonc` | `staging.run.synthetos.com`, `RUN_AUTH` → `run-auth-staging` | `run.synthetos.com`, `RUN_AUTH` → `run-auth` |
| Run service bindings | `ACCOUNTS` → `accounts-staging`, `RUN_DATA` → `run-data-staging` | `ACCOUNTS` → `accounts`, `RUN_DATA` → `run-data` |
| Run `workers/run-data/wrangler.jsonc` | `RUN_DATA_DB` → `run-data-staging`, `RUN_FILES` → `run-files-staging` | `RUN_DATA_DB` → `run-data`, `RUN_FILES` → `run-files` |

Verify `RunEntrypoint` on Accounts and `AppEntrypoint` on the data Worker.
Both Accounts environments configure `AUTH_ENABLED=true`, `OPEN_SIGNUP=false`
and `GITHUB_ALLOWED_IDS=["231731"]`. The list seeds the first admin. Existing
roles control admission and a previous removal prevents automatic reseeding.
Review any configuration change through a PR.

## 4. Deploy accounts-staging first

### 4.1 Deploy

Review the Accounts `deploy-staging` job. Check attestation, public Access
precheck, preflight, `IDENTITY` migrations and Run client registration before
the Worker deploy. Verify the post-deploy public check and backup job steps.
A fresh Worker can pass the public check with a 503 before secret setup.

### 4.2 Verify accounts-staging secrets

For authorized setup or synchronization, use **staging-secrets** on `main` in
**synthetos/accounts**, target `accounts-staging`. Check the protected staging
environment has `APP_CLIENT_SECRET` and `APP_WEBHOOK_SECRET`. The latter must
be at least 32 UTF-8 bytes. The workflow sets a missing `GITHUB_CLIENT_SECRET`
and **writes `GITHUB_WEBHOOK_SECRET` on every run** from the protected input.
It generates missing `OAUTH_STATE_KEY`, `FORM_KEY`, `RATE_KEY` and
`ID_TOKEN_PRIVATE_JWK` on the runner. Existing client and generated keys are
kept. Check reported names and failures without exposing values.

## 5. Deploy run-staging

### 5.1 Deploy

Check Run's `deploy-staging` preflight and public Access check. Verify data
provisioning, `RUN_AUTH` and `RUN_DATA_DB` migrations and private data Worker
deployment before Run. Verify site smoke and inspect the backup steps.
A failed site smoke after successful deployment triggers a rollback attempt
for Run. It leaves migrations and private Workers in place. A later backup
failure is reported separately. See [access.md](access.md).

### 5.2 Verify run-staging secrets

For initial setup or missing keys, use **staging-secrets** on `main` in
**synthetos/accounts**, target `run-staging`. The Run plan generates missing
`RUN_STATE_KEY` and `RUN_RATE_KEY` and keeps existing keys. Check the
selected Worker already exists before either secrets workflow.

### 5.3 Check the whole sign-in

After deployment, the optional [signed-out smoke checker](../../tools/smoke/README.md)
checks both staging hosts. It uses public GET requests only. Run the fixture
tests locally with `node --test tools/smoke/staging.test.mjs`. The checker
cannot confirm a signed-in session or a successful upload.

1. In a fresh private window open `https://staging.run.synthetos.com/`.
   Check the dimmed workspace, **Sign in to use Run** and `serial=()`.
   Verify HTML has `Cache-Control: no-store` and `Vary: Cookie`.
2. Choose **Continue with GitHub**. Confirm staging Accounts returns an
   invited user to staging Run. Check `/api/identity`, a Secure, HttpOnly,
   SameSite=Lax `__Host-run_sid` and no remaining `__Host-run_oauth`.
3. Check separate authorized test identities. Members get `serial=()`.
   On staging, also verify members can sync work. Testers, moderators
   and admins get `serial=(self)` on a
   new workspace navigation with validated `run.connect`. An uninvited
   GitHub account receives the invitation refusal and stays signed out.
4. On the matching HTTPS Run host, verify successful HTML at exactly
   `/update/` gets `serial=(self)` even signed out. Inspect headers only.
5. With the machine disconnected, sign out of Run. Verify the Run cookie
   is cleared and identity is null. Accounts may still be signed in.
   A `503 revoke_unconfirmed` clears the Run cookie but leaves server
   revocation uncertain. Record it as a failed check. With a revoked test
   session, verify a fresh workspace navigation gets no serial grant.

On staging only, save a library edit and a project with a new test file.
Check the file PUT (201 for new content, 200 for an existing file) and the
project PUT (200). If the account menu lists pending projects, keep the
profile intact and follow [library sync](library-sync.md). Once saved, open
the same account in a fresh profile. Verify the edit and compare the downloaded
file with the original. A project listing alone checks only metadata.

If a check fails, hold promotion and follow the [Worker runbook](worker.md).
Pause and Stop job remain independent of sign-in (D1).

## 6. Record it

Record reviewed commits, job URLs, environment, date and test results in
the release record. Include any secret-change events in the [account
audit](account.md). Never record cookie or secret values.

## 7. Production: run active for the users we allow (OD-29)

The owner, 2026-11-09: "yes we want run to be active for certain users we allow asap the real site real storage real auth".

OD-29's original read-only phase has been superseded by OD-38 and OD-39.
Authorized Connect users have staging's machine capabilities in production.
Treat the production origin as safety-critical (H46).

### 7.1 Role-gated and public opening

OD-38 keeps the bench and protection sign-offs for **public opening**, along
with D25 legal review and published privacy text. They are not additional
approval gates for the role-gated opening. Standing D39 controls still
apply. Record the applicable evidence in `RELEASES.md`.

**(a) D39/H46 production controls**

- [ ] Match public and private Worker changes to approved CI jobs.
- [ ] Verify separate deploy and D1 credentials (§2.1) and audit alerts.
- [ ] Check hardware keys for Cloudflare, registrar and GitHub, no TOTP or
      SMS fallback, and minimal account membership.
- [ ] Verify DNSSEC, CAA, registrar lock and CT monitoring (§2.4).

**(b) The §9 HIL items for connect, stop and pause/resume, run on staging against a bench board.** TG-Firmware runs the benches (SAFETY §9.1: the bench rig with the hardwired E-stop, staging running the exact attested artifact that production will run). Ask them for exactly these, signed in `RELEASES.md` with the evidence §9 names:

| Area | HIL items (SAFETY §9) |
|---|---|
| Connect | HIL-1.1 (connect and identify edge-next), HIL-1.3 (C1 per session), HIL-1.5 (USB pull and board reset: UNKNOWN, FAULT), HIL-1.6 (connect while another tool runs a job: no writes), HIL-1.11 (port exclusivity across browsers and tools), HIL-1.12 (partial-line splice), HIL-1.13 (the status-report setup at connect) |
| Stop | HIL-1.7 (stop request from a second tab with the controlling tab frozen), HIL-1.10 (orphaned motion: only Stop job and Reset offered), HIL-2.6 (Stop job, ^D, in RUN, HOLD, a dwell and a spin-up), HIL-2.8 (Spindle off now), HIL-2.12 (hold timeout), HIL-2.13 (hardwired E-stop), HIL-2.14 (jog release and Stop job during a jog), HIL-3.4 (Stop job mid-job) |
| Pause and resume | HIL-1.9 (feedhold latency), HIL-2.7 (Pause during a dwell, then resume), HIL-3.2 (feedhold during streaming, under XOFF), HIL-3.3 (hold and resume mid-job) |
| Sign-in (new with OD-26) | HIL-3.8 (session expiry, sign-out in another tab and a network loss during a job change nothing on the machine path) |
| Production equals staging | HIL-6.4 (the production deployment is the staging artifact by code hash; production rejects bench manifest entries; headers verified) |

**(c) Admission for the role-gated opening.** Verify the bootstrap setting in
§3, closed signup and the authorized role assignments. Check role removal
with a revoked test session (§5.3). The bootstrap ID alone cannot establish
who has access.

### 7.2 Firmware sources and advisory

Owner decision 2026-11-15 removes release-key and signing steps. The deployed
production advisory and compiled supported-version list are reviewed with the
code. Firmware images use GitHub's asset digests; see [Firmware sources](firmware-sources.md).

The optional read-only `RUN_GITHUB_RELEASES_TOKEN` is separate from signing.
Run CI passes it to the public Worker deploy when present and otherwise
keeps the Worker's existing release token.

### 7.3 Accounts production and run production, in order

The production IDs and bucket name are already reviewed in §3. Both
repositories have **production-provision** for separately approved resource
setup on `main`. Accounts looks up or creates `identity`. Run does the same
for `run-auth`, `run-data` and `run-files`. Review changed identifiers in a
PR before deployment. Provisioning does not migrate or deploy.

1. After staging passes, review Accounts **deploy-production**. Verify the
   `IDENTITY` migration, Run client registration, attested deploy and backup
   steps. Confirm sign-in separately.
2. For authorized setup or synchronization, use **production-secrets** in
   **synthetos/accounts** on `main`, target `accounts`. Apply §4.2 with the
   protected production inputs. Verify `APP_WEBHOOK_SECRET` matches the
   existing production webhook before running. Reruns overwrite that Worker
   secret and keep existing client and generated keys.
3. Review Run **deploy-production**. Verify effective auth and data bindings.
   Missing migration credentials can strip auth bindings at auth preflight.
   With the configured production data IDs, data preflight requires the D1
   credential. Check both migrations and private data deployment before Run,
   then site smoke and backup steps. The rollback scope in §5.1 applies.
4. For missing Run keys use **production-secrets** in **synthetos/accounts**
   on `main`, target `run`. The Run plan in §5.2 generates independent
   production keys. It requires no GitHub App secret inputs.
5. Complete §7.4 and record results (§6). Stop on any failed check.

### 7.4 Check production

Repeat the five numbered checks in §5.3 on `https://run.synthetos.com/` through `accounts.synthetos.com`
with approved identities. Verify signed-out `/api/records/tool` returns 401
and `no-store` with storage bound. A 503 indicates storage is unavailable
and does not pass this launch check.

Production workspace sync is off. With the machine disconnected, make a
test edit in a dedicated browser profile. Reload in that profile and check
that the edit persists locally. Verify the workspace sends no account
record or file writes. Follow [Back up your work](../help/projects-zip.md)
and verify both downloads in a fresh disposable profile. The signed-out probe
only checks that the binding is present.
Before enabling sync, review [library sync](library-sync.md) and complete
the [staging restore drill](account-data-restore.md). Its protected job
is still missing.

Check nightly `run-backup` and `accounts-backup` results. Verify the
separate `component: files` log and completed scan counts when `SOURCE_FILES`
is bound. A missing bucket skips copying and a backlog can span nights.
SQL success alone cannot confirm file coverage. See [database backups](database-backups.md)
for retention and sampled restore checks.
