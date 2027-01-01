import type { Axis } from '../types.ts';

export function motorKeys(n: number) {
  return { axis: n+'ma', power: n+'pm', travel: n+'tr', angle: n+'sa', micro: n+'mi', direction: n+'po' };
}

export function axis(name: string, value: number, turns = false): Axis {
  const a = name.toLowerCase();
  const keys = { mode: a+'am', from: a+'tn', to: a+'tm', speed: a+'vm' };
  return { name, value, turns, keys: turns ? { ...keys, radius: a+'ra' } : keys };
}

export const spindleKeys = {
  on: 'spep', direction: 'spdp', cwLow: 'p1csl', cwHigh: 'p1csh', ccwLow: 'p1wsl', ccwHigh: 'p1wsh',
};

export const modes = { off: 0, homing: 1, limit: 2, both: 3, probe: 4 };
export const power = { off: 0, inUse: 2 };
export const axisModes = { off: 0, normal: 1, radius: 3 };
