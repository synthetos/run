import { expect, it } from 'vitest';
import { profileSemanticIssues } from '../src/profile/semantics.ts';
import { readProfileValue } from '../src/index.ts';
import { MACHINE_ID, v1File, v2Router } from './fixtures/profiles.ts';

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

it('reports the first motor owner and every later conflict before homing and spindle errors', () => {
  const p = v2Router();
  const axis = { measuredTravelMm: null, homeEnd: 'none', drive: { kind: 'unknown' } } as const;
  const issues = profileSemanticIssues({
    ...p,
    machine: {
      ...p.machine,
      axes: {
        x: { ...axis, motors: [4, 5] },
        y: { ...axis, motors: [5], drive: { kind: 'belt', pitchMm: 2, starts: 1 } },
        z: { ...axis, motors: [5] },
      },
      homingOrder: ['a', 'x'],
      spindle: { ...p.machine.spindle, drive: 'none' },
      hostLossPolicy: 'hold-and-spindle-pause',
    },
    settings: { ...p.settings, schemaKey: 'other@0' },
  });
  expect(issues.map(({ path, message }) => [path, message])).toEqual([
    ['/machine/axes/x/motors', 'motor 5 does not exist on a tinyg board'],
    ['/machine/axes/y/motors', 'motor 5 already drives axis x'],
    ['/machine/axes/y/motors', 'motor 5 does not exist on a tinyg board'],
    ['/machine/axes/y/drive/starts', 'a belt drive has no starts'],
    ['/machine/axes/y/drive', 'a belt drive needs teeth'],
    ['/machine/axes/z/motors', 'motor 5 already drives axis x'],
    ['/machine/axes/z/motors', 'motor 5 does not exist on a tinyg board'],
    ['/machine/homingOrder/0', 'axis a is not defined'],
    ['/machine/homingOrder/1', 'axis x has no home switch end'],
    ['/machine/spindle', 'spindle kind "none" and drive "none" go together'],
    ['/machine/hostLossPolicy', 'TinyG supports only the "drain" host-loss policy'],
    ['/settings/schemaKey', 'the settings draft was made for other@0, not for tinyg-en'],
  ]);
});
