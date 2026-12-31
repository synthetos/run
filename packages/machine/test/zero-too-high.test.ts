/**
 * The travel block that a lower Z work zero cures (walk of 2026-12-31): Zero pressed with the tool still at the top.
 * The model board's Z travel is 0..75 mm. Only the advice depends on this: the job stays blocked either way.
 */
import { describe, expect, it } from 'vitest';
import { prepare } from '../src/session/job/prepare.ts';
import { complete } from '../src/session/steps.ts';
import type { SessionState } from '../src/session/types.ts';
import { jobHarness, load } from './jobHarness.ts';

const SQUARE = ['G21 G90 G17', 'G0 Z5', 'G0 X10 Y10', 'G1 Z-1 F200', 'G1 X40 F900', 'G0 Z5', 'M30'];

/** A board homed by a cycle, the tool at machine `tool`, and G54 Z zero at machine `zero`. */
async function board(lines: readonly string[], zero: number, tool = zero): Promise<SessionState> {
  const h = await jobHarness({ rxm: 1 });
  await load(h, lines.join('\n'));
  const s = h.session.state;
  const entry = (value: unknown) => ({ value, status: 0, at: 1 });
  const group = (key: string, z: number) => entry({ ...(s.values[key]?.value as object), z });
  return {
    ...s, live: { ...s.live, home: 1 },
    values: { ...s.values, hom: entry({ x: 1, y: 1, z: 1, a: 0, b: 0, c: 0 }), g54: group('g54', zero), g55: group('g55', zero), ofs: group('ofs', zero), mpo: group('mpo', tool) },
    notices: { ...s.notices, homedAxes: ['x', 'y', 'z'] },
  } as SessionState;
}

const block = (s: SessionState) => complete(prepare(s)).plan.report.travel?.block;
const replaced = (at: number, line: string) => SQUARE.map((l, i) => (i === at ? line : l));

describe('a travel block that a lower Z zero cures', () => {
  it('is marked, and stays a block with its own text', async () => {
    const s = await board(SQUARE, 74);
    expect(block(s)).toEqual({ kind: 'outside', line: 2, text: 'line 2: Z would reach machine 79 mm, beyond its travel limit of 75 mm', lowerZero: true });
    expect(complete(prepare(s)).plan.report).toMatchObject({ blocked: true, counts: { block: 1 } });
    expect(complete(prepare(await board(SQUARE, 40))).plan.report).toMatchObject({ blocked: false, travel: { block: null } });
  });

  it.each([
    ['X also leaves the travel', replaced(4, 'G1 X400 F900')],
    ['the cut is deeper than the travel allows', replaced(3, 'G1 Z-74 F200')],
    ['the move is in machine coordinates', replaced(1, 'G53 G0 Z79')],
    ['the move is relative', replaced(1, 'G91 G0 Z5')],
    ['the file sets its own offset', ['G92 Z0', ...SQUARE]],
    ['the file takes another work zero', replaced(0, 'G21 G90 G17 G55')],
  ])('is not marked when %s', async (_why, lines) => {
    const found = block(await board(lines, 74));
    expect(found).toBeDefined();
    expect(found).not.toBeNull();
    expect(found?.lowerZero).toBeUndefined();
  });

  it('is marked in a file of many lines too', async () => {
    const many = Array.from({ length: 80 }, (_, i) => `G1 X${10 + (i % 2)} F900`);
    expect(block(await board([...SQUARE.slice(0, 5), ...many, ...SQUARE.slice(5)], 74))?.lowerZero).toBe(true);
  });

  it('is not marked when X is only just past its own limit', async () => {
    const s = await board(SQUARE, 74);
    const x = (s.values['x']?.value as { tm: number }).tm;
    const found = block(await board(replaced(4, `G1 X${x + 1} F900`), 74));
    expect(found?.text).toContain('Z would reach');
    expect(found?.lowerZero).toBeUndefined();
  });

  it('is not marked when a limit was not read, or an axis has no known position', async () => {
    const s = await board(SQUARE, 74);
    const without = (key: string, field: string): SessionState => {
      const { [field]: _gone, ...rest } = s.values[key]!.value as Record<string, unknown>;
      return { ...s, values: { ...s.values, [key]: { ...s.values[key]!, value: rest } } } as SessionState;
    };
    for (const state of [without('x', 'tm'), without('mpo', 'x')]) {
      expect(block(state)?.text).toContain('Z would reach');
      expect(block(state)?.lowerZero).toBeUndefined();
    }
  });

  it('is not marked when the zero is too low, or when the tool itself stands past the limit', async () => {
    const low = await board(SQUARE, 0.5, 20);
    expect(block(low)?.text).toContain('Z would reach machine -0.5 mm');
    expect(block(low)?.lowerZero).toBeUndefined();
    const parked = await board(SQUARE, 40, 78);
    expect(block(parked)).toBeDefined();
    expect(block(parked)?.lowerZero).toBeUndefined();
  });

  it('is not marked when the file is blocked for another reason too', async () => {
    const report = complete(prepare(await board([...SQUARE.slice(0, -1), 'G5 X1', 'M30'], 74))).plan.report;
    expect(report.counts.block).toBeGreaterThan(1);
    expect(report.travel?.block?.lowerZero).toBeUndefined();
  });
});
