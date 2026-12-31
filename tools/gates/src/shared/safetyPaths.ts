/**
 * Which paths need the SAFETY §8 review (ROADMAP P0-03).
 *
 * SAFETY §8: the checklist is "required on every PR that touches `machine`,
 * `protocol`, `safety`, `flasher`, `schema` (allowlists and schemas),
 * `testkit` device models, jog/control/firmware UI, the run Worker headers,
 * or any code that moves data between `cloud` and the machine path", and a
 * second reviewer signs the "Safety review" approval.
 *
 * A PR touching any of these paths must record an independent review
 * confirming completion of the SAFETY §8 checklist, plus
 * the approvals tools/gates/src/review/reviewPolicy.ts requires (D40: none
 * while there is a single maintainer, two once a second one joins).
 * The list is deliberately broad: a false positive costs a checklist, a
 * false negative skips a safety review. When a later task adds a directory
 * that belongs here (a jog panel, the job loader, the profile-diff module),
 * it adds the path in the same PR.
 *
 * Patterns use CODEOWNERS semantics (shared/glob.ts).
 */
export const SAFETY_REVIEW_PATHS: readonly string[] = [
  // The machine path and its data (SAFETY §8 first paragraph).
  '/packages/machine/',
  '/packages/protocol/',
  '/packages/safety/',
  '/packages/flasher/',
  '/packages/schema/',
  '/packages/testkit/',
  // MACHINING_ASSISTANT §6.4: the override envelope in advisor bounds every
  // live change any engine proposes before it can reach an actuator.
  '/packages/advisor/',
  // Jog, control and firmware UI, and the workers that own the port.
  '/apps/web/src/panels/jog/',
  '/apps/web/src/panels/control/',
  '/apps/web/src/panels/firmware/',
  // No firmware update writes without a complete settings backup of this board (the tab and the open page): the
  // guard, and the updater that calls it on every start.
  '/apps/web/src/firmware/backupGuard.ts',
  '/apps/web/src/firmware/updater.ts',
  // H91: the terminal decides which path a typed line takes to the board.
  '/apps/web/src/terminal/',
  // Which Disconnect counts as unclean (W6), and what the page says a stop did (SAFETY §4.4).
  '/apps/web/src/live/liveActions.ts',
  '/apps/web/src/live/stopControls.ts',
  '/apps/web/src/workers/',
  '/apps/web/src/machine-worker/',
  '/apps/web/src/pendant-worker/',
  '/apps/web/src/cloud/pendantV2/directPage.ts',
  '/apps/web/src/cloud/pendantV2/ice.ts',
  '/apps/web/src/cloud/pendantV2/pairCheck.ts',
  // The build channel (P1-00): the bench seam, where the localhost bench
  // identity of the D1 gate lives (D41, accepted 2026-11-02).
  '/apps/web/src/channel/',
  // Data that moves between the cloud client and the machine path.
  '/apps/web/src/cloud/',
  '/apps/web/src/loaders/',
  // The run Worker headers and everything that carries them (RUN_PLAN §6.4,
  // T-S25, SAFETY H45, D39; ROADMAP P0-04).
  '/workers/run/src/headers.ts',
  // P1-00: the Worker picks the header set per request (serial=(self) on
  // staging only) and serves staging's assets.
  '/workers/run/src/index.ts',
  '/workers/run/src/routes.ts',
  '/workers/run/wrangler.jsonc',
  // The phone pendant relay: it carries frames between the cloud and a PC tab (SAFETY §4.10 rule 1).
  '/workers/run/src/pendant*.ts',
  '/apps/web/public/_headers',
  '/apps/web/src/security/',
  // Safety data and documents (SAFETY §8 CODEOWNERS list, ROADMAP P0-03).
  '/SAFETY.md',
  '/safety-advisory.json',
  '/firmware/',
  '/vendor/tinyg-hil-tables/',
  // The gates that enforce the boundaries above, and the supply chain.
  '/.github/',
  '/.dependency-cruiser.cjs',
  '/eslint.config.js',
  '/tools/gates/',
  '/apps/web/build/',
  '/apps/web/vite.config.ts',
  '/ci/',
  '/pnpm-lock.yaml',
  '/pnpm-workspace.yaml',
  '/.npmrc',
];
