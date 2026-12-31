import { afterEach, describe, expect, it } from 'vitest';
import { h, type ComponentChild } from 'preact';
import { renderToString } from 'preact-render-to-string';
import type { ProbeSnapshot } from '@synthetos/machine';
import { all, byAttr, one, root, text, type El } from './tree.ts';
import { probeSnap } from './probeFixture.ts';
import { createWorkspaceModel, INITIAL_LIVE_VIEW, type LiveActions, type LiveView, type WorkspaceModel } from '../src/workspace/model.ts';
import { uiLevel } from '../src/workspace/jobWorkflow.ts';
import { PLAN, button, buttons, click, focused } from './probeCardFixtures.ts';
import type { MotionCommand } from '../src/machine-worker/rpc.ts';
import { ProbeZ, probeZBody, type Hooks } from '../src/workspace/probe/ProbeZ.ts';

afterEach(() => uiLevel.set('simple'));

// ---------------------------------------------------------------- the mount

type Snapshot = NonNullable<LiveView['message']>['snapshot'];

function snapshot(probeZ: ProbeSnapshot | null, extra: Record<string, unknown> = {}): Snapshot {
  return {
    base: 'IDLE_UNHOMED',
    overlays: [],
    primaryOverlay: null,
    epoch: 1,
    port: null,
    probe: null,
    ...(probeZ === null ? {} : { probeZ }),
    identity: { fb: 450.02, fv: 0.97, hp: 1, hv: 8, id: 'SIM-PROBE-1' },
    classification: { dialectId: 'tinyg-en', mode: 'full', reason: 'en-approved', detail: '', upgradeOffer: false },
    footerRev: 3,
    live: { xyzAt: 0, mpoAt: 0, machineClass: 'idle', stat: 1, hold: 0, vel: 0, home: 0, pos: {}, mpo: {} },
    values: {},
    fault: null,
    notices: { adviseEstop: false },
    motion: null,
    ...extra,
  } as unknown as Snapshot;
}

function liveView(s: Snapshot): LiveView {
  return { ...INITIAL_LIVE_VIEW, receivedAt: performance.now(), message: { lag: { redMs: 3000 }, v: 3, kind: 'snapshot', snapshot: s, dro: { machineSource: { ageMs: 0 }, axes: [], units: 'mm', wcs: { code: 'G54', offsets: null, total: null } }, motion: true } as unknown as LiveView['message'] };
}

/** A recording pair of state hooks: values kept across renders by call order, as Preact does. */
function harness(model: WorkspaceModel): { render: () => El; node: () => ComponentChild } {
  const values: unknown[] = [];
  let i = 0;
  const hk: Hooks = {
    state<T>(initial: T): [T, (v: T) => void] {
      const k = i++;
      if (!(k in values)) values[k] = initial;
      return [values[k] as T, (v: T) => void (values[k] = v)];
    },
  };
  const node = (): ComponentChild => { i = 0; return probeZBody({ model }, hk); };
  return { node, render: () => root(node()) };
}

