/**
 * Playwright against `wrangler dev` (ROADMAP P0-04, P0-06).
 *
 * - `pnpm e2e` (source mode): wrangler dev bundles workers/run/src and serves
 *   the freshly built apps/web/dist.
 * - `pnpm e2e:artifact` and the CI `e2e` job (artifact mode, RUN_E2E_SITE and
 *   RUN_E2E_WORKER set): wrangler dev serves the attested artifact, the
 *   Worker modules with --no-bundle and the site tree as built, through the
 *   same wrangler.jsonc as the deploy jobs. See src/served.ts.
 *
 * Both serve through the same asset layer (and the same `_headers` file) as
 * production. Every test runs under the origin guard (specs/fixtures.ts).
 * RUN_E2E_REPORT=<file> adds a JSON report (the canary reads it).
 * The fake-serial test build has its own suite and configuration
 * (playwright.fake-serial.config.ts); this one refuses to run against it.
 */
import { suiteConfig } from './src/suite.ts';

// Parallel worktrees need separate servers; never reuse another checkout's artifact.
const port = Number(process.env['RUN_E2E_PORT'] ?? 8790);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('RUN_E2E_PORT must be an integer between 1024 and 65535');
export default suiteConfig({ name: 'main', port, testMatch: '**/*.e2e.ts', modes: ['source', 'artifact'] });
