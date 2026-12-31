import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it, vi } from 'vitest';
import { HomeQuick, HomeSection } from '../src/workspace/homing.ts';
import { createWorkspaceModel, type LiveActions, type LiveView } from '../src/workspace/model.ts';
import { stripStatus } from '../src/workspace/status.ts';
import { snap, view } from './runMotionHarness.ts';

it('keeps quick and per-axis controls disabled before a connection', () => {
  expect(renderToString(h(HomeQuick, { model: null }))).toMatchSnapshot();
  expect(renderToString(h(HomeSection, { model: null }))).toMatchSnapshot();
});

it('shows the configured axes and their actions without sending motion', () => {
  const settings = { xam: 1, xsn: 0, xsx: 1, xsv: 500, xtn: 0, xtm: 100, xlb: 2, yam: 1, ysn: 1, ysx: 0, ysv: 500 };
  const model = createWorkspaceModel();
  const motion = vi.fn();
  model.live.value = { ...view(snap(), true), readout: { dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'x' }, settings } } as LiveView;
  model.actions.value = { ...({} as LiveActions), motion };
  expect(renderToString(h(HomeQuick, { model }))).toMatchSnapshot();
  expect(renderToString(h(HomeSection, { model }))).toMatchSnapshot();
  expect(motion).not.toHaveBeenCalled();
});

it.each([[['x'], true], [[], false]] as const)('Home invites only while an axis is still to home (missing %j)', (missingSwitchAxes, blue) => {
  const model = createWorkspaceModel();
  const settings = { xam: 1, xsn: 0, xsx: 1, xsv: 500, xtn: 0, xtm: 100, xlb: 2 };
  model.live.value = { ...view(snap({ missingSwitchAxes }), true), readout: { dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'x' }, settings } } as LiveView;
  model.actions.value = { ...({} as LiveActions), motion: vi.fn() };
  for (const Home of [HomeQuick, HomeSection]) {
    const button = /<button[^>]*aria-label="Home all[^>]*>/.exec(renderToString(h(Home, { model })))![0];
    expect(button).not.toContain('disabled');
    expect(button.includes('primary')).toBe(blue);
  }
});

it('keeps a failed home visible at the Simple Home control', () => {
  const model = createWorkspaceModel();
  const failure = { kind: 'failed', at: 123, text: 'Homing failed on Z. Check the home switch and its wiring.' };
  model.live.value = view(snap({ notices: { change: failure, motion: failure } }), true);
  expect(renderToString(h(HomeQuick, { model }))).toContain(failure.text);
  const failed = snap({ base: 'CONNECTED_UNKNOWN', live: { ...snap().live, interruptedHome: ['z'], machineClass: 'running' },
    notices: { change: failure, motion: failure }, overlays: ['UNKNOWN'] });
  expect(stripStatus(view(failed), null).title).toBe('Moving');
  const stuck = snap({ ...failed, interruptedRest: false, live: { ...failed.live, stat: 5, vel: 0, hold: 0, qr: 31 } });
  const settings = { xam: 1, xsn: 0, xsx: 1, xsv: 500, yam: 1, ysn: 1, ysx: 0, ysv: 500 };
  model.actions.value = { ...({} as LiveActions), motion: vi.fn() };
  // A missing answer from the session counts as not at rest.
  for (const interruptedRest of [false, undefined]) {
    const s = { ...stuck, interruptedRest } as typeof stuck;
    model.live.value = { ...view(s, true), readout: { dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'x' }, settings } } as LiveView;
    const buttons = renderToString(h(HomeSection, { model })).match(/<button[^>]*data-machine-control="home"[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThanOrEqual(4);
    for (const button of buttons) {
      expect(button).toContain('disabled');
      expect(button).toContain('Reset or power-cycle');
    }
  }
  expect(stripStatus(view(stuck), null).title).toBe('Moving');
  expect(stripStatus(view(stuck), null).text).toContain('Homing failed');
  expect(stripStatus(view(stuck), null).text).toContain('Reset or power-cycle');
  const confirmed = snap({ ...stuck, live: { ...stuck.live, searchStill: { since: 0, confirmed: true } } });
  expect(stripStatus(view(confirmed), null).text).toContain('Reset or power-cycle the controller');
  const moving = snap({ ...stuck, live: { ...stuck.live, vel: 1 } });
  expect(stripStatus(view(moving), null).title).toBe('Moving');
  const resting = snap({ ...failed, live: { ...failed.live, machineClass: 'idle' } });
  expect(stripStatus(view(resting), null).text).toContain(failure.text);
});
