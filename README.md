# Synthetos Run

Run is a browser workspace for Synthetos CNC controllers. Use it to configure
a board, preview G-code, check a job and send it to a connected machine.

## Open Run

Open [run.synthetos.com](https://run.synthetos.com) in desktop Chrome or Edge.
Sign in with GitHub through Synthetos Accounts. Access is by invitation.
To connect a machine, your account needs permission to connect and you must
choose a serial port in the browser. Run uses Web Serial. Some boards and
firmware versions allow read-only access.

Run saves your projects and library in this browser, even when you sign in.
[Account sync](docs/ops/library-sync.md) is enabled only on staging and
local loopback hosts.
[Back up your work](docs/help/projects-zip.md) before you switch browsers or clear site data.

> [!WARNING]
> **This software is not an emergency stop.** Your machine must have a hardwired,
> latching E-stop that removes motor and spindle power in hardware. Read the
> [safety contract](SAFETY.md) before connecting a machine.

## Repository layout

| Directory | What lives here |
| --- | --- |
| [apps/web](apps/web/) | Preact workspace and Vite build |
| [apps/cli](apps/cli/) | Node.js tools for hardware bench tests |
| [packages](packages/) | G-code parsing and preview, machine sessions, controller protocols, safety checks and shared data types |
| [workers/run](workers/run/) | Cloudflare Worker that serves the app, manages sessions and routes API requests |
| [workers/run-data](workers/run-data/) | Account records in D1 and files in R2 |
| [workers/backup](workers/backup/) | Scheduled database and file backups |
| [tools](tools/) | CI checks, browser tests, catalog generation and backup utilities |
| [docs/ops](docs/ops/) | Deployment, account sync and backup runbooks |

## Develop and test

Use Node.js 22.18.0 or later and Corepack. The repository pins pnpm 10.34.6.
From the repository root, install dependencies and start the web app.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm --dir apps/web dev
```

Open the local URL Vite prints. This starts the UI only. For browser tests
without hardware, see [Fake serial](docs/testing/fake-serial.md). Before
testing with a controller, follow the [bench guide](docs/bench/GUIDE.md)
and check the [firmware sources](docs/ops/firmware-sources.md).

Run the checks that cover your change. These examples test the web shell
and Worker sign-in flow, then type-check and build the web app.

```sh
corepack pnpm --dir apps/web exec vitest run test/shell.test.ts
corepack pnpm --dir workers/run exec vitest run test/auth.test.ts
corepack pnpm --dir apps/web typecheck
corepack pnpm --dir apps/web build
```

## Review and release

1. Open a pull request against `main`. [CI](docs/ops/ci.md) runs the full
   gates, including dependency and license checks, unit tests, mutation tests
   when safety, protocol or testkit code changes, reproducible builds, bundle
   scans and browser tests.
2. Under the [single-maintainer policy](docs/ops/branch-protection.md),
   GitHub requires zero PR approvals. Changes to [safety paths](tools/gates/src/shared/safetyPaths.ts)
   still require independent review. Complete the SAFETY §8 checklist and commit
   the [review record](docs/safety/reviews/README.md) as the only change
   after the reviewed commit. The owner merges these PRs.
3. On a push to `main`, CI attests the build. When `RUN_DEPLOY_ENABLED`
   is `true`, CI deploys to staging after the checks pass. Once staging
   passes, the owner approves the production deployment in GitHub.
   CI deploys the same artifacts and runs smoke tests.
4. A [release tag](RELEASES.md) such as `run-v1.2.3` records the deployed
   commit. Creating the tag does not start a build or deployment.

See the [operations runbooks](docs/ops/) for deployment and recovery,
[SAFETY.md](SAFETY.md) for the safety contract and [SECURITY.md](SECURITY.md)
for reporting security issues.

## License

Run is licensed under [AGPL-3.0-or-later](LICENSE).
See [NOTICE](NOTICE) and [third-party notices](THIRD_PARTY_NOTICES.md).
