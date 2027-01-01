/** The programmed feed per sent line (JobAnalysis.lineFeeds), which Play preview times the moves by. */
import { describe, expect, it } from 'vitest';
import { TINYG_440, TINYG_EN } from '@synthetos/protocol';
import { analyse, MOTION, start } from './helpers.ts';

describe('lineFeeds', () => {
  it('is the feed in force for each line, in mm/min, NaN before any F', () => {
    const { analysis } = analyse(['G21 G90', 'G0 X1', 'G1 X2 F600', 'G1 X3', 'G1 X4 F1200', 'M30'].join('\n'), TINYG_EN);
    expect(Array.from(analysis.lineFeeds).slice(0, 5)).toEqual([Number.NaN, Number.NaN, 600, 600, 1200]);
  });
  it('converts inches to mm', () => {
    const { analysis } = analyse(['G20 G90', 'G1 X0.1 F10', 'M30'].join('\n'), TINYG_EN);
    expect(analysis.lineFeeds[1]).toBeCloseTo(254, 3);
  });
});

describe.each([TINYG_EN, TINYG_440])('$id feed before a unit change', (dialect) => {
  it('times an inch plunge at the incoming millimetre feed, like the safety check', () => {
    const { analysis, sanitized } = analyse('G20 G1 Z-0.04 F12', dialect, { interpret: { timing: MOTION } });
    expect(sanitized.report.blocked).toBe(false);
    expect(sanitized.report.longestMoveSeconds).toBeCloseTo(5.08);
    expect(analysis.lineFeeds[0]).toBe(12);
    expect(analysis.stats.estimatedSeconds).toBeCloseTo(5.08);
  });

  it('keeps the incoming inch feed through the next metric move until another F', () => {
    const { analysis } = analyse('G21 G1 X1 F10\nG1 X2\nG1 X3 F60', dialect, {
      start: { ...start(), units: 'G20' }, interpret: { timing: MOTION },
    });
    expect(Array.from(analysis.lineFeeds).slice(0, 3)).toEqual([254, 254, 60]);
    expect(analysis.stats.estimatedSeconds).toBeCloseTo(120 / 254 + 1);
  });
});
