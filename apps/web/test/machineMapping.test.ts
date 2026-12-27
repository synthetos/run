import { expect, it } from 'vitest';
import type { MachineProfile } from '../src/workspace/library.ts';
import { mappingRows, rowDiff } from '../src/workspace/views/MachinesView.tsx';

const profile: MachineProfile = {
  id: 'mill', name: 'Test mill', templateId: 'custom', drive: 'any', travel: { x: 100, y: 80, z: 40 },
  spindle: '', createdAt: '', axes: { x: { microsteps: 16 } },
};

it('keeps travel and steps derived and combines profile microsteps with reported motor settings', () => {
  const rows = mappingRows(profile, 'x', { xtn: 20, xtm: -80, '2ma': 0, '2sa': 1.8, '2mi': 8, '2tr': 40 }, 'tinyg-en');
  expect(rows[0]).toMatchObject({ id: 'travel', key: null, profile: 100, board: 100, field: 'travel' });
  expect(rows.find(r => r.id === 'microsteps')).toMatchObject({ key: '2mi', keyText: '2mi', board: 8, profile: 16 });
  expect(rows.find(r => r.id === 'steps')).toMatchObject({ key: null, field: null, derived: true, profile: 80, board: 40 });
});

it('distinguishes assumed motors from an axis with no assigned motor', () => {
  const assumed = mappingRows(profile, 'x', {}, null).find(r => r.id === 'microsteps')!;
  expect(assumed).toMatchObject({ key: '1mi', keyText: '1mi (motor 1 assumed)' });
  expect(rowDiff(assumed)).toBe('unread');
  const absent = mappingRows(profile, 'x', { '1ma': 1 }, 'tinyg-en');
  expect(absent.find(r => r.id === 'microsteps')).toMatchObject({ key: null, keyText: '?mi', board: undefined });
  expect(mappingRows(profile, 'a', {}, null).some(r => r.id === 'travel')).toBe(false);
});

it('compares with absolute and relative tolerances and gives missing profile values precedence', () => {
  const row = mappingRows(profile, 'x', {}, null)[0]!;
  expect(rowDiff({ ...row, profile: undefined })).toBe('unset');
  expect(rowDiff({ ...row, board: 0, profile: 0.000001 })).toBe('same');
  expect(rowDiff({ ...row, board: 10000, profile: 10000.009 })).toBe('same');
  expect(rowDiff({ ...row, board: 10000, profile: 10000.011 })).toBe('differs');
});
