/** Run's button for a move past travel (walk of 2026-12-31: "Home Z" right after homing, where only zero could help). */
import { expect, it } from 'vitest';
import { readyModel, type ReadyInput } from '../src/workspace/run/readyModel.ts';
import { travelHelp } from '../src/workspace/run/travelHelp.ts';

const READY: ReadyInput = {
  connected: true, jobsOn: true, block: null, wait: null, fileName: 'part.nc',
  check: { state: 'done', lines: 10, toolChanges: 0, seconds: 60 },
  zero: { state: 'match', comparable: true }, homed: true, homedBy: 'homing', canHome: true,
  travel: { kind: 'fits' }, modes: null, feeds: 'Feeds: within range', spindle: null,
};
const PAST = { kind: 'past', axis: 'Z', line: 7, reach: 65, limit: 60, unit: 'mm', more: 0, text: 'line 7: Z would reach machine 65 mm' } as const;

it('offers Home, or else Zero, or nothing', () => {
  const actions = (help: ReturnType<typeof travelHelp>) => readyModel({ ...READY, travel: { ...PAST, ...help } }).items.find(i => i.id === 'travel')?.actions;
  expect(actions({ homeable: true, toZero: false })).toEqual([{ id: 'home', label: 'Home Z' }]);
  expect(actions({ homeable: false, toZero: true })).toEqual([{ id: 'place', label: 'Go to Zero' }]);
  expect(actions({ homeable: false, toZero: false })).toEqual([]);
});

it('homing helps only on an axis with a switch that is not homed yet', () => {
  type Machine = Parameters<typeof travelHelp>[1];
  const hv = { configured: ['x', 'z'], read: true } as Machine['hv'];
  const at = (homedAxes: string[], home = 1) => ({ overlays: [], live: { home }, notices: { homedAxes } }) as unknown as Machine['s'];
  const help = (axis: string, s = at([]), canHome = true) => travelHelp(axis, { hv, canHome, s });
  expect(help('Z')).toEqual({ homeable: true, toZero: false });
  expect(help('Z', at(['z']))).toEqual({ homeable: false, toZero: true });
  expect(help('Z', at(['z'], 0))).toEqual({ homeable: true, toZero: false });
  // No switch on Y: only the zero can move the job. A has no place on the Zero step.
  expect(help('Y')).toEqual({ homeable: false, toZero: true });
  expect(help('A')).toEqual({ homeable: false, toZero: false });
  // Homing would help, but not at this moment: no button, as before.
  expect(help('Z', at([]), false)).toEqual({ homeable: false, toZero: false });
});
