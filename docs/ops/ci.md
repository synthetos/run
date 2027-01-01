# CI, the attested artifact and the deploy gate

ROADMAP P0-03, RUN_PLAN §6.2, SAFETY H12 and H46. The workflow is
`.github/workflows/ci.yml`. The pull-request review check is
`.github/workflows/safety-review.yml`.

## Jobs

| Job | Runs on | Holds | What it does |
|---|---|---|---|
| `verify` | PRs targeting main, main pushes, nightly and manual runs | no secret, `contents: read` | Full install plus `ci/deploy-toolchain` for local restore tests (both `--frozen-lockfile --ignore-scripts`), then typecheck, lint, dependency-cruiser, licence gate, CI policy (`pnpm ci-policy`), unit tests |
| `mutation` | PRs targeting main that touch safety, protocol or testkit (incremental, 20 min); nightly 06:00 UTC and manual dispatch (full, 360 min). Steps skipped on main pushes | no secret, `contents: read` | Safety mutation whole-score 90% gate; independent of `verify`; nothing needs it, so attestation and deploys never wait for it |
| `build` | PRs targeting main, main pushes, nightly and manual runs | no secret, `contents: read` | Two clean checkouts (`a/`, `b/`). In each one it installs **only the production build toolchain** from a lockfile subset, then builds the web bundle and the Worker script (`tools/gates/src/build/worker-cli.ts`, P0-04). It fails unless the two `dist/` trees, and the two Worker builds, are byte-identical. Then it runs the bundle scan and uploads the artifact `run-web` (`run-web.tar`, `run-worker.tar` and their `.sha256` manifests) |
| `e2e` | PRs targeting main, main pushes, nightly and manual runs | no secret, `contents: read` | Downloads the artifact and checks it against its manifests, then runs the Playwright suite against `wrangler dev` serving **that artifact** under the origin guard (T-S25), then the third-party canary. See "The e2e job" below |
| `e2e-fake-serial` | PRs targeting main, main pushes, nightly and manual runs | no secret, `contents: read` | Builds the fake-serial TEST artifact from the same commit (before anything else lands in the checkout), downloads and verifies the production site, proves the two differ only in the transport seam chunk (`tools/gates/src/artifact/diff-cli.ts`), then runs the fake-serial Playwright suite against the test artifact. Uploads nothing; the test build is never attested or deployed. See docs/testing/fake-serial.md (P0-14) |
| `attest` | push to `main` only | `id-token: write`, `attestations: write` | Signs SLSA build provenance for `run-web.tar`, `run-worker.tar` and their manifests with `actions/attest-build-provenance`. It verifies the downloaded digests without checking out repository code |
| `deploy-staging` | push to `main` and `vars.RUN_DEPLOY_ENABLED == 'true'` | `staging`, deploy credentials below, `actions: read` for asset retention | Installs pinned Wrangler without install scripts, verifies provenance and manifests, checks that staging is public, provisions data resources and merges retained assets. Applies migrations, deploys the data and site Workers, checks the site, saves deployment state and prepares the private backup Worker |
| `deploy-production` | same gate after staging succeeds | `production` (owner review), same credential names and asset access | Promotes the same attested bytes using reviewed production identifiers and data preflight. See [Worker deployment and rollback](worker.md#a-deploy-step-by-step) |

Each deploy environment supplies `CLOUDFLARE_API_TOKEN` and the separate
`CLOUDFLARE_D1_API_TOKEN`. The optional `RUN_GITHUB_RELEASES_TOKEN` is confined
to the site deploy step. See [environment settings](branch-protection.md#2-environments).

Two other workflows use the protected production environment on manual dispatch
from `main`. `production-provision.yml` prints resource identifiers for review.
`database-restore.yml` runs the [database restore procedure](database-backups.md).
Both run independently of the CI deploy switch.

[Restore one staging account](../../.github/workflows/restore-staging-account.yml)
also runs by manual dispatch from `main` independently of `RUN_DEPLOY_ENABLED`.
The secret-free `plan` checks the inputs. The owner approves a disposable
`preview` in `restore-staging-preview`. Only a request with `promote` selected,
a successful preview and a nonempty receipt can reach the separate owner
approval in `restore-staging-promote`. Promotion repeats the rehearsal and
checks the receipt before restoring an empty staging account. Both environments
set the variable `CLOUDFLARE_ACCOUNT_ID` and secrets `STAGING_MIRROR_READ`
and `RESTORE_CATALOG`. Only promote has the secret `STAGING_RESTORE_TOKEN`
and variable `RUN_DATA_STAGING_DATABASE_ID`. Follow the
[drill procedure](account-data-restore.md) and
[environment settings](branch-protection.md#2-environments).

Every action is pinned to a full commit SHA. No job uses `pull_request_target` or `workflow_run`, so pull
requests from forks run only the secret-free jobs.

### Incremental mutation gate

`verify` has a 60-minute timeout and no longer runs Stryker. The independent
`mutation` job is off the deploy path: no job needs it, so `attest` and both
deploys never wait for it, and a failed or cancelled mutation job does not
block deployment. The `mutation-job` policy refuses any `needs:` that names it.

It does real work in two cases:

- **Nightly (06:00 UTC) and `workflow_dispatch`:** a full pass with
  `--incremental --force`, which retests every mutant and writes a new
  incremental file. Time limit 360 minutes. These are the only runs that save
  the cache, and only on main.
- **PRs targeting main that change `packages/safety/`, `packages/protocol/`,
  `packages/testkit/`, or the two configs `packages/safety/stryker.config.json`
  and `packages/safety/vitest.stryker.config.ts`:** an incremental pass
  against the restored results. Time limit 20 minutes.

What a PR changes is read from GitHub's merge commit against its first parent,
the main it is tested with. The PR's recorded `base.sha` is not used: it can be
an older main, and then main's own later changes counted as the PR's. If the
merge commit cannot be read, the job runs.

On pushes to main and on other PRs the job starts, finds nothing to do and
skips its steps. Editing SAFETY.md, `docs/safety/OLD-S.md`, `.nvmrc`,
`package.json`, `pnpm-lock.yaml`, `test-fixtures/` or this workflow no longer
starts a PR run. The nightly full pass covers those.

`packages/safety/reports/stryker-incremental.json` is the only cached file.
No cached file means a full pass, which does not fit a PR's 20 minutes. Stryker
still evaluates the whole mutation score against the unchanged
`thresholds.break: 90`; it does not gate only changed mutants. Other
secret-free jobs also run on the nightly and manual events; attestation and
deploys remain main-push-only. The workflow concurrency group includes the
event name, so a long nightly or manual run on main never holds a main push
as pending.

The separate `actions/cache/restore` and `actions/cache/save` actions are pinned
to v4.2.4 commit `0400d5f644dc74513175e3cd8d07132dd4860809`. Restore is read-only.
Save runs only after success on main nightly/manual runs; PRs, main pushes
and other branches never save. Manual runs on another branch still retest all
mutants but do not publish cache results. GitHub's branch scoping prevents PR
caches from replacing main's cache. Keys (`mutation-v2-`) include OS, lockfile
and the two Stryker/Vitest configurations, plus run ID/attempt for immutable
fresh entries; the restore prefix selects the newest compatible entry. SAFETY.md
and fixtures are not hashed, so editing them keeps the results. Cache eviction
only makes the next run slower. Nightly full runs also cover changes incremental
analysis cannot detect (for example indirect dependencies or fixture files).

The `mutation-job` policy pins the executable job shape, including setup,
cache path/keys/save condition, event selection and exact Stryker commands.
Additional steps, job/step conditions, shell overrides and command suffixes
require policy review. Existing secret, permission and SHA rules still apply.
This is repository consistency checking; branch protection remains the control
against a PR rewriting both the workflow and its policy.

References: [Stryker incremental mode](https://stryker-mutator.io/docs/stryker-js/incremental/),
[configuration](https://stryker-mutator.io/docs/stryker-js/configuration/),
[GitHub cache action](https://github.com/actions/cache/tree/0400d5f644dc74513175e3cd8d07132dd4860809).

### Why the deploy jobs cannot run on a pull request

- Each deploy job's `if:` is a plain conjunction of equalities:
  `github.event_name == 'push' && github.ref == 'refs/heads/main' && vars.RUN_DEPLOY_ENABLED == 'true'`.
  It is false for every `pull_request` event, whatever the branch.
  `tools/gates/test/workflow-policy.test.ts` evaluates it against pull
  request contexts.
- The first step of each deploy job checks `GITHUB_EVENT_NAME` and
  `GITHUB_REF` again at run time and fails if either is wrong.
- Both deploy environments should allow only `main` (owner settings in
  branch-protection.md). Keep deployment credentials in those environments.
- `pnpm ci-policy` fails the `verify` job if any of this changes:
  - a deploy condition loses a term or gains `||`, `!` or a function;
  - a deploy job stops needing `verify`, `build`, `e2e`, `e2e-fake-serial` and `attest`;
  - any job starts needing `mutation` (`mutation-job`);
  - another job in `ci.yml` names an environment or references secrets.

**Proof in the logs** (ROADMAP acceptance, needs the GitHub repository).
Open any PR. The run summary lists `attest`, `deploy-staging` and
`deploy-production` as **skipped**. Save the run URL in the P0-03 PR.

## The e2e job (P0-06)

ROADMAP P0-06: "the `e2e` job runs Playwright against `wrangler dev` serving
the attested artifact, intercepts requests to assert no external origins,
and runs the header tests. Acceptance: T-S25 passes in CI. A third-party URL
in a built page fails the job."

1. **Install.** A full frozen, script-free install (the job holds no secret
   and uploads nothing, so test tools here cannot reach the artifact the
   deploy jobs use), then Chromium through `playwright install --with-deps`.
2. **The artifact.** It downloads `run-web`, extracts `run-web.tar` to
   `site/` and `run-worker.tar` to `worker/`, and verifies both against
   their manifests. These are the bytes `attest` signs and the deploy jobs
   deploy.
3. **The suite** (`pnpm --filter @synthetos/e2e e2e`). The job-level env
   sets `RUN_E2E_SITE` and `RUN_E2E_WORKER`, which put the suite in
   **artifact mode** (`tools/e2e/src/served.ts`): `wrangler dev
   worker/index.mjs --no-bundle --assets site --config
   workers/run/wrangler.jsonc`. The staging headers suite follows with
   `pnpm --filter @synthetos/e2e e2e:staging` against the same bytes.
   Both use the checked-in config locally. Deployment uses generated configs.
   Setting only one of the two is refused. `served-bytes.e2e.ts` checks that
   every file of `site/` is served unchanged, so the header, CSP and Trusted
   Types results hold for exactly these bytes.
4. **The origin guard** (`tools/e2e/src/guard.ts`) is installed on every
   test's browser context by `specs/fixtures.ts`. ESLint refuses a spec that
   imports `test` straight from Playwright, so no test runs without it. It
   fails the test on any request or WebSocket to another origin (and aborts
   it, so nothing reaches a third party even from CI), on any
   resource-loading attribute in a document that points to another origin
   (including `dns-prefetch` and `preconnect` hints, which never become
   requests), and on any CSP violation the test did not declare.
   `origin-guard.e2e.ts` proves each layer in every run.
5. **The canary** (`pnpm --filter @synthetos/e2e canary`,
   `tools/e2e/src/canary.ts`). It copies `site/` to a temporary directory,
   plants a third-party URL in each built page (an image in `/`, a
   stylesheet in `/safety/`, a script in `/privacy/`, a dns-prefetch hint in
   the 404 page; all under `.invalid`), runs the whole suite against the copy
   with the artifact's Worker, and **passes only if the suite fails and the
   origin guard names every planted URL**. A canary run that passes, or that
   fails for another reason (wrangler did not start), fails the job. This is
   the acceptance "a third-party URL in a built page fails the job", checked
   on every run rather than once.

The policy rule `e2e-job` keeps this shape: no `if:`, `needs: [build]`, the
two env values (named nowhere else in the job, so no step can point the
suite elsewhere), the manifest checks, then the suite, then the canary.

Locally, `pnpm e2e:artifact` does the same: it builds, assembles an
artifact in a temporary directory (copies instead of tar files), verifies
it, runs both suites in artifact mode and runs the canary.

## The CI policy (`pnpm ci-policy`)

`tools/gates/src/workflow/policy.ts` checks the three manual operations workflows
against their reviewed definitions. For the other workflows it accepts a
restricted subset of YAML and rejects anchors, aliases, merge keys and tabs.

| Rule | Meaning |
|---|---|
| `secret-outside-deploy` | In `ci.yml`, only deploy jobs can reference secrets. The D1 and release tokens each have specific step restrictions. The gate rejects `secrets: inherit`, `secrets[...]` and `toJSON(secrets)` |
| `deploy-gate` | The deploy condition, the `needs` list and the protected environment are as described above |
| `environment-outside-deploy` | Only the two deploy jobs in `ci.yml` name environments. The manual workflows have their own reviewed definitions |
| `unpinned-action` | Every `uses:` names a full 40-character commit SHA |
| `banned-trigger` | No `pull_request_target`, no `workflow_run` |
| `expression-in-run` | No `${{ }}` inside a `run:` script. Values arrive through `env:`, so a PR title or branch name can never become shell code |
| `write-permission` | Top-level permissions are read-only. Only `attest` may hold `id-token: write` and `attestations: write`. `write-all` is refused |
| `continue-on-error` | Refused, so a failing gate always fails the run |
| `mutation-job` | Reviewed unconditional mutation job, PR inputs, 20/360-minute limits, nightly/manual-only cache save, incremental/full triggers; no job may need it |
| `verify-job` | `ci.yml` runs on `pull_request`, and `verify` is unconditional and runs `pnpm -r test` |
| `fake-serial-job` | `e2e-fake-serial` is unconditional, needs `build`, builds the test artifact before downloading anything, verifies the production site, runs the artifact diff, then the fake-serial suite; uploads nothing; never names `RUN_E2E_SITE`/`RUN_E2E_WORKER` |
| `e2e-job` | `e2e` is unconditional, needs `build`, serves the extracted artifact (job-level `RUN_E2E_SITE`, `RUN_E2E_WORKER`, named nowhere else in the job), verifies it, then runs the suite, then the canary |
| `artifact-digest` | `build` publishes the sha256 of the four artifact files as job outputs (only it can set them); `e2e`, `e2e-fake-serial`, `attest` and both deploys check the downloaded files against `needs.build.outputs.*` right after the download and before they attest, extract or deploy anything. An artifact replaced under the same name by another job of the run (artifact poisoning) is therefore never attested, tested or deployed |
| `deploy-rollback` | The site deploy step has `id: deploy`. The job attempts a site rollback with `deploy/rollback-cli.ts <env> ci/deploy-toolchain/node_modules/.bin/wrangler` under exactly `if: failure() && steps.deploy.outcome == 'success' && steps.site_smoke.outcome == 'failure'` |
| `deploy-config` | Site preflight uses `preflight.ts workers/run/wrangler.jsonc <env> --write workers/run/wrangler.deploy.json`. Wrangler uses the generated site configuration for site operations. Reviewed data and backup commands use their own generated `workers/run-data/wrangler.deploy.json` and `workers/backup/wrangler.deploy.json` |
| `smoke-credentials` | Every smoke-test step of a deploy job, the staging `--pre-deploy` public check (OD-40) included, sets `CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}` and `CLOUDFLARE_ACCOUNT_ID: ${{ vars.CLOUDFLARE_ACCOUNT_ID }}` in its own `env:` (a step's env is not inherited by the next step). `deploy-staging` must run the pre-deploy check |
| `bench-never-in-ci` | No line of any workflow builds, checks, scans, tests or serves the localhost bench build (P1-00, D41, accepted 2026-11-02): `BENCH_REFERENCES` (`dist-bench`, `build:bench`, `bench:check`, `bench:serve`, `e2e:bench`, the bench CLIs and Playwright config, ...) and `BENCH_REFERENCE_PATTERNS` (`--mode`/`-m` and `--target` with `bench` however spaced or quoted, and the root `pnpm check`, which builds the bench artifact) in `tools/gates/src/workflow/policy.ts` |
| `safety-review-job` | `safety-review.yml` checks out the base commit only, fetches each reviewer's repository permission and passes it to the gate (`--permissions`), and fetches the PR's recorded independent review `docs/safety/reviews/pr-$PR_NUMBER.md` at the head plus GitHub's compare of its reviewed commit with the head, and passes both (`--pr`, `--record`, `--record-compare`; D40). This is the rule against a PR weakening its own enforcement workflow: replacing the gate step with `run: true` fails it. The only condition it allows skips drafts, and only while marking a PR ready runs the job again. It checks the file as committed. A PR can edit this policy too, so it is a secondary control behind native branch protection (docs/ops/branch-protection.md) |

`pnpm ci-policy` also runs two more checks:
- **CODEOWNERS** (`tools/gates/src/codeowners`):
  - every path in the in-repo `SAFETY.md` §8 list, plus
    `vendor/tinyg-hil-tables/**` and `pnpm-lock.yaml`, is listed and owned by
    the owner;
  - no later line takes any of them away (in CODEOWNERS the last matching
    line wins);
  - no line is one that GitHub would silently ignore.
- **Accounts binding** (`tools/gates/src/bindings`, D39): run, accounts, the
  site and forumbot share one Cloudflare account, where service bindings
  work. Every wrangler configuration in the tree (outside dependencies and
  build output) is read, and any other than `workers/run/wrangler.jsonc`
  that binds `accounts` (a service named `accounts` or `accounts-*`, the
  `RunEntrypoint` entrypoint, a Durable Object, Workflow or tail consumer
  hosted by accounts, at the top level or in any environment) fails, as does
  any `wrangler.toml` (the check cannot read it) or configuration that does
  not parse.

## The minimal build toolchain

All test, lint and boundary tools are devDependencies of the workspace
root, and pnpm always installs the root, even under `--filter`. So
`tools/gates/src/build/cli.ts install <checkout>` does four things:
1. It empties the root importer, in `package.json` (no devDependencies) and
   in `pnpm-lock.yaml` (`.: {}`). Every other lockfile line stays the same,
   including every integrity hash.
2. It runs `pnpm install --frozen-lockfile --ignore-scripts --filter-prod @synthetos/web...`,
   which follows only `dependencies` between workspace packages, so the
   dev-only test kit is never installed in the build job.
3. It restores both files byte for byte.
4. It fails if the store contains any root devDependency, or any
   devDependency of a workspace package outside the build (wrangler, for
   example). Type-only `@types/*` packages are allowed.

The production workspace closure starts at `@synthetos/web`. Only
`apps/web` is a build importer (`tools/gates/src/build/toolchain.ts`).
Check the install log for the package count at the current lockfile.

## Reproducibility

The two builds run in different directories, so an absolute path, a
timestamp or any other non-determinism makes the comparison fail. Two
settings in the web config matter here:
- `apps/web/vite.config.ts` refuses to build under any `NODE_ENV` other than
  unset or `production`. Vite keeps a preset `NODE_ENV`, and a development
  bundle embeds absolute source paths. The reproducibility test caught this
  under vitest's `NODE_ENV=test`.
- The JSX runtime is pinned to `development: false`.

`pnpm repro` runs the same check locally: it clones `HEAD` twice, installs
the subset, builds both, compares them and runs the scan.

## The bundle scan

`tools/gates/src/bundle/scan.ts` (`pnpm scan`, the `build` job and both
deploy jobs). Every call names a **target** (P1-00, ci-policy
`bundle-scan-target`):

| Target | Who scans with it | Web Serial |
|---|---|---|
| `staging` | `pnpm scan`, the `build` job (the attested artifact), `deploy-staging` | admitted only in `assets/serial/*.js`, the Web Serial transport's chunk |
| `production` | `deploy-production` | admitted only in `assets/serial/*.js` (OD-29) |

The two deploys scan the same attested bytes plus each host's retained assets.
The Worker controls browser access to Web Serial with Permissions-Policy.

What goes into `assets/serial/` is decided by contents, like `assets/cloud/`:
the machine worker's build gives `packages/machine/src/webSerialTransport.ts`
its own chunk, filed there only when it holds that module alone (and
Rolldown's runtime helper). dependency-cruiser lets the transport import
types only, so nothing else can join it; if anything did, the chunk would be
filed under `assets/` and fail the scan.

It fails on any of these:
- any `scheme://` origin literal, except:
  - the XML namespace URIs, by exact match;
  - run's own origins, and only inside `assets/cloud/`;
- `//host` references;
- `javascript:` and `vbscript:` URLs;
- any network identifier (`fetch`, `XMLHttpRequest`, `WebSocket`,
  `EventSource`, `importScripts`, `sendBeacon`) outside `assets/cloud/`;
- any file type it does not know;
- an empty bundle.

What goes into `assets/cloud/` is decided by **contents**, not by name
(`apps/web/build/chunks.ts`):
- a code-splitting group gives `apps/web/src/cloud/**` its own chunk;
- that chunk is filed under `assets/cloud/` only if every module in it is
  cloud code or a permitted cloud dependency (contracts, provenance,
  valibot, or Rolldown's runtime helper).

A module elsewhere that happens to be called `cloud.ts` lands in `assets/`
and fails the scan. Vite's modulepreload polyfill is disabled because it
contains a `fetch` call.

### P0-13 rules (T-S40, SAFETY §8 item 31)

These apply to every text file, cloud chunks included:
- `testkit-marker`: the value of `TESTKIT_MARKER`
  (`packages/testkit/src/marker.ts`, read from there, never copied);
- `mock-serial-port`: the name `MockSerialPort`;
- `transport-query`: `transport=` as query text, or
  `.get('transport')`/`.has`/`.getAll` (there is no `?transport=` switch);
- `url-scheme`: any URL scheme other than `data:` and `blob:` that the rules
  above do not already report (`mailto:`, `tel:`, `about:`, `file:` ...), in
  JavaScript and JSON string literals, HTML/SVG URL attributes and meta
  refresh, and CSS `url()` and `@import`;
- `web-serial`: `navigator.serial` and the names `requestPort` and
  `getPorts`, outside the serial chunk on either deployment target (OD-29,
  together with the `run/no-web-serial` lint rule),
- `capability-lookup` (P0 review): in code (`.js`/`.mjs` chunks and inline
  scripts), `navigator` other than as a static read of a reviewed data
  property or under `typeof`, a window alias (`globalThis`, `window`,
  `self`) with a computed key or used as a value, and `Reflect` anywhere.
  The policy is in `tools/gates/src/shared/capabilities.ts`, which the lint
  rule `run/no-capability-lookup` and the source check in `pnpm deps` share;
- `dynamic-import` (P0 review): an `import()` whose argument is not one
  literal string.

**Why the marker survives minification.** A minifier drops unused exports
and renames classes, so a marker export alone would vanish from a bundle
that still ships test-kit code. `marker.ts` therefore also names the marker
in a side effect (a read-only flag on `globalThis`); every module in
`packages/testkit/src/` loads it (enforced by `packages/testkit/test/marker.test.ts`);
and the package declares `"sideEffects": true`, so a bundler keeps that
statement whenever any test-kit module is bundled, even through a bare
import. `MockSerialPort` also reports its name through `Symbol.toStringTag`.

`tools/gates/test/bundle-acceptance.test.ts` proves it on real builds:
importing the test kit into an entry (bare, a used class, one deep module,
the marker itself) fails both dependency-cruiser (`entries-never-reach-testkit`)
and the scan; `transport=` handling, a `mailto:` URL and Web Serial each fail
the scan, and a `data:` URL passes.

The scan is a backstop on the built text: it cannot see a name assembled
at run time, which is why it refuses the lookups that would use one
(`capability-lookup`) rather than trying to recognise the name. The
dependency-cruiser, source-check and ESLint rules on the source are the
primary gates. None of these pattern gates can prove arbitrary JavaScript
safe. For both deployed environments the Worker denies serial by default.
It requires the matching HTTPS host and environment plus either a validated
`run.connect` session or the exact open `/update/` HTML page. See
[Worker headers](worker.md) for the loopback bench exception.

## Artifact verification

Both `e2e` and the deploy jobs run `node tools/gates/src/repro/cli.ts verify`
on each extracted tar (`site` against `run-web.sha256`, `worker` against
`run-worker.sha256`). It fails on any changed, missing or added file. The
deploy jobs first verify the attestation of all four files with
`gh attestation verify`.

## Done in P0-04

- `workers/run/wrangler.jsonc` exists, and the deploy steps are complete
  (docs/ops/worker.md). Deploys stay off until the owner sets
  `RUN_DEPLOY_ENABLED`, and the preflight refuses them while the account id
  (the current account, D39) is a placeholder.
- The build job builds all three Workers twice and compares them. The
  deployment jobs use the attested scripts with `--no-bundle`.
- P0-04 review: `--no-bundle` does not stop wrangler running a configured
  custom build (`build.command`), in the deploy job, with the deploy token.
  `checkWorkerConfig` refuses `build` in every scope and every key outside a
  reviewed allowlist, and wrangler is given only the deployment
  configuration the preflight writes from the allowlisted keys
  (`deploy-config` above; `tools/gates/test/deploy-config.test.ts` shows,
  with the pinned wrangler, the build running from the old configuration and
  not from the written one).

## Done in P0-06

- The `e2e` job runs the Playwright suite against `wrangler dev` serving the
  artifact, under the origin guard, and the third-party canary (above).
- **Proof in CI** needs the GitHub repository: the first PR run shows the
  `e2e` job's suite passing (T-S25) and the canary line
  `canary: ok. The suite failed as it must, ...`. Save the run URL in the
  P0-06 PR.

## Account storage and backups

`run-data-staging` has no route, workers.dev address or preview URL. Only run's named
service binding reaches `AppEntrypoint`. The existing secret-free Worker builder also
builds `worker/data/` from the reviewed data Worker, contracts and library/schema readers.
It enters the existing twice-compared, manifested and attested `run-worker.tar`; staging
uses `--no-bundle` for both Workers. No dependency installation or build runs with tokens.

After run configuration preflight, the staging-only provisioning step lists R2 buckets
and creates `run-files-staging` if missing, then lists D1 databases and creates
`run-data-staging` if missing. It resolves the D1 UUID by name and writes a
positive-allowlist data deployment config. The D1-only credential applies migrations,
then the deploy credential deploys run-data before run. A retry reuses resources by
name. A later failure, including a permission refusal, can leave a resource already
created; the next run finds it instead of recreating it. Records migrations are
additive; rollback of run does not delete data or roll back the data Worker.

Required permissions, on `vars.CLOUDFLARE_ACCOUNT_ID`, using dashboard labels:

- `CLOUDFLARE_D1_API_TOKEN`: **D1: Edit**, for provisioning and migrations.
- `CLOUDFLARE_API_TOKEN`: **Workers R2 Storage: Edit**, plus its existing
  **Workers Scripts: Edit** and run routing/Access smoke permissions.

No token self-inspection or API Tokens Read / Account API Tokens Read grant is required.
Actual list/create calls check access. A 401 or 403 on either R2 call names
`CLOUDFLARE_API_TOKEN` and `Workers R2 Storage: Edit`; either D1 call names
`CLOUDFLARE_D1_API_TOKEN` and `D1: Edit`. Token values and response bodies are never
printed. R2 runs first because its grant is the most likely missing permission.

Creation APIs: [D1](https://developers.cloudflare.com/api/typescript/resources/d1/subresources/database/methods/create/)
and [R2 buckets](https://developers.cloudflare.com/api/resources/r2/subresources/buckets/).
Staging provisions automatically during deployment. The protected manual
**production-provision** workflow runs from `main` and can create missing
production resources. It handles run-auth first, then calls the data provisioning
CLI with `production`. It prints the identifiers for a reviewed PR and leaves
deployment to the ordinary CI jobs.

The committed production configurations now identify `run-auth`, `run-data`
and `run-files`. Production preflight requires the separate D1 credential
for these identifiers. CI applies RUN_DATA_DB migrations, deploys the attested
`worker/data/index.mjs` without bundling, then deploys Run; production uses no `--env`.
Workflow checks enforce this order, readiness conditions and credential confinement.
A data migration/deploy failure prevents the site step and cannot roll back an unchanged site.
Run's existing site-smoke rollback remains; it never deletes data or reverses migrations.
Production smoke checks signed-out `/api/records/tool` against the binding
reported by preflight. With the committed production bindings, expect 401
and `no-store`. A 503 fails that check. Without a binding, expect 503.
CI sets `RUN_STORAGE_ENABLED` from preflight’s final `run_data` output.
Local production smoke also requires this variable (`true` or `false`).
A missing or invalid value fails the check. Preflight rejects a ready production
configuration with only ACCOUNTS in its service list. The probe checks binding
presence before authentication. It exercises no storage reads or writes.
Production [browser sync](library-sync.md) remains off.

After site smoke and asset-state upload, CI provisions private backup resources
and deploys the backup Worker when ready. Its scheduled handler runs the D1
backup cycle and separately attempts file backup in a `finally` block. Files
copy incrementally when `SOURCE_FILES` is bound. Check the database and
file logs separately as described in [database backups](database-backups.md).

### Records and files API

Records use `/api/records/<kind>` for `tool`, `material`, `machine`, `project` and
`setup` (GET up to 100 records, optional `after` cursor and `include_archived=1`) and
`/api/records/<kind>/<id>` (GET, PUT, DELETE). A project record can contain
up to 512 KiB of encoded JSON and the other kinds up to 64 KiB.

List account files with `GET /api/files` (up to 1,000 rows). Pass the
response’s `next` value as `after` until the response omits `next`.
For one file use `/api/files/<sha256>`
(PUT with declared `Content-Length` up to 50 MiB, GET as a download,
DELETE when no live project names the file). Missing or invalid lengths
return 400. For nonempty files the data Worker restores the reserved length
after RPC before streaming to R2. A new file returns 201 and an existing
file returns 200. See [file tests](../../workers/run-data/test/files.test.ts).

Record PUT takes `{parent_rev: null|number, content: record}`; DELETE takes `{parent_rev: number}`.
Unknown envelope fields are refused. Only a validated run-session subject supplies user_id;
Access identity cannot grant records access. Mutations use the existing same-origin CSRF
headers. A 401 means signed out. A 413 means quota. A record conflict
returns 409 with the current head. For files, 409 means busy or in use.
A file mismatch returns 422. A failed bucket operation can return 502.

The shared constant `ACCOUNT_STORAGE_BYTES` is 1,000,000,000 bytes (decimal 1 GB).
Every retained revision's UTF-8 content counts, including archived records.
D1 triggers enforce CAS, quota accounting, head updates and audit writes in
one transaction. File uploads reserve bytes in the same account ledger.
