<p align="center">
  <img src="docs/readme/hero.svg" alt="Run by Synthetos — From G-code to motion. Your CNC workspace, in your browser." width="1200">
</p>

<p align="center">
  <a href="https://run.synthetos.com"><strong>Open Run ↗</strong></a> &nbsp; · &nbsp;
  <a href="#the-workspace">Explore the workspace</a> &nbsp; · &nbsp;
  <a href="#developing-run">Start developing</a> &nbsp; · &nbsp;
  <a href="SAFETY.md">Safety</a>
</p>

<p align="center">
  <a href="https://github.com/synthetos/run/actions/workflows/ci.yml"><img src="https://github.com/synthetos/run/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--or--later-7db0f5?style=flat-square&amp;labelColor=17242e" alt="License: AGPL-3.0-or-later"></a>
</p>

**Run brings board setup, G-code preview, and machine control into one browser workspace.**
Built by Synthetos for its CNC controllers, it connects over Web Serial in desktop
Chrome or Edge. Keep your machine profiles, tooling, and projects alongside the
job you are preparing to run.

## The workspace

| Prepare your machine | Prepare your job | Stay with the cut |
| :--- | :--- | :--- |
| Inspect the board and its terminals. Configure motors, axes, inputs, spindle, and coolant. Review firmware and manage settings backups. | Open G-code, inspect the toolpath, place the job on the stock, and review the checks before running. Organize files, tools, materials, and fixtures. | Follow position and job progress. Use the terminal, jog controls, and pause/stop controls as permitted by the machine's state and firmware. |

<details>
<summary><strong>Take a look inside — the Board workspace</strong></summary>

<br>
<img src="docs/design/screenshots/board-config/built/approved-overview-dark.png" alt="Run's dark-theme Board workspace: an interactive TinyG board drawing beside firmware, units, and controller information." width="1280">

*Captured with a simulated TinyG controller. Available controls depend on the connected board and firmware.*

</details>

### Open the workspace

Visit **[run.synthetos.com](https://run.synthetos.com)** in desktop Chrome or Edge.
Connecting a controller requires a Synthetos account with connection permission,
a browser serial-port grant, and supported hardware and firmware. Run checks the
controller's capabilities before offering machine actions; connecting does not
make every controller writable.

Projects and library records can sync to your account. See the
[library and file sync guide](docs/ops/library-sync.md) for storage behavior.
For local hardware testing, use the [bench guide](docs/bench/README.md).

> [!WARNING]
> **This software is not an emergency stop.** Your machine must have a hardwired,
> latching E-stop that removes motor and spindle power in hardware. Read the
> [safety contract](SAFETY.md) before connecting a machine.

## Built around the machine

- **One writer to the controller.** `MachineSession` owns the port. UI actions
  pass through typed intents and safety checks.
- **Checks before motion.** G-code sanitizing, capability checks, preflight,
  flow control, and fault handling live in dedicated packages.
- **A separate cloud boundary.** Account and storage code stay outside the
  machine safety path; the server holds no machine-control logic.
- **Verification in the build.** Dependency rules, bundle scans, simulated
  controllers, browser tests, and reproducible builds are part of the workflow.

The [safety documentation](docs/safety/README.md) explains the constraints and
review requirements. The [CI guide](docs/ops/ci.md) covers checks, build
attestation, and deployment.

## Developing Run

Use **Node.js 22.18+** and **pnpm via Corepack**. The exact pnpm version is pinned
in [`package.json`](package.json).

```sh
git clone https://github.com/synthetos/run.git
cd run
corepack enable
pnpm install --frozen-lockfile --ignore-scripts
pnpm --filter @synthetos/web dev
```

The Vite server is for UI development. For controller access and the appropriate
security headers, follow the [localhost bench setup](docs/bench/README.md).

| Task | Command |
| :--- | :--- |
| Type-check the workspace | `pnpm typecheck` |
| Check lint, dependencies, licenses, and CI policy | `pnpm gates` |
| Run package tests | `pnpm test` |
| Build the web app | `pnpm build` |
| Run the combined local checks | `pnpm check` |
| Exercise simulated serial in the browser | `pnpm e2e:fake-serial` |
| Verify the assembled artifact in the browser | `pnpm e2e:artifact` |

Keep modules small and focused: read the [modularity limits](docs/testing/modularity.md)
before changing source. Changes to safety paths require the checklist in the
[PR template](.github/pull_request_template.md) and a
[recorded independent review](docs/safety/reviews/README.md).
Report vulnerabilities through the [security policy](SECURITY.md).

<details>
<summary><strong>Repository map</strong></summary>

| Location | Responsibility |
| :--- | :--- |
| [`apps/web`](apps/web) | Preact workspace and Vite build |
| [`apps/cli`](apps/cli) | Local bench tooling |
| [`packages/machine`](packages/machine) | Session, transport, streaming, and watchdogs |
| [`packages/protocol`](packages/protocol) · [`schema`](packages/schema) | Controller dialects, capabilities, settings, and board definitions |
| [`packages/safety`](packages/safety) | Sanitizing, preflight, allowed actions, and fault policy |
| [`packages/gcode`](packages/gcode) · [`gcode-view`](packages/gcode-view) | Parsing, analysis, and toolpath rendering |
| [`packages/flasher`](packages/flasher) · [`wiring`](packages/wiring) | Firmware updates and board/wiring tools |
| [`packages/library`](packages/library) · [`advisor`](packages/advisor) | Machining records and feeds-and-speeds calculations |
| [`packages/contracts`](packages/contracts) · [`provenance`](packages/provenance) | API schemas and authorship/trust decisions |
| [`workers`](workers) | Web delivery, account data, and backups |
| [`packages/testkit`](packages/testkit) · [`test-fixtures`](test-fixtures) | Simulators, fault models, and captured controller output |
| [`tools/gates`](tools/gates) · [`tools/e2e`](tools/e2e) | Repository checks and browser verification |
| [`firmware`](firmware) · [`vendor`](vendor) | Simulator images, fixtures, and pinned firmware data |

Test-kit code is development-only and must never enter a production bundle.
Package boundaries are enforced by [dependency rules](.dependency-cruiser.cjs)
and [lint rules](eslint.config.js).

</details>

## Go deeper

| Working on… | Start here |
| :--- | :--- |
| Controller behavior and safety | [Safety contract](SAFETY.md) · [Sanitizer notes](docs/safety/sanitiser.md) |
| Hardware testing | [Bench guide](docs/bench/GUIDE.md) · [Port selection](docs/safety/PORT_SELECTION.md) |
| Browser tests | [Fake serial](docs/testing/fake-serial.md) |
| Firmware | [Sources and verification](docs/ops/firmware-sources.md) |
| Hosting and deployment | [CI](docs/ops/ci.md) · [Worker](docs/ops/worker.md) · [Go-live](docs/ops/go-live-staging.md) |
| Design and UI | [Design tokens](docs/design/tokens.md) · [Job workflow](docs/design/JOB_WORKFLOW.md) |

---

Run is **[AGPL-3.0-or-later](LICENSE)**. See [NOTICE](NOTICE) and
[third-party notices](THIRD_PARTY_NOTICES.md) for attribution. Controller firmware
lives in its own repositories under its own license.
