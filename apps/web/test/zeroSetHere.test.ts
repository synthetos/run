/** A work zero set in Run on this connection, and nothing since that moves the machine's frame (first walk 2). */
import { expect, it } from 'vitest';
import { zeroSetHere } from '../src/workspace/boardZeroCheck.ts';
import { snap } from './jobFixtures.ts';

const point = { x: 3, y: 4, z: 5 };
const withChange = (change: Record<string, unknown>) => snap({ notices: { adviseEstop: false, change } });

it('is true while the last change of this connection is a Zero read back from the board', () => {
  expect(zeroSetHere(withChange({ kind: 'done', at: 1, text: 'Work zero set.', workZero: point }))).toBe(true);
});

it('is false before the read-back, after a refusal, after a homing or a set position, and with no board', () => {
  expect(zeroSetHere(withChange({ kind: 'pending', at: 1, text: '' }))).toBe(false);
  expect(zeroSetHere(withChange({ kind: 'refused', at: 1, text: 'No.' }))).toBe(false);
  // A homing cycle or a set position moves the machine's frame, so the zero set before it is not where it was put.
  expect(zeroSetHere(withChange({ kind: 'done', at: 2, text: 'Homed Z.' }))).toBe(false);
  expect(zeroSetHere(snap())).toBe(false);
  expect(zeroSetHere(null)).toBe(false);
});
