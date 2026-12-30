import { readFileSync } from 'node:fs';
import { moduleText } from './exportProfileAxes.ts';
import { it, expect } from 'vitest';
import { profileAxes, axisOptions } from '../src/index.ts';

it('offers only supported reported axes and distinguishes a missing motor from a disabled mode', () => {
  const data = profileAxes('tinyg-en', 450.07)!;
  const settings = { aam: 3, bam: 1, cam: 1, '4ma': 1, '5ma': 3 };
  expect(axisOptions(data, settings)).toEqual([{ name: 'a', mode: 'Radius', motors: [], homing: true, available: false }]);
  expect(axisOptions(data, { ...settings, aam: 0, '4ma': 3 })).toMatchObject([{ mode: 'Off', available: false }]);
  expect(axisOptions(data, { '4ma': 3 })).toEqual([]);
  expect(profileAxes('future')).toBeNull();
});

it('takes the axis map, supported names, homing and all motor numbers from a different dialect', () => {
  const data = { tokens: profileAxes('tinyg-en')!.tokens, names: ['u','v','w','q','r'], required: ['u','v'], controllable: ['u','v','q','r'],
    homing: ['v','r'], motors: ['1','2','3','4','5','6'], movingModes: [1], modes: ['Off','Standard'] };
  expect(axisOptions(data, { wam: 1, qam: 1, ram: 1, '5ma': 4, '6ma': 3 })).toEqual([
    { name: 'q', mode: 'Standard', motors: ['6'], homing: false, available: true },
    { name: 'r', mode: 'Standard', motors: ['5'], homing: true, available: true },
  ]);
});

it('keeps the isolated Library reader in sync with every dialect', () => {
  const file = new URL('../../library/src/profileAxes.ts', import.meta.url);
  expect(readFileSync(file, 'utf8').trim()).toEqual(moduleText());
});
