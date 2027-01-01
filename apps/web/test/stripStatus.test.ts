import { w12 } from '@synthetos/safety';
import { expect, it } from 'vitest';
import { boardLabel, stripStatus } from '../src/workspace/status.ts';
import { snap, view } from './runMotionHarness.ts';
import { eventNotice } from '../src/report/notice.ts';

it('preserves the queued-motion warning after the board reports idle', () => {
  const connected = snap({ base: 'CONNECTED_UNKNOWN', overlays: ['ORPHANED_MOTION'],
    live: { ...snap().live, qr: 12, lastRxAt: 10 } });
  const idle = { ...connected, live: { ...connected.live, qr: 32, vel: 0, hold: 0, lastRxAt: 20 } };
  for (const s of [connected, idle]) {
    expect(stripStatus(view(s), null).title).toBe("Moves this page didn't send");
    expect(eventNotice(s)?.title).toBe('Motion this page did not send.');
  }
});

it('keeps the interlock without attributing motion to a silent port', () => {
  const s = snap({ base: 'IDENTIFYING', overlays: ['ORPHANED_MOTION'], live: { pos: {}, mpo: {} }, probe: { silentTimeout: true, answered: 0, of: 10, banner: 'none', restarts: 0 } });
  const message = 'The board did not answer the identification questions.';
  expect(stripStatus(view(s), null)).toMatchObject({ title: message, tone: 'alarm' });
  expect(eventNotice(s)?.title).toBe(message);
  expect(eventNotice(s)?.event.message).toBe(message);
  expect(eventNotice({ ...s, live: { ...s.live, lastRxAt: 10, machineClass: 'held' } })?.title).toBe('Motion this page did not send.');
});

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

it.each([{ overlays: [] }, { overlays: ['STALE'] }, { overlays: ['ORPHANED_MOTION'] }, { overlays: ['UNKNOWN'] }])('a stop whose M5 or M9 failed says so while it still stops, with $overlays', ({ overlays }) => {
  const text = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";
  const s = snap({ base: 'STOPPING_JOB', overlays, notices: { motion: { kind: 'failed', text, at: 1 } },
    motion: { op: 'stop', phase: 'finish', hold: false, held: false, stopping: true, outputsUnconfirmed: true } });
  expect(stripStatus(view(s), null)).toMatchObject({ title: 'Stopping', tone: 'warn', text });
  expect(stripStatus(view({ ...s, overlays: ['FAULT'] }), null).title).toBe('Fault');
});

it('keeps reported direction ahead of the direction bit and a held machine ahead of unknown state', () => {
  const live = { ...snap().live, machineClass: 'held', spc: 2, spd: 0, sps: 7500 };
  const values = { spe: { status: 0, value: 1 }, spc: { status: 0, value: 1 } };
  const s = stripStatus(view(snap({ live, values, overlays: ['UNKNOWN', 'READ_ONLY'] })), null);
  expect(s).toMatchObject({ title: 'Paused · spindle still on', tone: 'hold', spindleOn: true });
  expect(s.readouts[1]?.value).toBe('On · CCW · 7 500 rpm commanded');
});

it.each([1, 0])('names the cut-off job, and the spindle only while the board reports it on (spe %i, bench 201, P1-1)', spe => {
  const s = snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], notices: { previousLiveSession: true }, live: { ...snap().live, spe, interruptedJob: true } });
  expect(stripStatus(view(s), null).text).toBe('Position not verified: the last job was cut off.' + (spe ? ' The spindle is on.' : ''));
});

it.each([
  { board: 'done', machineClass: 'end', overlays: ['UNKNOWN'], title: 'Connected · state unknown', text: 'Position not verified: the last job was cut off. The spindle is on.' },
  { board: 'paused', machineClass: 'held', overlays: ['UNKNOWN'], title: 'Paused · spindle still on', text: null },
  { board: 'paused with moves left', machineClass: 'held', overlays: ['ORPHANED_MOTION', 'UNKNOWN'], title: 'Job connection lost', text: 'Use "Stop job" to end them with the spindle off, or reset the controller.' },
  { board: 'offline', machineClass: 'end', overlays: ['LOST', 'UNKNOWN'], title: 'Connection lost', text: 'The machine may still be moving. Use your E-stop if anything is unsafe.' },
] as const)('after a cable pull on this page cut a job off, on a board that is $board', ({ machineClass, overlays, title, text }) => {
  const s = snap({ base: 'CONNECTED_UNKNOWN', overlays, canStopOrphan: true, notices: { previousLiveSession: true },
    live: { ...snap().live, machineClass, spe: 1, interruptedJob: true } });
  const lostJob = { boardId: s.identity!.id!,reported: 24, sent: 32, total: 90 };
  const status = stripStatus({ ...view(s), lostHere: true, lostJob }, null);
  expect(status.title).toBe(title);
  if (text === null) expect(status.text).toBeNull();
  else expect(status.text).toContain(text);
  expect(status.text ?? '').not.toContain('this page lost its connection');
});