function liveModel(probe: ProbeSnapshot | null, extra: Record<string, unknown> = {}): { model: WorkspaceModel; sent: MotionCommand[]; set: (p: ProbeSnapshot, extra?: Record<string, unknown>) => void } {
  const model = createWorkspaceModel();
  const sent: MotionCommand[] = [];
  model.live.value = liveView(snapshot(probe, extra));
  model.actions.value = { motion: (c: MotionCommand) => (sent.push(c), Promise.resolve(null)) } as unknown as LiveActions;
  return { model, sent, set: (p, e = {}) => void (model.live.value = liveView(snapshot(p, e))) };
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('ProbeZ: the mount under Position', () => {
  it('prerendered and without a machine: the button, its reason as the tip, nothing else', () => {
    const html = renderToString(h(ProbeZ, { model: null }));
    expect(html).toContain('data-action="probe-open"');
    expect(html).toContain('title="No machine is connected."');
    expect(renderToString(h(ProbeZ, { model: liveModel(probeSnap()).model }))).toContain('title="Set Z zero from a touch plate"');
  });

  it('blocked: opening shows the reason and the next step in place of Setup', () => {
    const { model } = liveModel(probeSnap({ block: 'spindleOn' }));
    const t = harness(model);
    click(button(t.render(), 'probe-open'));
    const el = t.render();
    expect(text(el)).toContain('The spindle is on.Turn it off, then open Probe Z again.');
    click(button(el, 'probe-close'));
    expect(buttons(t.render(), 'probe-open')).toHaveLength(1);
  });

  it.each([
    [true, 'Position not verified: the last job was cut off.', ''],
    [undefined, 'The previous session ended while connected.', 'Check the machine, then confirm above.'],
  ])('an open position question (cut-off job %s): its reason, and a next step only where one can be confirmed', (interruptedJob, reason, next) => {
    const s = snapshot(probeSnap({ block: 'unknown' }), { base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'] });
    const { model } = liveModel(null);
    model.live.value = liveView({ ...s, live: { ...s.live, ...(interruptedJob ? { interruptedJob } : {}) } });
    const t = harness(model);
    const open = button(t.render(), 'probe-open');
    expect(open.props['title']).toBe(reason);
    click(open);
    const card = t.render();
    expect(text(one(card, byAttr('data-probe-block', 'unknown')))).toBe(reason);
    expect(all(card, byAttr('class', 'probe-next')).map(text).join('')).toBe(next);
  });

  it('prerendered, a press does nothing; Setup’s Cancel closes it; the last thickness on this board is offered', () => {
    const still = root(h(ProbeZ, { model: null }) as never);
    click(button(still, 'probe-open'));
    expect(buttons(root(h(ProbeZ, { model: null }) as never), 'probe-open')).toHaveLength(1);

    const data = new Map<string, string>([['run.ws.probe-thickness', JSON.stringify({ v: 1, value: { 'SIM-PROBE-1': 12.7 } })]]);
    const g = globalThis as { localStorage?: unknown };
    g.localStorage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    try {
      const t = harness(liveModel(probeSnap()).model);
      click(button(t.render(), 'probe-open'));
      let el = t.render();
      expect(one(el, byAttr('id', 'probe-thickness')).props['value']).toBe('12.7');
      expect(text(el)).toContain('Last used. Check it matches this plate.');
      (one(el, byAttr('id', 'probe-thickness')).props['onInput'] as (e: unknown) => void)({ currentTarget: { value: '3' } });
      expect(text(t.render())).toContain('Measure it; Run can’t check this.');
      click(button(t.render(), 'probe-cancel'));
      el = t.render();
      expect(buttons(el, 'probe-open')).toHaveLength(1);
    } finally {
      delete g.localStorage;
    }
  });
});

describe('ProbeZ: probe sequence and refusals', () => {
  it('the whole flow: Setup, touch test, Ready, probing, result, plate off', async () => {
    const { model, sent, set } = liveModel(probeSnap());
    const t = harness(model);
    click(button(t.render(), 'probe-open'));
    let el = t.render();
    expect(el.children.some((c) => typeof c !== 'string' && c.props['data-probe-step'] === 'setup')).toBe(true);
    (one(el, byAttr('id', 'probe-thickness')).props['onInput'] as (e: unknown) => void)({ currentTarget: { value: '12.7' } });
    el = t.render();
    (one(el, (e) => e.props['data-action'] === 'probe-spindle').props['onChange'] as (e: unknown) => void)({ currentTarget: { checked: true } });
    click(button(t.render(), 'probe-touch'));
    expect(sent.at(-1)).toEqual({ op: 'probeTouch', thicknessMm: 12.7, depthMm: 5, feed: 25 });

    set(probeSnap({ step: 'touch', plateOut: true, touch: { sawClear: true, sawTouching: true, sawReleased: true, problem: null }, plan: PLAN }));
    click(button(t.render(), 'probe-continue'));
    el = t.render();
    expect(one(el, byAttr('data-probe-step', 'ready'))).toBeDefined();
    expect(all(el, byAttr('data-action', 'probe-plate'))).toHaveLength(0);
    click(button(t.render(), 'probe-start'));
    expect(sent.at(-1)).toEqual({ op: 'probeStart', confirm: true });

    set(probeSnap({ step: 'probing', plateOut: true, plan: PLAN }), { base: 'JOGGING' });
    el = t.render();
    expect(all(el, (e) => e.tag === 'button').map(e => e.props['data-action'])).toEqual(['context-help']);

    set(probeSnap({ step: 'result', plateOut: true, plan: PLAN, outcome: { kind: 'contactZeroSet', zeroZ: 12.683, travelMm: 6.3, stopMm: 0.017 } }));
    click(button(t.render(), 'probe-lift'));
    expect(sent.at(-1)).toEqual({ op: 'jog', axes: { z: 1 }, distanceMm: 5, feed: 1000 });
    click(button(t.render(), 'probe-plate-off'));
    expect(sent.at(-1)).toEqual({ op: 'probePlateOff' });
    set(probeSnap());
    el = t.render();
    expect(text(one(el, byAttr('data-probe', 'done')))).toBe('G54 Z zero set from the touch plate.');
    await settle();
  });

  it('a session refusal shows as a note; Retest and Cancel send their commands', async () => {
    const { model, sent, set } = liveModel(probeSnap({ step: 'touch', plateOut: true, touch: { sawClear: false, sawTouching: false, sawReleased: false, problem: 'noChange' } }));
    model.actions.value = { motion: (c: MotionCommand) => (sent.push(c), Promise.resolve('Probing is not available in this build yet.')) } as unknown as LiveActions;
    const t = harness(model);
    click(button(t.render(), 'probe-retest'));
    click(button(t.render(), 'probe-cancel'));
    expect(sent).toEqual([{ op: 'probeRetest' }, { op: 'probeCancel' }]);
    await settle();
    expect(text(one(t.render(), byAttr('data-probe', 'note')))).toBe('Probing is not available in this build yet.');
    // A block that arrives during the touch test replaces the card; its button cancels.
    set(probeSnap({ step: 'ready', block: 'moving', plateOut: true }));
    click(button(t.render(), 'probe-close'));
    expect(sent.at(-1)).toEqual({ op: 'probeCancel' });
  });
});

describe('ProbeZ: alarm and completion states', () => {
  it('an alarm result: Clear alarm sends once and keeps the result heading', () => {
    const { model, sent } = liveModel(probeSnap({ step: 'result', plateOut: true, outcome: { kind: 'noContact', travelMm: 5, status: 250 } }), { base: 'ALARM', live: { stat: 2, home: 0, pos: {}, mpo: {} } });
    const t = harness(model);
    click(button(t.render(), 'probe-clear-alarm'));
    expect(focused(t.node())).toEqual(['h3']);
    expect(sent).toEqual([{ op: 'clearAlarm' }]);
    expect(all(t.render(), byAttr('data-safety', 'C13'))).toHaveLength(0);
  });

  it('plate still out after the card closed: a reminder with The plate is off; a result waiting for its outcome', () => {
    const { model, sent } = liveModel(probeSnap({ plateOut: true }));
    const t = harness(model);
    const el = t.render();
    expect(text(el)).toContain('Touch plate still out');
    click(button(el, 'probe-plate-off'));
    expect(sent).toEqual([{ op: 'probePlateOff' }]);
    expect(text(harness(liveModel(probeSnap({ step: 'result', plateOut: true })).model).render())).toContain('Waiting for the board.');
  });

  it('never a dialog in the steps, and the Advanced extras follow the level switch', () => {
    uiLevel.set('advanced');
    const steps: ProbeSnapshot[] = [
      probeSnap({ step: 'touch' }),
      probeSnap({ step: 'ready', plan: PLAN }),
      probeSnap({ step: 'starting', plan: PLAN }),
      probeSnap({ step: 'zeroing', plan: PLAN }),
      probeSnap({ step: 'result', outcome: { kind: 'softLimit', status: 220 } }),
    ];
    for (const p of steps) {
      const el = harness(liveModel(p).model).render();
      expect(all(el, (e) => typeof e.props['class'] === 'string' && /dialog|modal/.test(e.props['class']))).toHaveLength(0);
      expect(all(el, (e) => e.props['data-machine-control'] === 'stop')).toHaveLength(0);
    }
    expect(text(harness(liveModel(probeSnap({ step: 'ready', plan: PLAN })).model).render())).toContain('G10 L20 P1');
  });

  it('without a send: a note says to connect', () => {
    const { model } = liveModel(probeSnap({ step: 'touch' }));
    model.actions.value = {} as unknown as LiveActions;
    const t = harness(model);
    click(button(t.render(), 'probe-cancel'));
    expect(text(one(t.render(), byAttr('data-probe', 'note')))).toBe('Connect a machine to use these controls.');
  });
});

it('a block that arrives after the touch sequence suppresses Continue and Start', () => {
  const { model, sent } = liveModel(probeSnap({ step: 'touch', block: 'moving',
    touch: { sawClear: true, sawTouching: true, sawReleased: true, problem: null } }));
  const el = harness(model).render();
  expect(buttons(el, 'probe-continue')).toHaveLength(0);
  expect(buttons(el, 'probe-start')).toHaveLength(0);
  click(button(el, 'probe-close'));
  expect(sent).toEqual([{ op: 'probeCancel' }]);
});
