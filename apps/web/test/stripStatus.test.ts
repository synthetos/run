import { expect, it } from 'vitest';
import { boardLabel, stripStatus } from '../src/workspace/status.ts';
import { snap, view } from './runMotionHarness.ts';

it.each([
  ['READING', ['FAULT', 'ORPHANED_MOTION', 'LOST'], 'Connection lost', 'alarm'],
  ['READING', ['ORPHANED_MOTION', 'FAULT'], 'Fault', 'alarm'],
  ['IDENTIFYING', ['STALE', 'ORPHANED_MOTION'], "Moves this page didn't send", 'alarm'],
  ['IDENTIFYING', ['STALE'], 'Identifying the board', 'live'],
  ['BLOCKED', ['STALE'], 'Not the selected board', 'alarm'],
  ['STOPPING_JOB', ['STALE', 'UNKNOWN'], 'No reports from the board', 'warn'],
  ['STOPPING_JOB', ['UNKNOWN'], 'Stopping', 'run'],
  ['HOMING', ['UNKNOWN'], 'Homing', 'run'],
  ['RUNNING', ['UNKNOWN', 'READ_ONLY'], 'Moving', 'run'],
] as const)('prioritizes %s with %j as %s', (base, overlays, title, tone) => {
  const live = { ...snap().live, machineClass: 'running' };
  expect(stripStatus(view(snap({ base, overlays, live })), null)).toMatchObject({ title, tone });
});

it('keeps reported direction ahead of the direction bit and a held machine ahead of unknown state', () => {
  const live = { ...snap().live, machineClass: 'held', spc: 2, spd: 0, sps: 7500 };
  const values = { spe: { status: 0, value: 1 }, spc: { status: 0, value: 1 } };
  const s = stripStatus(view(snap({ live, values, overlays: ['UNKNOWN', 'READ_ONLY'] })), null);
  expect(s).toMatchObject({ title: 'Paused · spindle still on', tone: 'hold', spindleOn: true });
  expect(s.readouts[1]?.value).toBe('On · CCW · 7 500 rpm commanded');
});

it('uses the board family with or without hardware and firmware numbers', () => {
  const classification = { dialectId: 'g2core' };
  expect(boardLabel(view(snap({ classification })))).toBe('g2core v8 · firmware 450.01 · SIM-EN-0001');
  expect(boardLabel(view(snap({ identity: null, classification })))).toBe('g2core');
  expect(boardLabel(view(snap({ identity: { id: 'Mill' }, classification: null })))).toBe('TinyG · Mill');
});

it('prefers unknown state over pending checks, then current-board checks over old firmware and review', () => {
  const current = view(snap({ overlays: ['NEEDS_REVIEW', 'READ_ONLY'] }));
  const message = { ...current.message!, oldFirmware: { fb: 449.01, minimumFb: 450.02 } };
  const postFlash = { phase: 'switchCheck', boardId: 'SIM-EN-0001', differences: [], inputs: [], switchesChanged: true, baselineKeys: 1 } as const;
  const pending = { ...current, message: { ...message, postFlash } };
  expect(stripStatus(pending, null).title).toBe('Updated · checks pending');
  expect(stripStatus({ ...current, message }, null).title).toBe('Firmware update needed');
  const unknown = snap({ overlays: ['UNKNOWN', 'NEEDS_REVIEW'] });
  expect(stripStatus({ ...current, message: { ...pending.message, snapshot: unknown } }, null).title).toBe('Connected · state unknown');
});
