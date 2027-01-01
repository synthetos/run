/** The preview draws what the check lets through: full circles written with their end point, and very short arcs. */
import { TINYG_EN } from '@synthetos/protocol';
import { describe, expect, it } from 'vitest';
import { analyse, start, unchecked } from './helpers.ts';
import { interpretJob } from '../src/index.ts';

const AT = 'X100.5 Y50.25';
const TURN = 2 * Math.PI;
const draw = (...lines: readonly string[]) => analyse(`${lines.join('\n')}\n`, TINYG_EN).analysis;
const arcRules = (...lines: readonly string[]) =>
  interpretJob(unchecked(lines, TINYG_EN), TINYG_EN, { start: start() }).findings.filter((f) => f.severity === 'block').map((f) => f.rule);

describe('a full circle with its end point', () => {
  it.each([
    ['both words again', `G0 ${AT}`, `G2 ${AT} I5 F1000`],
    ['one word again', `G0 ${AT}`, 'G3 Y50.25 I5 F1000'],
    ['the centre in G90.1', `G0 ${AT}`, `G90.1 G2 ${AT} I105.5 J50.25 F1000`],
  ])('%s', (_, move, circle) => {
    const a = draw(move, circle);
    expect(a.findings.filter((f) => f.severity === 'block')).toEqual([]);
    expect(a.stats.feedMm).toBeCloseTo(5 * TURN, 6);
  });

  it('a very short arc is drawn short', () => {
    const a = draw('G0 X138.4576 Y21.6715', 'G3 X138.4573 I-0.0003 J-1.5875 F1000');
    expect(a.findings.filter((f) => f.severity === 'block')).toEqual([]);
    expect(a.stats.feedMm).toBeLessThan(0.001);
  });
});

describe('not by the words', () => {
  it.each([
    ['another offset between', [`G0 ${AT}`, 'G92.1', `G2 ${AT} I5 F1000`]],
    ['a move by a distance between', [`G0 ${AT}`, 'G91 G0 X0 Y0', `G90 G2 ${AT} I5 F1000`]],
    ['a move in machine coordinates between', [`G0 ${AT}`, `G53 G0 ${AT}`, `G2 ${AT} I5 F1000`]],
    ['turns as well', [`G0 ${AT}`, `G2 ${AT} I5 P0 F1000`]],
    ['the first move', [`G2 X0.00001 Y0 I5 F1000`]],
    ['the other unit', ['G20 G0 X3.957 Y1.978', 'G21 G2 X100.5078 Y50.2412 I5 F1000']],
  ])('%s', (_, lines) => {
    expect(arcRules(...lines)).toEqual(['arc-ambiguous']);
  });

  it('R to the start is no circle', () => {
    expect(arcRules(`G0 ${AT}`, `G2 ${AT} R5 F1000`)).toEqual(['arc-rejected']);
  });
});
