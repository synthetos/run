import { expect, it } from 'vitest';
import { connected } from './motionHarness.ts';
import { invalidatesPosition } from '../src/session/positionValidity.ts';
import type { PendingRead, SessionEffect, SessionState } from '../src/session/types.ts';

const state = connected().state;
const invalid = (patch: Partial<SessionState>, effects: SessionEffect[] = []) =>
  invalidatesPosition(state, { ...state, ...patch }, effects, false);

it.each([
  'G28.2 X0', 'G28.3 Z0', 'G91 G38.2 Z-5 F100', 'G10 L20 P1 Z0', 'G10 L20 P1 Z1.5',
  'G92 X0', 'G92.1', 'G55', 'G53 G0 Z3', 'G21 G91 G1 X1 F50', 'G90 G0 X0', 'G1 X3 F50',
])('retires the old sample at queue and write for %s', line => {
  const intent = line.includes('G38') ? 'probeZ' : 'typedMove';
  const read: PendingRead = { token: 'gc', intent, line, purpose: intent === 'probeZ' ? 'probeZ' : 'motion' };
  expect(invalid({ queue: [read] })).toBe(true);
  expect(invalid({}, [{ kind: 'writeLine', epoch: state.epoch, seq: 1, token: 'gc', motion: { intent }, line }])).toBe(true);
});

it('retires the sample on each job line even if the job is already running', () => {
  for (const line of ['N1 G1 X2', 'N2 X4', 'N3 M30']) {
    expect(invalid({}, [{ kind: 'writeLine', epoch: state.epoch, seq: 1, token: 'job', intent: 'jobLine', line }])).toBe(true);
  }
});

it('retires the sample on alarm, reset, stale, loss and a connection change', () => {
  expect(invalid({ base: 'ALARM' })).toBe(true);
  expect(invalidatesPosition(state, state, [], true)).toBe(true);
  expect(invalid({ overlays: ['STALE'] })).toBe(true);
  expect(invalid({ overlays: ['LOST'] })).toBe(true);
  expect(invalid({ epoch: state.epoch + 1 })).toBe(true);
});

it('retains a sample for reads, outputs and mode-only changes', () => {
  for (const line of ['M5', 'M9', 'G90', 'G21']) {
    expect(invalid({ queue: [{ purpose: 'motion', token: 'gc', line }] })).toBe(false);
  }
  expect(invalid({ queue: [{ purpose: 'request', token: 'mpo' }] })).toBe(false);
});

it.each(['RUNNING', 'HOMING', 'JOGGING'] as const)('retires an intermediate sample at the end of %s (job, home, missed probe)', base => {
  const before = { ...state, base, live: { ...state.live, xyzAt: 100, vel: 10 } };
  const after: SessionState = { ...state, base: 'IDLE_UNHOMED', live: { ...before.live, vel: 0 },
    probeZ: base === 'JOGGING' ? { ...state.probeZ, step: 'result', outcome: { kind: 'noContact', status: 250, travelMm: 5 } } : state.probeZ };
  expect(invalidatesPosition(before, after, [], false)).toBe(true);
});

it('only a terminal report after the last job write survives completion, never a later intermediate XYZ', () => {
  const live = { ...state.live, machineClass: 'end' as const, vel: 0, jobRestAt: 50, xyzAt: 50 };
  const before = { ...state, base: 'RUNNING' as const, live };
  const after = { ...state, base: 'IDLE_UNHOMED' as const, live };
  expect(invalidatesPosition(before, after, [], false)).toBe(false);
  expect(invalidatesPosition(before, { ...after, live: { ...live, xyzAt: 51 } }, [], false)).toBe(true);
});
