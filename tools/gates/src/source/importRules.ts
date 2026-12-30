/** The line dependency-cruiser prints, alone on its line, when nothing was found. */
const CLEAN = /^\W*no dependency violations found \(\d+ modules, \d+ dependencies cruised\)\s*$/m;

/** Both signs are needed: the exit status wraps at 256 (imports-cli.ts), and a crash can print anything. */
export function importRulesPass(status: number | null, report: string): boolean {
  return status === 0 && CLEAN.test(report);
}
