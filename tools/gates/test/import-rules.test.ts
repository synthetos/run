/** The verdict of `pnpm deps`' first step. The real-gate runs are in the acceptance tests. */
import { describe, expect, it } from 'vitest';
import { importRulesPass } from '../src/source/importRules.ts';

const CLEAN = '\n✔ no dependency violations found (2862 modules, 12750 dependencies cruised)\n\n';
const found = (count: number) =>
  `\n  error layer-schema: packages/schema/src/index.ts → packages/machine/src/index.ts\n\nx ${count} dependency violations (${count} errors, 0 warnings). 2862 modules, 12752 dependencies cruised.\n`;

describe('import rules verdict', () => {
  it('passes a clean report with status 0', () => {
    expect(importRulesPass(0, CLEAN)).toBe(true);
  });

  it.each([256, 512, 1024])('fails %i errors, whose exit status wraps to 0', (count) => {
    expect(importRulesPass(count % 256, found(count))).toBe(false);
  });

  it('fails on any other status, a signal, and an empty or partial report', () => {
    expect(importRulesPass(1, CLEAN)).toBe(false);
    expect(importRulesPass(null, CLEAN)).toBe(false);
    expect(importRulesPass(0, '')).toBe(false);
    expect(importRulesPass(0, '✔ no dependency violations found')).toBe(false);
  });
});
