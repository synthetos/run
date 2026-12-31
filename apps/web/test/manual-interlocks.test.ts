import { uiLevel } from '../src/workspace/jobWorkflow.ts';
import { expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { createWorkspaceModel, type LiveActions } from '../src/workspace/model.ts';
import { homingView, motionUi } from '../src/workspace/motion.ts';
import { PositionPanel, SpindleSection, ZeroSection, JogSection } from '../src/workspace/views/RunView.tsx';
import { snap, view } from './runMotionHarness.ts';
import { probeSnap } from './probeFixture.ts';

function controls(extra: Record<string, unknown>, observer = false) {
  const model = createWorkspaceModel();
  const state = view(snap(extra), !observer);
  model.live.value = observer ? { ...state, message: { ...state.message!, observer, outputStops: true } } : state;
  model.actions.value = { motion: async () => null } as unknown as LiveActions;
  const html = renderToString(h('div', null,
    h(PositionPanel, { model }), h(ZeroSection, { model }), h(SpindleSection, { model }),
    h(JogSection, { model, onGoToZero: () => undefined })));
  const buttons = [...html.matchAll(/<button([^>]*)>([^<]*)/g)];
  function enabled(name: string) {
    const match = buttons.find(([, attrs, label]) => label === name || (name === 'Probe Z' && attrs?.includes('data-action="probe-open"')) || attrs?.includes('aria-label="' + name + '"'));
    expect(match, name).toBeDefined();
    return !match?.[1]?.includes('disabled');
  }
  const coolant = buttons.find(([, attrs]) => attrs?.includes('data-machine-control="coolant"'));
  expect(coolant).toBeDefined();
  return { enabled, coolant: !coolant?.[1]?.includes('disabled'), live: model.live.value };
}

it('probe touch blocks changes, homing and output starts while Off stays reachable', () => {
  const { enabled, coolant, live } = controls({ probeZ: probeSnap({ step: 'touch', plateOut: true }) });
  expect(enabled('Go to X zero')).toBe(false);
  expect(enabled('Set X work zero here')).toBe(false);
  expect(enabled('CW')).toBe(false);
  expect(enabled('Off')).toBe(true);
  expect(coolant).toBe(false);
  expect(homingView(live, {}).enabled).toBe(false);
});

it('the plate-out result preserves Lift and coolant but still blocks spindle start', () => {
  const { enabled, coolant, live } = controls({ probeZ: probeSnap({ step: 'result', plateOut: true }) });
  expect(motionUi(live).enabled).toBe(true);
  expect(enabled('CW')).toBe(false);
  expect(coolant).toBe(true);
});

it('manual tool change permits jog and Z re-zero only, with output stops still available', () => {
  const { enabled, coolant } = controls({ base: 'PROGRAM_PAUSED', probeZ: probeSnap(), job: { phase: 'toolChange' } });
  expect(enabled('CW')).toBe(false);
  expect(enabled('CCW')).toBe(false);
  expect(coolant).toBe(false);
  expect(enabled('Off')).toBe(true);
  expect(enabled('X+')).toBe(true);
  expect(enabled('Go to X0 Y0')).toBe(false);
  expect(enabled('Set Z work zero here')).toBe(true);
  expect(enabled('Set X work zero here')).toBe(false);
  expect(enabled('Probe Z')).toBe(false);
});

it('at a tool change the one Zero left to press is blue, and at rest none is', () => {
  const blue = (extra: Record<string, unknown>) => {
    const model = createWorkspaceModel();
    model.live.value = view(snap(extra));
    model.actions.value = { motion: async () => null } as unknown as LiveActions;
    return [...renderToString(h(PositionPanel, { model })).matchAll(/<button[^>]*class="icon-btn primary"[^>]*aria-label="([^"]+)"/g)].map(m => m[1]);
  };
  expect(blue({ base: 'PROGRAM_PAUSED', job: { phase: 'toolChange' } })).toEqual(['Set Z work zero here']);
  expect(blue({})).toEqual([]);
});

it('an observer with an open motion port can turn the spindle off but cannot start it', () => {
  const { enabled } = controls({}, true);
  expect(enabled('Off')).toBe(true);
  expect(enabled('CW')).toBe(false);
  expect(enabled('CCW')).toBe(false);
});

it('the reported WCS selector follows manual motion gates including tool changes and read-only tabs', () => {
  const saved = uiLevel.value.value;
  uiLevel.value.value = 'advanced';
  try {
    function selector(extra: Record<string, unknown>, control = true, code = 'G55') {
      const model = createWorkspaceModel();
      const live = view(snap(extra), control);
      const m = live.message!;
      model.live.value = { ...live, message: { ...m, dro: { ...m.dro, wcs: { ...m.dro.wcs!, code } } } };
      model.actions.value = { motion: async () => null } as unknown as LiveActions;
      const html = renderToString(h(PositionPanel, { model }));
      const field = html.match(/<button[^>]+aria-label="Work coordinate system"[^>]*>/)?.[0];
      expect(field).toBeDefined();
      expect(html).toContain('>' + code + '</button>');
      const why = motionUi(live).reason;
      if (why) expect(field).toContain(why);
      return field?.includes('disabled');
    }
    expect(selector({})).toBe(false);
    expect(selector({}, true, 'G53')).toBe(false);
    expect(selector({}, true, 'G60')).toBe(false);
    expect(selector({}, false)).toBe(true);
    for (const base of ['JOGGING','RUNNING','HOMING','ALARM']) expect(selector({ base })).toBe(true);
    expect(selector({ base: 'PROGRAM_PAUSED', job: { phase: 'toolChange' } })).toBe(true);
    expect(selector({ overlays: ['READ_ONLY'] })).toBe(true);
  } finally { uiLevel.value.value = saved; }
});