it('without a record says only that the spindle is on, at rest and with no job running', () => {
  const live = { ...snap().live, spe: 1 };
  const text = (extra: Record<string, unknown>) => stripStatus(view(snap({ live, ...extra })), null).text;
  expect(text({})).toBe('The spindle is on.');
  expect(text({ live: { ...live, spe: 0 } })).toBeNull();
  expect(text({ job: { phase: 'done' } })).toBe('The spindle is on.');
  for (const phase of ['running', 'toolChange', 'paused']) expect(text({ job: { phase, startedAt: 1, endedAt: null, acked: 0, executing: null, toolChange: null } }), phase).toBeNull();
  expect(text({ live: { ...live, machineClass: 'running' } })).toBeNull();
  // The record could not be written: the question of today, and the board's own report.
  expect(text({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], notices: { previousLiveSession: true } }))
    .toBe('Position not verified: the last session ended while connected. The spindle is on.');
  expect(text({ overlays: ['LOST'] })).not.toContain('spindle is on');
});

it('uses the board family with or without hardware and firmware numbers', () => {
  const classification = { dialectId: 'g2core' };
  expect(boardLabel(view(snap({ classification })))).toBe('g2core v8 · firmware 450.01 · SIM-EN-0001');
  expect(boardLabel(view(snap({ identity: null, classification })))).toBe('g2core');
  expect(boardLabel(view(snap({ identity: { id: 'Mill' }, classification: null })))).toBe('TinyG · Mill');
  // The Firmware step names the version in its own line, so its board line leaves it out.
  expect(boardLabel(view(snap({ classification })), false)).toBe('g2core v8 · SIM-EN-0001');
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

it('a boot banner proves neither identification nor motion', () => {
  const s = snap({ base: 'IDENTIFYING', overlays: ['ORPHANED_MOTION'], live: { pos: {}, mpo: {}, lastRxAt: 100 },
    probe: { silentTimeout: true, answered: 0, of: 12, banner: 'bare-sr', restarts: 1 } });
  expect(stripStatus(view(s), null).title).toBe('The board did not answer the identification questions.');
  expect(eventNotice(s)?.title).toBe('The board did not answer the identification questions.');
});

it('a possible spliced command retains the stop warning even without a moving report', () => {
  const s = snap({ base: 'IDENTIFYING', overlays: ['ORPHANED_MOTION'], live: { pos: {}, mpo: {}, lastRxAt: 10 },
    probe: { answered: 0, of: 12, banner: 'none', restarts: 0 } });
  expect(stripStatus(view(s), null).title).toBe("Moves this page didn't send");
  expect(eventNotice(s)?.title).toBe('Motion this page did not send.');
});

it('shows the probe descent and recovery while the alarm is active, without attributing later alarms to the probe', () => {
  const s = snap({ base: 'ALARM', live: { ...snap().live, machineClass: 'alarm' } });
  const notices = { ...s.notices, probeNoContact: 3 };
  expect(eventNotice({ ...s, notices })).toMatchObject({
    kind: 'alarm', detail: expect.stringMatching(/Z went down 3 mm and the board reported no contact.*Clear the alarm, then raise Z/),
  });
  expect(eventNotice(s)?.detail).toBe('Machine state: alarm.');
  expect(eventNotice({ ...s, notices, live: { ...s.live, machineClass: 'shutdown' } })?.detail).toBe('Machine state: shutdown.');
});

it('gives a way to reach the bootloader for the old syntax reply without claiming motion', () => {
  const s = snap({ base: 'IDENTIFYING', overlays: ['ORPHANED_MOTION'], live: { pos: {}, mpo: {} },
    probe: { legacySyntax: true, answered: 0, of: 10, banner: 'none', restarts: 0 } });
  const strip = stripStatus(view(s), null);
  expect(strip.tone).toBe('alarm');
  expect(strip.text).toContain('use your E-stop');
  expect(strip.text).toContain('immediately choose the port');
  if (!strip.text) throw new Error('Missing 380.08 recovery advice');
  expect(strip.text).not.toContain('Use Stop job');
  expect(strip.text.split('Note your settings first. Updating resets them to defaults.')).toHaveLength(2);
  expect(strip.text.indexOf('Note your settings')).toBeLessThan(strip.text.indexOf('Press Reset'));
  expect(eventNotice(s)?.detail).toBe(strip.text);
  expect(eventNotice({ ...s, probe: { ...s.probe!, motionReported: true } })?.title).toBe('Motion this page did not send.');
});

it('offers Stop for classified queued moves only with full motion control and keeps the E-stop line', () => {
  const orphan = snap({ base: 'CONNECTED_UNKNOWN', overlays: ['ORPHANED_MOTION'] });
  const text = stripStatus(view({ ...orphan, canStopOrphan: true }), null).text;
  expect(text).toContain('Use "Stop job" to end them with the spindle off, or reset the controller.');
  expect(text).toContain('use your E-stop');
  expect(text).not.toContain('reset or power-cycle');
  for (const v of [view(orphan, false), view({ ...orphan, classification: null }),
    view(snap({ ...orphan, overlays: ['ORPHANED_MOTION', 'READ_ONLY'] })),
    view(snap({ ...orphan, classification: { ...orphan.classification, mode: 'readOnly' } }))]) {
    expect(stripStatus(v, null).text).toContain('Reset or power-cycle');
  }
});

it('keeps W3 on the lost strip and W12 in the fault notice', () => {
  const s = snap({ overlays: ['LOST', 'FAULT'], fault: {cause:'stopNotConfirmed',kind:'integrity',detail:w12(),at:1} });
  expect(eventNotice(s)?.detail).toBe(w12());
  expect(stripStatus(view(s), null)).toMatchObject({title:'Connection lost',text:'The machine may still be moving. Use your E-stop if anything is unsafe.'});
});
