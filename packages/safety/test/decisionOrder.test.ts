import { TINYG_EN } from '@synthetos/protocol';
import { expect, it } from 'vitest';
import { allowed, type Intent, type Release } from '../src/index.ts';
import { blocks, run } from './sanitizeHelpers.ts';

const open: Release = { name: 'test', motion: true, write: true, port: true, settings: true, reports: true, jobs: true, flash: true };
const idle = { base: 'IDLE_HOMED', overlays: [], classified: true, enqCapable: true } as const;

it('reports the base-state refusal before a simultaneous fault overlay', () => {
  expect(allowed({ ...idle, base: 'HOMING', overlays: ['FAULT'] }, 'startJob', open)).toMatchObject({
    allowed: false, reason: 'A job starts only while the machine is idle, with nothing in the way.',
  });
});

it('rejects the realtime byte before the non-ASCII byte on a mixed line', () => {
  expect(blocks(run('G1 X1 é!', TINYG_EN))).toEqual(['realtime-character']);
});

it.each([['flash', 'flash'], ['startJob', 'jobs'], ['settingsWrite', 'settings'], ['configureReports', 'reports']] as const)(
  '%s needs a literal true release flag', (intent, flag) => {
    expect(allowed(idle, intent, open).allowed).toBe(true);
    for (const value of ['yes', 1, 'y']) {
      expect(allowed(idle, intent, { ...open, [flag]: value })).toMatchObject({ allowed: false, reason: 'Not available in this release.' });
    }
  },
);

it.each(['toString', '__proto__', 'constructor', 'hasOwnProperty', 'valueOf'])('throws for out-of-union prototype name %s', name => {
  expect(() => allowed(idle, name as Intent, open)).toThrow(TypeError);
});
