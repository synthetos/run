/**
 * Import rules: the first step of `pnpm deps`. Runs dependency-cruiser with the
 * repository config and turns its answer into a plain exit status.
 *
 *   node tools/gates/src/source/imports-cli.ts
 *
 * dependency-cruiser exits with its error count, and the system keeps only the
 * low eight bits: 256 or 512 errors arrive as 0. So 0 alone is not a pass; the
 * report must also say that nothing was found. Exit status: 0 clean, 1 not.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { importRulesPass } from './importRules.ts';

const root = process.cwd();
const tool = join(root, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs');
// Colour codes would sit inside the line importRulesPass reads.
const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' };
delete env['FORCE_COLOR'];
const run = spawnSync(process.execPath, [tool, 'packages', 'apps', 'workers', 'tools', '--config', '.dependency-cruiser.cjs'], {
  cwd: root,
  env,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
process.stdout.write(run.stdout ?? '');
process.stderr.write(run.stderr ?? '');
if (run.error) process.stderr.write(`import rules: could not run: ${run.error.message}\n`);
process.exitCode = importRulesPass(run.status, run.stdout ?? '') ? 0 : 1;
