import { expect, it } from 'vitest';
import { readProfileValue } from '../src/index.ts';
import { MACHINE_ID, v1File } from './fixtures/profiles.ts';

const legacy = {
  schemaVersion: 1, id: MACHINE_ID, name: 'Router',
  machine: { type: 'router', spindle: { kind: 'relay' }, axes: {}, hostLossPolicy: 'hold-and-spindle-pause' },
  settings: { schemaKey: 'legacy', draft: { x: 0 } },
};

it.each([
  ['tinyg', 'tinyg-440', true, 'drain'],
  ['g2core', 'g2core-edge', true, 'hold-and-spindle-pause'],
  ['tinyg', 'g2core-edge', false, 'drain'],
] as const)('keeps family precedence and notice order for %s with %s', (family, dialectId, bound, policy) => {
  const result = readProfileValue({ ...legacy, boundDevice: { family, id: 'id', fb: 440.21 }, firmware: { dialectId, fb: 440.21 } });
  if (!result.ok) throw Error(result.error.message);
  expect(result.profile.boundDevice !== null).toBe(bound);
  expect(result.profile.machine.hostLossPolicy).toBe(policy);
  expect(result.notes.map(note => note.split(' ').slice(0, 2).join(' '))).toEqual([
    ...bound ? [] : ['The board'], ...policy === 'drain' ? ['The host-loss'] : [], 'Homing order,', 'The settings',
  ]);
  expect(result.profile.settings).toEqual({ draft: { x: 0 }, schemaKey: null, deviceHash: null });
});

it('preserves the complete migration, warnings and dropped fields', () => {
  const result = readProfileValue(v1File());
  expect(result.ok).toBe(true);
  expect(result).toMatchSnapshot();
});

it('refuses the incompatible hold policy after dropping a mismatched g2 binding', () => {
  const result = readProfileValue({ ...legacy, boundDevice: { family: 'g2core', id: 'id', fb: 440.21 },
    firmware: { dialectId: 'tinyg-440', fb: 440.21 } });
  expect(result).toMatchObject({ ok: false, error: { code: 'InvalidProfile', message: 'The version 1 machine profile cannot be migrated.' } });
});

it('defaults a missing v1 host-loss policy to drain even for g2core', () => {
  const result = readProfileValue({
    ...legacy, machine: { type: 'router', spindle: { kind: 'relay' }, axes: {} },
    firmware: { dialectId: 'g2core-edge', fb: 101.06 },
  });
  if (!result.ok) throw Error(result.error.message);
  expect(result.profile.machine.hostLossPolicy).toBe('drain');
  expect(result.notes).toEqual([expect.stringMatching(/^Homing order,/), expect.stringMatching(/^The settings/)]);
});
