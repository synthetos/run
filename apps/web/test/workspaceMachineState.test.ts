import { expect, it, vi } from 'vitest';
import { MachineStrip } from '../src/workspace/MachineStrip.ts';
import { screenLock } from '../src/machine-worker/wakeLock.ts';
import { uiLevel } from '../src/workspace/jobWorkflow.ts';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { ProbeZ } from '../src/workspace/probe/ProbeZ.ts';
import { reportsNotes, reportsNotice } from '../src/workspace/reportsNotice.ts';
import { STOP_JOB_HOLD_OUTPUTS, STOP_JOB_PHASE1, STOP_JOB_PHASE2 } from '../src/workspace/stopJobText.ts';
import { probeSnap } from './probeFixture.ts';
import { snap, view } from './runMotionHarness.ts';
import { byAttr, one, root, text } from './tree.ts';

it('keeps Lift Z blocked with the motion refusal after a successful touch', () => {
  const model = createWorkspaceModel();
  const probeZ = probeSnap({ step: 'result', plateOut: true,
    outcome: { kind: 'contactZeroSet', zeroZ: 12.683, travelMm: 6.3, stopMm: 0.017 } });
  model.live.value = view(snap({ probeZ }), false);
  const lift = one(root(ProbeZ({ model })), byAttr('data-action', 'probe-lift'));
  expect(lift.props['disabled']).toBe(true);
  expect(lift.props['title']).toBe('Motion control is not enabled in this build. Positions and settings are read only.');
  expect(lift.props['onClick']).toBeUndefined();
});

it.each([
  [{}, STOP_JOB_PHASE1],
  [{ holdOutputs: false }, STOP_JOB_PHASE1],
  [{ holdOutputs: true }, STOP_JOB_HOLD_OUTPUTS],
  [{ motion: true, holdOutputs: true }, STOP_JOB_PHASE2],
] as const)('explains Stop job for %j and shows the feed unit beside its value', (flags, title) => {
  const onStopJob = vi.fn();
  const strip = root(MachineStrip({
    ...flags, previousSession: false, onStopJob, stop: { available: true, prominent: true, band: null, outcome: null },
    status: { connected: true, title: 'Moving', name: 'Mill', tone: 'run', pill: null, text: null, spindleOn: true,
      readouts: [{ label: 'Feed', value: '800', unit: 'mm/min', title: 'Feed' }] },
  }));
  const stop = one(strip, byAttr('data-action', 'stop-job'));
  expect(stop.props['title']).toBe(title);
  (stop.props['onClick'] as () => void)();
  expect(onStopJob).toHaveBeenCalledOnce();
  const feed = one(strip, byAttr('data-readout', 'Feed'));
  expect(text(feed)).toBe('800 mm/min');
  expect(text(one(feed, el => el.tag === 'small'))).toBe(' mm/min');
});

it('ignores stale report notices and notes after disconnect', () => {
  const reports = { phase: 'done', heartbeatMs: null, changes: [{ setting: 'sr' }], detail: 'incomplete' };
  const disconnected = view(snap({ base: 'NOT_CONNECTED', reports }));
  expect(reportsNotice(disconnected)).toBeNull();
  expect(reportsNotes(disconnected)).toEqual([]);
});

it('reports missing heartbeat only after configuration finishes in both presentations', () => {
  const reports = { phase: 'configuring', changes: [], heartbeatMs: null, detail: null };
  const configuring = view(snap({ reports }));
  expect(reportsNotice(configuring)).toBeNull();
  expect(reportsNotes(configuring)).toEqual([]);
  const finished = view(snap({ reports: { ...reports, phase: 'done', detail: 'incomplete' } }));
  const notice = root(reportsNotice(finished));
  expect(text(one(notice, byAttr('data-reports', 'detail')))).toBe('Status reports: incomplete.');
  expect(text(one(notice, byAttr('data-reports', 'no-heartbeat')))).toContain('no heartbeat');
  expect(reportsNotes(finished).map(note => note.id)).toEqual(['reports-detail', 'reports-heartbeat']);
});

it.each([
  ['simple', 'ON', true], ['simple', 'OFF', false], ['advanced', 'ON', false], ['advanced', 'OFF', false],
] as const)('%s shows "Wake lock: %s" unless it is ON in Simple, where its line stays but is not shown', (level, lock, quiet) => {
  const before = uiLevel.value.peek();
  uiLevel.value.value = level;
  screenLock.status.value = lock;
  try {
    const strip = root(MachineStrip({
      previousSession: false, stop: { available: true, prominent: true, band: null, outcome: null },
      status: { connected: true, title: 'Machine idle', name: 'Mill', tone: 'live', pill: null, text: null, spindleOn: false, readouts: [] },
    }));
    const wake = one(strip, byAttr('data-strip', 'wake'));
    expect(text(wake)).toBe(`Wake lock: ${lock}`);
    expect(wake.props['data-quiet'] !== undefined).toBe(quiet);
    expect(wake.props['aria-hidden'] === 'true').toBe(quiet);
  } finally {
    screenLock.status.value = null;
    uiLevel.value.value = before;
  }
});
