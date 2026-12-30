# The run Worker, its headers and its deploys

ROADMAP P0-04, RUN_PLAN §5.2, §6.3, §6.4, SAFETY H45, H46, T-S25.

## What serves what

| Path | Served by | Headers from |
|---|---|---|
| production and staging: every path (P1-00 staging; OD-29 production) | the Worker first (`run_worker_first: true`), which fetches static paths from the asset layer (`html_handling: auto-trailing-slash`, `not_found_handling: 404-page`) | `withSecurityHeaders()` in `workers/run/src/headers.ts`, with `serial=(self)` when `grantsSerial` holds |
| anything that ever bypassed the Worker | the asset layer | `apps/web/public/_headers` (the fail-closed set, `serial=()`) |

### Permissions-Policy per environment (OD-29, OD-40)

| Where | `serial` | How |
|---|---|---|
| production (`run.synthetos.com`) | `serial=(self)` only with a validated `run.connect` session (or the exact open `/update/` HTML page); `serial=()` otherwise | the Worker, only when `RUN_ENV` is exactly `production` AND the request is `https://run.synthetos.com` (`grantsSerial`; OD-29, owner 2026-11-09). Who may connect is the D1 sign-in gate's decision (accounts admits the D37 allowlist only) |
| staging (`staging.run.synthetos.com`, public since OD-40) | the same rule as production | the Worker, only when `RUN_ENV` is exactly `staging` AND the request is `https://staging.run.synthetos.com` (`grantsSerial`); any other combination gets `serial=()` |
| the localhost bench build | `serial=(self)` | the bench server (`pnpm bench:serve`), loopback only |
| `wrangler dev` (e2e) | `serial=()` in both suites (an anonymous document); the staging suite runs `--env staging` with the Worker seeing the staging URL | `tools/e2e/src/served.ts` |

Every other security header is identical in all of them. The static `_headers` file
always carries the fail-closed set, so a response that somehow bypassed the
Worker would deny serial (it fails closed). The Worker sets the immutable
cache policy on `/assets/*` itself when it serves them, because `_headers`
does not apply to Worker responses. The post-deploy smoke test reads the
headers off both hosts (docs/ops/access.md §2).

Both carry the same headers because both come from one module:
`workers/run/src/headers.ts`. `_headers` is generated from it
(`pnpm gen:headers`) and is checked three times: a unit test compares the
committed file byte for byte, the bundle scan refuses a build whose
`_headers` is missing or different, and the Playwright suite reads the
headers off real responses. The Worker wraps responses from the asset
layer itself. HTML and document requests also get `Cache-Control: no-store`
and `Vary: Cookie` because serial access depends on the session.

`GET` or `HEAD /api/health` reports the service and environment. An
unknown `RUN_ENV` returns 500 `misconfigured`. The account panel reads
`GET /api/session` (200 with `account` or null). The Connect gate reads
`GET /api/identity` (200 with a connect-enabled Run session or 401 with
`identity: null` and reason `not-available-here`, `not-signed-in` or
`connect-not-allowed`). Both include `signIn` to indicate whether sign-in
is configured. These endpoints and health use `Cache-Control: no-store`.

`GET /api/avatar` (owner, 2026-11-18) serves the signed-in user's GitHub
picture same-origin: the Worker fetches
`avatars.githubusercontent.com/u/<numeric id>` server-side (no redirects,
10 s, 256 KB, png/jpeg/gif/webp only), caches it per id for a day, and
answers `private, max-age=86400` with `vary: Cookie`; 401 without a session,
404 for anything else (`workers/run/src/avatarRoute.ts`).

The sign-in handoff uses `GET /auth/login`, `GET /auth/callback` and
`POST /auth/logout`. `GET /auth/sessions` redirects to the accounts panel.
Sign-in is on only on Run's own host with the
`ACCOUNTS` binding (accounts' `RunEntrypoint`), the `RUN_AUTH` D1 database and
the secrets `RUN_STATE_KEY` and `RUN_RATE_KEY`; otherwise `/auth/*` stays a
JSON 404, as in local `wrangler dev` and the e2e suites. The deploy jobs apply
`workers/run/migrations` to `RUN_AUTH` before the code. The owner's go-live
steps are in docs/ops/go-live-staging.md.

The serialized staging deploy checks the secret names on `run-staging` before
upload. It stops if the list cannot be verified or either sign-in key is
missing. Only when `PENDANT_SUBJECT_KEY` is absent does CI generate 32 random
bytes, encode them as unpadded base64url and include the key in Wrangler's
temporary secrets file. The job deletes the file on exit and checks the name
after deployment. A failed check requires investigation. Never replace an
existing key in a routine deploy because existing pairings depend on it.

### Recovering a deleted run-staging

The Run deploy needs both sign-in keys before it can create the pendant key.
Accounts can add those keys only to an existing Worker. A failed list request
alone does not prove deletion. Have the owner confirm the deletion first.

1. If the Worker is gone, the owner arranges a reviewed, staging-only CI
   recovery change to recreate `run-staging` with the pendant disabled.
   Keep production blocked. The ordinary deploy cannot bootstrap this case.
   Do not treat a failed list request as an empty list.
2. Once the Worker exists, run the Accounts `staging-secrets` workflow for
   `run-staging`. It creates missing `RUN_STATE_KEY` and `RUN_RATE_KEY`
   values in CI. Start here if only those keys were lost.
3. Remove any temporary recovery change. Run the standard staging deploy
   and check its secret verification and smoke results before resuming
   staging tests. Never enter or copy key values by hand.

### Rolling back staging

Choose a version that already had the current pendant key. Rolling back
past the deploy that created it can leave the serving version without it.
CI checks names on the script and cannot establish which key a particular
version serves. If the next deploy sees the name missing it creates a new
key. After replacement, every staging pendant must pair again. Plan that
recovery with the owner before crossing the original deploy.
Production has no pendant provisioning step.

The Worker also serves `/api/firmware/releases`, `/api/catalog/tools`,
`/api/records/*` and `/api/files/*` (`workers/run/src/dataRoute.ts`).
Account data requests require the `RUN_DATA` binding and a validated session.
`/firmware` and `/firmware/` redirect to `/update/`. Unknown API or auth
paths return a JSON 404. An uncaught error returns 500 with security headers.

`workers_dev: false` and `preview_urls: false` are set explicitly at the top
level and in `env.staging` (H45: every extra hostname is a separate origin
with its own serial grant). `tools/gates/src/deploy/wranglerConfig.ts` checks
these and the rest of the configuration in the unit tests and again in the
deploy preflight.

## Local

```
pnpm build                                  # apps/web/dist
pnpm --filter @synthetos/run-worker dev     # wrangler dev, http://localhost:8787
# In another terminal, with the committed RUN_DATA binding present
RUN_STORAGE_ENABLED=true node tools/gates/src/smoke/cli.ts --base-url http://localhost:8787
pnpm e2e                                    # production-mode suite against wrangler dev
pnpm e2e:staging                            # staging-mode headers
pnpm e2e:artifact                           # the CI e2e job: artifact, suite, canary
```

`pnpm e2e` (tools/e2e) needs a Chromium for Playwright
(`node_modules/.bin/playwright install chromium`). It asserts:
- the exact header set, once each, on the shell, every subresource, the 404
  page, `/api/health` and the other `/api` and `/auth` paths;
- the shell renders with zero CSP violations and zero console errors, the
  self-hosted Plex faces load, and no request leaves the origin (the
  origin guard checks this for every test, see docs/ops/ci.md);
- an inline `<script>` added to the built page is blocked with a
  `script-src-elem` violation (and, as a control, runs when the CSP header
  is removed);
- no Trusted Types policy can be created after start-up (both names are
  claimed by `apps/web/src/security/tt.ts`; `default` and others are
  refused), and HTML and script-URL sinks refuse plain strings;
- Permissions-Policy denies `serial` and the other device APIs on the
  anonymous shell in both deployed modes.

The CI `e2e` job (P0-06) runs both suites against the build artifact.
See docs/ops/ci.md, "The e2e job".

## The artifact

The `build` job builds the Worker twice with
`tools/gates/src/build/worker-cli.ts` and compares the outputs, as it does
for the web bundle. The builder erases TypeScript types with Node's own
`stripTypeScriptTypes` and rewrites `./x.ts` imports to `./x.mjs`; it
refuses npm, parent-directory and dynamic imports in the site code. The
builder also emits the data Worker under `data/` and the backup Worker under
`backup/`. The artifact contains `run-web.tar` and `run-worker.tar`, each with
a SHA-256 manifest. The main-push attestation covers all four files.

## A deploy, step by step

`deploy-staging`, then `deploy-production` (owner approval):
1. Check the four downloaded files against the sha256 the `build` job
   published as its outputs (artifact poisoning, P0 review), then verify the
   attestation of all four and the extracted trees.
2. Production first runs `deploy/data-preflight-cli.ts` for the private
   data configuration. With the committed identifiers it requires the D1
   migration token. Both jobs then run site preflight (`deploy/preflight.ts`).
   The site configuration must pass every
   check, including a positive allowlist of keys (no `build` in any scope:
   wrangler runs `build.command` even under `--no-bundle`, with the deploy
   token); `account_id` is a real account id (the current account, D39), not the placeholder; it
   equals the `CLOUDFLARE_ACCOUNT_ID` variable. It then writes
   `workers/run/wrangler.deploy.json`, rebuilt from the allowlisted keys
   only (it refuses to overwrite an existing file). Site commands including
   rollback use this file. Data and backup operations use separate generated
   configs. Preflight also refuses while any
   dotenv file (`.env`, `.env.*`) exists in the working directory: wrangler
   loads `.env`, `.env.local`, `.env.<env>` and `.env.<env>.local` into its
   own environment whatever `--config` says, so a committed
   `CLOUDFLARE_API_BASE_URL` there would send the deploy token elsewhere.
   ci-policy `deploy-config` refuses `--cwd` and `--env-file` on wrangler
   calls and requires the exact `--config` path.
3. Staging runs `smoke/cli.ts --env staging --pre-deploy` with the
   Cloudflare token and account ID. The Access API must confirm no application
   covers staging. An unreachable host is tolerated only at this pre-check
   after a clean API result, to allow the first deploy. Post-deploy smoke
   requires public reachability. Staging then provisions its data resources
   and writes the private data configuration.
4. **Previous state**: the newest `run-deployed-<env>` artifact from a `push`
   run of `ci.yml` on `main` in this repository (`deploy/previous.ts`; a pull
   request run can never qualify). None means a first deploy, with a warning.
   The state is only a claim (any job of such a run could upload that
   name), so for every commit it names the job finds that commit's `ci.yml`
   push run, downloads its `run-web` artifact and `gh attestation verify`s
   the `run-web.sha256` manifest (signer workflow, `main`, source digest =
   that commit).
5. **Asset retention** (`deploy/retention.ts`): hashed `assets/**` files that
   stopped being current less than 14 days ago are merged into the site.
   Refused: state from the other environment, a file whose bytes do not
   match the recorded hash, a hashed name with different bytes in the new
   build, timestamps in the future, and a retained file that the attested
   manifest of its commit does not list with the same sha256. A file whose
   commit has no verified manifest is dropped. Only `assets/**` names with a
   content hash and a `js`, `css`, `woff2` or `png` extension are ever
   retained: never HTML, SVG, XML, text or `_headers`. The merged tree is
   scanned again.
6. Apply the reviewed `RUN_AUTH` migrations when site preflight emits
   `run_auth=true`. Apply `RUN_DATA_DB` migrations and deploy
   `worker/data/index.mjs` before the site (always in staging, when
   `data_config.outputs.ready` is true in production). Both migrations use
   `wrangler d1 migrations apply <binding> --remote` with the corresponding
   generated config and the D1 token. Only the staging site and its
   `RUN_AUTH` migration add `--env staging`. The data Worker uses its own
   environment-specific config without an `--env` flag.

   The job runs the pinned `ci/deploy-toolchain/node_modules/.bin/wrangler`.
   These are the deployment arguments in workflow order. Only one site
   command runs per job. The site step sets `"$@"` to
   `--secrets-file "$RUNNER_TEMP/run-worker-keys.json"` when the optional
   release key is present, or to no arguments otherwise.

   ```sh
   # Private data Worker
   wrangler deploy worker/data/index.mjs --no-bundle --config workers/run-data/wrangler.deploy.json
   # Site in deploy-staging
   wrangler deploy worker/index.mjs --no-bundle --config workers/run/wrangler.deploy.json --env staging --assets deploy-site "$@"
   # Site in deploy-production
   wrangler deploy worker/index.mjs --no-bundle --config workers/run/wrangler.deploy.json --assets deploy-site "$@"
   ```
7. **Smoke test** (`smoke/cli.ts --env <env>`):
   - both: the shell, its entry script, a 404 and `/api/health` with the
     exact fail-closed headers (an anonymous document carries `serial=()`);
   - staging also: no Access application covers the host (Cloudflare API)
     and an anonymous `/` reaches the Worker, not an Access login (OD-40);
   - both: workers.dev and preview URLs off (Cloudflare API) and the
     workers.dev hostname unreachable or returning HTTP 400 or higher; DNSSEC validated by two resolvers;
     a CAA record naming only the allowed CAs; the certificate issuer.
   - production also probes `/api/records/tool` signed out. Preflight's final
     `run_data` output sets `RUN_STORAGE_ENABLED` for this check. It expects
     401 with the binding and 503 without it.
8. After successful smoke, upload `run-deployed-<env>` (`retention.json` and
   its assets), provision private backup resources and, if ready, deploy
   `worker/backup/index.mjs` with `--no-bundle --config workers/backup/wrangler.deploy.json`.
   Backup failure fails the job and leaves the site in place. A failed staging
   job blocks production.

### What rolls back

CI attempts to restore the previous **site Worker** version only when
`failure() && steps.deploy.outcome == 'success' && steps.site_smoke.outcome == 'failure'`.
A migration, data deploy, site deploy or later backup failure alone cannot
trigger that step. The job stays failed after a successful undo. This operation
leaves the data Worker, D1 migrations, R2 objects and backup Worker untouched.

The undo cannot cross the staging deploy that first adds the PendantRoom
Durable Object class (migration `pendant-v1`): Cloudflare refuses a rollback
across a class change, so if that one deploy fails its smoke test, staging
stays on it and the step reports "STILL LIVE"; fix forward with a new deploy.

The following are the workflow's alternatives, shown for log comparison only.
The job supplies the Cloudflare credentials and the generated site config.

```sh
# deploy-staging
node tools/gates/src/deploy/rollback-cli.ts staging ci/deploy-toolchain/node_modules/.bin/wrangler
# deploy-production
node tools/gates/src/deploy/rollback-cli.ts production ci/deploy-toolchain/node_modules/.bin/wrangler
```

`deploy/rollback.ts` passes `rollback --config workers/run/wrangler.deploy.json`,
then `--env staging` for staging only, then
`--yes --message 'post-deploy smoke test failed'`. If Wrangler fails,
the wrapper checks Worker presence and reports absent, still live or unknown.
Presence alone cannot verify the active version. Escalate a failed rollback to
the owner immediately, check deployment history for the affected Worker and
verify the serving version and smoke results before treating it as recovered.

## Acceptance checks

Follow [the manual checks in §3](access.md)
for public staging. Check production independently in a private window.
The anonymous shell must have `serial=()`. Confirm the signed-in shell grants
serial only for an account with `run.connect`.

`tools/gates/test/smoke.test.ts` exercises broken headers against a local
server. Keep that evidence separate from a live deployment drill. Any live
drill needs owner coordination. Keep both public hosts' security headers intact.
