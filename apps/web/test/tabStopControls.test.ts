import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h } from 'preact';
import type { SessionSnapshot } from '@synthetos/machine';
import { STOP_TEXT, w10, w29, w2Label, w30 } from '@synthetos/safety';
import { ObserverPanel } from '../src/live/ObserverPanel.tsx';
import { atRest, DELIVERED_SHOWN_MS, mayBeMoving, PAUSE_ANSWER_MS, StopControls } from '../src/live/stopControls.ts';
import { type StopOutcome, type Timers } from '../src/live/tabStop.ts';
import { type StopBarView } from '../src/shell/SafetyBar.tsx';
import { MachineStrip, outcomeText } from '../src/workspace/MachineStrip.ts';
import { stripStatus } from '../src/workspace/status.ts';
import { INITIAL_LIVE_VIEW } from '../src/workspace/model.ts';
import { all, one, root, text } from './tree.ts';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

const realTimers: Timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function controls() {
  const sent: string[] = [];
  const own = vi.fn();
  const stopOwn = vi.fn();
  let resolve!: (o: StopOutcome) => void;
  const c = new StopControls({
    broadcast: (action) => {
      sent.push(action);
      return new Promise((r) => (resolve = r));
    },
    pauseOwnWorker: own,
    stopJobOwnWorker: stopOwn,
    timers: realTimers,
  });
  return { c, sent, own, stopOwn, settle: (o: StopOutcome) => resolve(o) };
}

const at = (machineClass: string, extra: Record<string, unknown> = {}): SessionSnapshot =>
  ({ base: 'CONNECTED_UNKNOWN', overlays: ['READ_ONLY'], live: { machineClass, vel: 0, pos: {}, mpo: {} }, notices: {}, ...extra }) as unknown as SessionSnapshot;

it.each(['loss', 'lost before', 'restart', 'restart before'])('retires Stop delivery on %s', async when => {
  const { c, settle, stopOwn } = controls();
  c.setLive(true);
  c.setSnapshot(at('idle', { epoch: 1 }));
  const next = when.startsWith('lost') || when === 'loss' ? at('running', { overlays: ['LOST'], epoch: 1 }) : at('running', { job: { phase: 'checking', startedAt: 1 }, epoch: 1 });
  if (when === 'lost before') c.setSnapshot(next);
  c.stopJob();
  expect(stopOwn).toHaveBeenCalledOnce();
  if (when === 'restart before') c.setSnapshot(next);
  settle({ kind: 'delivered', action: 'stopJob', machines: [{ machine: 'synthetos-machine:A', delivered: true, accepted: true }] });
  await flush();
  if (!when.endsWith('before')) c.setSnapshot(next);
  expect(c.view.value.outcome).toBeNull();
});

// Bench 201, 2026-12-31: under a FAULT only `!` went out, the strip said "Stop job delivered", and the spindle was on.
it.each([[false, `Stop job went out as ${w2Label()} (feedhold) to A. Use your E-stop to remove power.`], [true, 'Stop job delivered to A.']])('the receipt says what went out, as the board was at the press (full stop %s)', async (fullStop, words) => {
  const { c, settle } = controls();
  c.setLive(true);
  c.setSnapshot(at('held', { fullStop }));
  c.stopJob();
  c.setSnapshot(at('held', { fullStop: !fullStop }));
  settle({ kind: 'delivered', action: 'stopJob', machines: [{ machine: 'synthetos-machine:A', delivered: true, accepted: true }] });
  await flush();
  expect(outcomeText(c.view.value, true)?.text).toBe(words);
});

it.each(['after', 'before'])('the rest of the stop follows by itself: "went out as Pause" is gone once it has finished (%s the acknowledgement)', async when => {
  const { c, settle } = controls();
  const old = { kind: 'stopped', text: STOP_TEXT.stopped, at: 1 };
  const stopped = () => c.setSnapshot(at('idle', { fullStop: true, notices: { motion: { ...old, at: 2 } } }));
  c.setLive(true);
  c.setSnapshot(at('running', { fullStop: false, notices: { motion: old } }));
  c.stopJob();
  c.setSnapshot(at('held', { fullStop: false, notices: { motion: old } }));
  if (when === 'before') stopped();
  settle({ kind: 'delivered', action: 'stopJob', machines: [{ machine: 'synthetos-machine:A', delivered: true, accepted: true }] });
  await flush();
  if (when === 'before') expect(outcomeText(c.view.value, true)?.text).toBe('Stop job delivered to A.');
  else {
    expect(c.view.value.outcome).toMatchObject({ holdOnly: true });
    stopped();
    expect(c.view.value.outcome).toBeNull();
  }
});

// Bench 201, 2026-12-31: the strip kept "the machine was idle, nothing changed" after a full stop, in 15 of 20 connects.
// With a Pause before the page has its first snapshot of the open board, no such line starts: that fits the other 5.
it.each([['IDENTIFYING', 'pausing'], ['NOT_CONNECTED', null]])('Pause, then Stop job, while the board is identified (last snapshot %s): the full stop has the last word', (base, band) => {
  const { c } = controls();
  const old = { kind: 'stopped', text: STOP_TEXT.stopped, at: 1 };
  const board = (extra: Record<string, unknown>) => c.setSnapshot(at('idle', { fullStop: false, notices: { motion: old }, ...extra }));
  const unread = { live: { pos: {}, mpo: {} } };
  c.setLive(true);
  board({ base, ...unread });
  c.pause();
  expect(c.view.value.band).toBe(band);
  board({ base: 'IDENTIFYING', ...unread });
  c.stopJob();
  board({ base: 'READING' });
  expect(c.view.value.band).toBe(band === null ? null : 'paused-idle');
  board({ base: 'STOPPING_JOB', fullStop: true });
  expect(c.view.value.band).toBeNull();
  board({ base: 'IDLE_UNHOMED', fullStop: true, notices: { motion: { ...old, at: 2 } } });
  expect(c.view.value.band).toBeNull();
});

it('a Pause pressed while the full stop runs does not outlast it either', () => {
  const { c } = controls();
  c.setLive(true);
  c.setSnapshot(at('held', { base: 'STOPPING_JOB', fullStop: true }));
  c.setSnapshot(at('running', { base: 'STOPPING_JOB', fullStop: true }));
  c.pause();
  expect(c.view.value.band).toBe('pausing');
  c.setSnapshot(at('idle', { base: 'IDLE_UNHOMED', fullStop: true }));
  expect(c.view.value.band).toBeNull();
});

it.each(['delivered', 'not-delivered'] as const)('a %s receipt never shows the internal id of a board that is not read yet', async kind => {
  const { c, settle } = controls();
  c.setLive(true);
  c.setSnapshot(at('running', { base: 'IDENTIFYING', fullStop: false }));
  c.stopJob();
  const delivered = kind === 'delivered';
  settle({ kind, action: 'stopJob', machines: [{ machine: 'synthetos-machine:unidentified-2abe795f-1111-2', delivered, accepted: delivered }] });
  await flush();
  expect(outcomeText(c.view.value, true)?.text).toBe(delivered ? `Stop job went out as ${w2Label()} (feedhold) to the board. Use your E-stop to remove power.` : `${STOP_TEXT.notDelivered} (the board)`);
});

// Bench 201, 2026-12-31 (P1-3): the cable was out, Stop job stayed bright, and pressing it showed nothing.
it.each(['pause', 'stopJob'] as const)('says that a %s pressed on a lost link was not delivered, until the board is connected again', async action => {
  const machine = 'synthetos-machine:A';
  const { c, settle } = controls();
  c.setLive(true);
  c.setRole({ held: [], own: [machine], released: [], observing: false });
  const lost = at('running', { overlays: ['LOST'], epoch: 1 });
  c.setSnapshot(lost);
  c[action]();
  settle({ kind: 'not-delivered', action, machines: [{ machine, delivered: false, accepted: false, declined: true }] });
  await flush();
  expect(c.view.value).toMatchObject({ available: true, outcome: { kind: 'not-delivered', action } });
  expect(outcomeText(c.view.value)?.text).toContain(STOP_TEXT.notDelivered);
  c.setSnapshot(at('running', { base: 'NOT_CONNECTED', overlays: [], epoch: 2 }));
  c.setSnapshot(at('running', { base: 'IDENTIFYING', overlays: [], epoch: 3 }));
  expect(c.view.value.outcome).not.toBeNull();
  c.setSnapshot(at('idle', { epoch: 3, classification: { mode: 'full' } }));
  expect(c.view.value.outcome).toBeNull();
});

describe('StopControls', () => {
  it.each(['before', 'after', 'replace'])('retires Pause on loss or replacement (%s) without gating dispatch', async (when) => {
    const { c, sent, own, settle } = controls();
    c.setLive(true);
    c.setSnapshot(at('running', { epoch: 1 }));
    const lost = at('running', { epoch: 1, overlays: ['LOST'] });
    if (when === 'before') c.setSnapshot(lost);
    c.pause();
    expect(own).toHaveBeenCalledOnce();
    expect(sent).toEqual(['pause']);
    if (when === 'after') c.setSnapshot(lost);
    if (when === 'replace') c.setSnapshot(at('idle', { epoch: 2 }));
    settle({ kind: 'delivered', action: 'pause', machines: [{ machine: 'synthetos-machine:A', delivered: true, accepted: true }] });
    await flush();
    expect(c.view.value).toMatchObject({ band: null, outcome: null });
    c.setSnapshot(at('idle', { epoch: 3 }));
    expect(c.view.value).toMatchObject({ band: null, outcome: null });
  });

  it('Stop job in a LIVE tab goes to its own worker and to every worker, synchronously (OD-6: never gated)', () => {
    const { c, sent, stopOwn } = controls();
    c.stopJob();
    expect(stopOwn).not.toHaveBeenCalled();
    expect(sent).toEqual(['stopJob']);
    c.setLive(true);
    c.stopJob();
    expect(stopOwn).toHaveBeenCalledTimes(1);
    expect(sent).toEqual(['stopJob', 'stopJob']);
  });

  it('Pause and Stop job are quiet at rest and prominent while moving, held, orphaned or lost', () => {
    const { c } = controls();
    c.setLive(true);
    c.setSnapshot(at('idle'));
    expect(c.view.value).toMatchObject({ available: true, prominent: false });
    for (const s of [at('running'), at('held'), at('idle', { overlays: ['ORPHANED_MOTION'] }), at('idle', { overlays: ['LOST'] }), at('idle', { live: { machineClass: 'idle', vel: 12, pos: {}, mpo: {} } })]) {
      c.setSnapshot(s);
      expect(c.view.value.prominent).toBe(true);
      expect(c.view.value.available).toBe(true);
    }
    c.setSnapshot(at('end'));
    expect(c.view.value.prominent).toBe(false);
  });

  it('the spindle and coolant readouts never change the stop controls: same view, same prominence, same "at rest"', () => {
    const readouts = [{}, { spe: 1, spc: 1, spd: 0, sps: 18000, cof: 1, com: 1 }, { spe: 0, spc: 0, spd: 1, sps: 0, cof: 0, com: 0 }];
    for (const machineClass of ['idle', 'running', 'held', 'end']) {
      const views = readouts.map((r) => {
        const { c } = controls();
        c.setLive(true);
        const s = at(machineClass, { live: { machineClass, vel: 0, pos: {}, mpo: {}, srList: ['stat', 'spe', 'cof'], ...r } });
        c.setSnapshot(s);
        return { view: c.view.value, moving: mayBeMoving(s), rest: atRest(s) };
      });
      expect(views[1], machineClass).toEqual(views[0]);
      expect(views[2], machineClass).toEqual(views[0]);
    }
  });

  it('a Pause pressed while the machine was at rest is reported as "nothing changed"', async () => {
    const { c, settle } = controls();
    c.setLive(true);
    c.setSnapshot(at('idle'));
    c.pause();
    settle({ kind: 'delivered', action: 'pause', machines: [{ machine: 'synthetos-machine:A', delivered: true, accepted: true }] });
    await flush();
    expect(c.view.value.outcome).toMatchObject({ kind: 'delivered', action: 'pause', idle: true });
    c.setSnapshot(at('running'));
    c.pause();
    settle({ kind: 'delivered', action: 'pause', machines: [{ machine: 'synthetos-machine:A', delivered: true, accepted: true }] });
    await flush();
    expect(c.view.value.outcome?.idle).toBeUndefined();
  });
});

// Walk of 2026-12-31: one Pause left both buttons loud on an idle machine after the job was done.
it.each(['resumed and done', 'stopped while held', 'done before a hold was reported', 'a new connection'])('the loud colour of a Pause ends: %s', how => {
  const { c, own } = controls();
  c.setLive(true);
  c.setSnapshot(at('running', { epoch: 1 }));
  c.pause();
  if (!how.startsWith('done')) c.setSnapshot(at('held', { epoch: 1 }));
  expect(c.view.value.prominent).toBe(true);
  if (how.startsWith('resumed')) {
    c.setSnapshot(at('running', { epoch: 1 }));
    expect(c.view.value.prominent).toBe(true);
  }
  c.setSnapshot(at('idle', { epoch: how.startsWith('a new') ? 2 : 1 }));
  expect(c.view.value.prominent).toBe(false);
  expect(own).toHaveBeenCalledTimes(1);
});

it('a Pause with no answer yet stays loud, also on the way out of an earlier hold', async () => {
  const { c } = controls();
  c.setLive(true);
  c.setSnapshot(at('held'));
  c.setSnapshot(at('running'));
  c.pause();
  await vi.advanceTimersByTimeAsync(PAUSE_ANSWER_MS);
  c.setSnapshot(at('starting'));
  expect(c.view.value).toMatchObject({ band: 'pause-no-answer', prominent: true });
});

describe('StopControls: pause responses', () => {
  it('Pause in a LIVE tab goes to its own worker and to every worker, synchronously; "Pausing…" until a hold is reported, then W30', () => {
    const { c, sent, own } = controls();
    c.setLive(true);
    c.setSnapshot(at('running'));
    c.pause();
    expect(own).toHaveBeenCalledTimes(1);
    expect(sent).toEqual(['pause']);
    expect(c.view.value.band).toBe('pausing');
    c.setSnapshot({ base: 'CONNECTED_UNKNOWN', overlays: [], live: { machineClass: 'held', pos: {}, mpo: {} }, notices: {} } as unknown as SessionSnapshot);
    expect(c.view.value.band).toBe('held');
    c.setLive(false);
    expect(c.view.value).toEqual({ available: false, prominent: false, band: null, outcome: null });
  });

  it('"Pausing…" with no hold reported within 2 s says the board has not answered, and resolves when the hold arrives', async () => {
    const { c } = controls();
    c.setLive(true);
    c.setSnapshot(at('running'));
    c.pause();
    expect(c.view.value.band).toBe('pausing');
    await vi.advanceTimersByTimeAsync(PAUSE_ANSWER_MS - 1);
    expect(c.view.value.band).toBe('pausing');
    await vi.advanceTimersByTimeAsync(1);
    expect(c.view.value.band).toBe('pause-no-answer');
    expect(c.view.value.prominent).toBe(true);
    c.setSnapshot(at('held'));
    expect(c.view.value.band).toBe('held');
  });

  it('a Pause pressed at rest shows "nothing changed" at once, never "Pausing…", and clears after a few seconds', async () => {
    const { c } = controls();
    c.setLive(true);
    c.setSnapshot(at('idle'));
    c.pause();
    expect(c.view.value.band).toBe('paused-idle');
    expect(c.view.value.prominent).toBe(false);
    await vi.advanceTimersByTimeAsync(DELIVERED_SHOWN_MS);
    expect(c.view.value.band).toBeNull();
  });

  it('a machine that comes to rest while "Pausing…" resolves to "nothing changed"', () => {
    const { c } = controls();
    c.setLive(true);
    c.setSnapshot(at('running'));
    c.pause();
    c.setSnapshot(at('end'));
    expect(c.view.value.band).toBe('paused-idle');
  });

  it('Pause in a tab that is not LIVE still broadcasts (never gated) but sends no own intent', () => {
    const { c, sent, own } = controls();
    c.pause();
    expect(own).not.toHaveBeenCalled();
    expect(sent).toEqual(['pause']);
  });
});

describe('StopControls: delivery and observers', () => {
  it('shows STOP NOT DELIVERED until the next request, and a delivery for a few seconds', async () => {
    const { c, settle } = controls();
    c.request('stopJob');
    settle({ kind: 'not-delivered', action: 'stopJob', machines: [{ machine: 'synthetos-machine:A', delivered: false, accepted: false }] });
    await flush();
    expect(c.view.value.outcome?.kind).toBe('not-delivered');
    expect(c.view.value.outcome?.action).toBe('stopJob');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(c.view.value.outcome?.kind).toBe('not-delivered');
    c.request('pause');
    settle({ kind: 'delivered', action: 'pause', machines: [{ machine: 'synthetos-machine:A', delivered: true, accepted: true }] });
    await flush();
    expect(c.view.value.outcome?.kind).toBe('delivered');
    await vi.advanceTimersByTimeAsync(5000);
    expect(c.view.value.outcome).toBeNull();
  });

  it('enables the stop button for an observer and after a release (W29)', () => {
    const { c } = controls();
    expect(c.view.value.available).toBe(false);
    c.setRole({ held: ['synthetos-machine:A'], own: [], released: [], observing: true });
    expect(c.view.value.available).toBe(true);
    c.setRole({ held: [], own: [], released: ['synthetos-machine:A'], observing: false });
    expect(c.view.value.available).toBe(true);
  });
});

// ---------------------------------------------------------------- rendering

const status = stripStatus(INITIAL_LIVE_VIEW, null);
const bar = (view: Omit<StopBarView, 'prominent'> & { prominent?: boolean }, onPause = (): void => undefined, onStopJob = (): void => undefined) =>
  root(h('div', null, h(MachineStrip, { status, stop: { prominent: false, ...view }, previousSession: false, onPause, onStopJob })));

describe('machine strip stop controls and observer panel', () => {
  it('a hold shows W30 with W10 and the plain "Paused" state, never "STOPPED"', () => {
    const el = bar({ available: true, band: 'held', outcome: null });
    const band = one(el, (e) => e.props['data-state'] === 'held');
    expect(band.props['data-safety']).toBe('W30');
    expect(text(band)).toContain(w30());
    expect(text(band)).toContain(w10());
    expect(text(one(el, (e) => e.props['data-strip'] === 'state'))).toBe(STOP_TEXT.paused);
    expect(text(el)).not.toMatch(/STOPPED/);
    expect(text(bar({ available: true, band: 'pausing', outcome: null }))).toContain('Pausing…');
    expect(text(bar({ available: true, band: 'pause-no-answer', outcome: null }))).toContain("Pause not confirmed. Use your E-stop if it’s still moving.");
    expect(text(bar({ available: true, band: 'paused-idle', outcome: null }))).toContain(STOP_TEXT.pausedIdle);
  });

  it('a hold where Stop job could only pause keeps W30 and promises no spindle off', () => {
    const { c } = controls();
    c.setLive(true);
    c.setSnapshot(at('held', { fullStop: false }));
    const band = one(bar(c.view.value), (e) => e.props['data-state'] === 'held');
    expect(text(band)).toContain(w30());
    expect(text(band)).not.toContain('with the spindle off');
    c.setSnapshot(at('held', { fullStop: true }));
    expect(text(bar(c.view.value))).toContain(w10());
  });

  it('never shows the word "requested" for any pause state', () => {
    for (const band of ['held', 'pausing', 'pause-no-answer', 'paused-idle', null] as const) {
      expect(text(bar({ available: true, band, outcome: null })), String(band)).not.toMatch(/requested/i);
    }
    expect(Object.values(STOP_TEXT).join(' ')).not.toMatch(/requested/i);
  });

  it('held with the board reporting spe=1: "Paused · spindle still on"; never without that report', () => {
    const held = (spindleOn: boolean) =>
      root(h(MachineStrip, { status: { ...status, connected: true, spindleOn }, stop: { available: true, prominent: true, band: 'held', outcome: null }, previousSession: false }));
    expect(text(one(held(true), (e) => e.props['data-strip'] === 'state'))).toBe(STOP_TEXT.pausedSpindleOn);
    expect(STOP_TEXT.pausedSpindleOn).toBe('Paused · spindle still on');
    expect(text(one(held(false), (e) => e.props['data-strip'] === 'state'))).toBe(STOP_TEXT.paused);
    // Not held: the readout never changes the state title.
    const idle = root(h(MachineStrip, { status: { ...status, connected: true, spindleOn: true }, stop: { available: true, prominent: false, band: null, outcome: null }, previousSession: false }));
    expect(text(one(idle, (e) => e.props['data-strip'] === 'state'))).toBe(status.title);
  });
});

describe('Machine strip stop buttons and observer panel', () => {
  it('Pause (W2) and Stop job are enabled and act while available; disabled otherwise', () => {
    const onPause = vi.fn();
    const onStopJob = vi.fn();
    const strip = bar({ available: true, band: null, outcome: null }, onPause, onStopJob);
    const pause = one(strip, (e) => e.tag === 'button' && e.props['data-safety'] === 'W2');
    expect(pause.props['disabled']).toBeUndefined();
    expect(text(pause)).toBe(w2Label());
    expect(w2Label()).toBe('Pause');
    (pause.props['onClick'] as () => void)();
    expect(onPause).toHaveBeenCalledTimes(1);
    const stop = one(strip, (e) => e.tag === 'button' && e.props['data-action'] === 'stop-job');
    expect(text(stop)).toBe(STOP_TEXT.stopJob);
    expect(text(stop)).not.toMatch(/spindle/i);
    (stop.props['onClick'] as () => void)();
    expect(onStopJob).toHaveBeenCalledTimes(1);
    // Render-budget (2026-11-10): both act on the press; the click that follows the press does not act again.
    (pause.props['onPointerDown'] as (e: Partial<PointerEvent>) => void)({ button: 0, isPrimary: true });
    (pause.props['onClick'] as (e: Partial<MouseEvent>) => void)({ detail: 1 });
    expect(onPause).toHaveBeenCalledTimes(2);
    (stop.props['onPointerDown'] as (e: Partial<PointerEvent>) => void)({ button: 0, isPrimary: true });
    (stop.props['onClick'] as (e: Partial<MouseEvent>) => void)({ detail: 1 });
    expect(onStopJob).toHaveBeenCalledTimes(2);
    const off = bar({ available: false, band: null, outcome: null });
    expect(one(off, (e) => e.tag === 'button' && e.props['data-safety'] === 'W2').props['disabled']).toBe(true);
    expect(one(off, (e) => e.tag === 'button' && e.props['data-action'] === 'stop-job').props['disabled']).toBe(true);
  });

  it('quiet while idle and prominent while moving: same buttons, never disabled by it', () => {
    const quiet = bar({ available: true, band: null, outcome: null, prominent: false });
    const loud = bar({ available: true, band: null, outcome: null, prominent: true });
    for (const [el, want] of [[quiet, 'false'], [loud, 'true']] as const) {
      const buttons = all(el, (e) => e.tag === 'button' && e.props['data-machine-control'] === 'stop');
      expect(buttons).toHaveLength(2);
      for (const b of buttons) {
        expect(b.props['data-prominent']).toBe(want);
        expect(b.props['disabled']).toBeUndefined();
      }
    }
  });

  it('an unacknowledged request shows STOP NOT DELIVERED with the machine', () => {
    const el = bar({ available: true, band: null, outcome: { kind: 'not-delivered', action: 'pause', machines: [{ machine: 'synthetos-machine:BOARD-A', delivered: false }] } });
    const line = one(el, (e) => e.props['data-stop-outcome'] === 'not-delivered');
    expect(line.props['role']).toBe('alert');
    expect(text(line)).toBe(`${STOP_TEXT.notDelivered} (BOARD-A)`);
  });

  it('a delivered request says what happened in plain words; Stop job and Spindle off went out as Pause (Phase 1)', () => {
    const held = bar({ available: true, band: null, outcome: { kind: 'delivered', action: 'stopJob', holdOnly: true, machines: [{ machine: 'synthetos-machine:BOARD-A', delivered: true }] } });
    expect(one(held, e => e.props['data-stop-outcome'] === 'delivered').props['data-delivery']).toBe('feedhold');
    const delivered = (action: 'pause' | 'stopJob' | 'spindleOff', idle?: boolean) =>
      text(one(bar({ available: true, band: null, outcome: { kind: 'delivered', action, machines: [{ machine: 'synthetos-machine:BOARD-A', delivered: true }], ...(idle === undefined ? {} : { idle }) } }), (e) => e.props['data-stop-outcome'] === 'delivered'));
    expect(delivered('pause')).toBe('Pause went out to BOARD-A');
    expect(delivered('pause', true)).toBe(STOP_TEXT.pausedIdle);
    expect(STOP_TEXT.pausedIdle).toBe('Paused: the machine was idle, nothing changed');
    expect(delivered('stopJob')).toBe(`Stop job went out as ${w2Label()} (feedhold) to BOARD-A. Use your E-stop to remove power.`);
    expect(delivered('spindleOff')).toContain(`as ${w2Label()}`);
  });

  it('the observer panel offers the two requests, and W29 replaces them when the lock is released', () => {
    const props = { live: false, onPauseRequest: vi.fn(), onStopJobRequest: vi.fn(), onDismiss: vi.fn() };
    const observing = root(h('div', null, h(ObserverPanel, { ...props, role: { held: ['synthetos-machine:A'], own: [], released: [], observing: true } })));
    expect(text(observing)).toContain(STOP_TEXT.controlledElsewhere);
    const buttons = all(observing, (e) => e.tag === 'button').map((b) => b.props['data-action']);
    expect(buttons).toEqual(['pause-request', 'stop-job-request']);
    const released = root(h('div', null, h(ObserverPanel, { ...props, role: { held: [], own: [], released: ['synthetos-machine:A'], observing: false } })));
    expect(text(one(released, (e) => e.props['data-safety'] === 'W29'))).toContain(w29().slice(w29().indexOf(' — ') + 3));
    expect(all(released, (e) => e.props['data-action'] === 'pause-request')).toEqual([]);
    expect(all(root(h('div', null, h(ObserverPanel, { ...props, live: true, role: { held: ['synthetos-machine:A'], own: [], released: [], observing: true } }))), (e) => e.tag === 'button')).toEqual([]);
  });
});

// ---------------------------------------------------------------- storage

it('does not describe Pause as idle while a job runs or carry the receipt through hold and resume', async () => {
  const { c, settle } = controls();
  c.setLive(true);
  const active = at('idle', { base: 'RUNNING', job: { phase: 'running', startedAt: 1 } });
  c.setSnapshot(active);
  c.pause();
  expect(c.view.value.band).toBe('pausing');
  settle({ kind: 'delivered', action: 'pause', machines: [] });
  await flush();
  expect(c.view.value.outcome?.idle).not.toBe(true);
  c.setSnapshot(at('held', { base: 'HELD', job: { phase: 'paused', startedAt: 1 } }));
  expect(c.view.value.outcome).toBeNull();
  c.setSnapshot(active);
  expect(c.view.value.outcome).toBeNull();
});

it.each(['toolChange', 'breakpoint', 'programStop', 'checking'])('Pause at a resting %s does not demand a hold answer', async phase => {
  const { c } = controls();
  c.setLive(true);
  c.setSnapshot(at('idle', { job: { phase, startedAt: 1 } }));
  c.pause();
  await vi.advanceTimersByTimeAsync(PAUSE_ANSWER_MS);
  expect(c.view.value.band).not.toBe('pause-no-answer');
});

it('an M0 report with hold 6 is already paused', async () => {
  const { c } = controls();
  c.setLive(true);
  c.setSnapshot(at('programStop', { job: { phase: 'programStop' }, live: { machineClass: 'programStop', vel: 0, hold: 6 } }));
  c.pause();
  await vi.advanceTimersByTimeAsync(PAUSE_ANSWER_MS);
  expect(c.view.value.band).not.toBe('pause-no-answer');
});

it('an observer’s initial disconnected snapshot is unrelated to the owner’s delivery', async () => {
  const { c, settle } = controls();
  const machine = 'synthetos-machine:A';
  c.setRole({ held: [machine], own: [], released: [], observing: true });
  c.request('pause');
  const local = at('idle', { base: 'NOT_CONNECTED', epoch: 0 });
  c.setSnapshot(local);
  settle({ kind: 'delivered', action: 'pause', machines: [{ machine, delivered: true, accepted: true }] });
  await flush();
  c.setSnapshot(local);
  expect(c.view.value.outcome?.kind).toBe('delivered');
  c.setRole({ held: [], own: [], released: [machine], observing: false });
  expect(c.view.value.outcome).toBeNull();
});

it('a contended tab with a local port sends both stops directly as well as broadcasting', () => {
  const { c, own, stopOwn, sent } = controls();
  c.setSnapshot(at('running', { port: { kind: 'sim' } }), true);
  c.pause();
  c.stopJob();
  expect(own).toHaveBeenCalledOnce();
  expect(stopOwn).toHaveBeenCalledOnce();
  expect(sent).toEqual(['pause', 'stopJob']);
});

it('only a current EN all-off proof silences both hold warnings', () => {
  const { c } = controls();
  c.setLive(true);
  const live = { machineClass: 'held', spe: 0, spc: 0, sps: 0, cof: 0, com: 0, outputsOff: true };
  const show = (data: object, overlays: string[] = [], dialectId = 'tinyg-en') => {
    c.setSnapshot(at('held', { base: 'HELD', overlays, classification: { dialectId }, live: data }));
    return text(bar(c.view.value));
  };
  expect(show(live)).not.toContain(w30());
  expect(show(live)).not.toContain(w10());
  expect(show(live)).toContain('Paused');
  for (const key of ['spe','spc','sps','cof','com','outputsOff']) {
    expect(show({ ...live, [key]: undefined })).toContain(w30());
    expect(show({ ...live, [key]: key === 'outputsOff' ? false : 1 })).toContain(w10());
  }
  expect(show(live, ['STALE'])).toContain(w30());
  expect(show(live, [], 'tinyg-440')).toContain(w30());
});

it('retires the homing Pause timer after an observed hold transition and aborted search without reporting Paused', async () => {
  const { c } = controls();
  c.setLive(true);
  c.setSnapshot(at('homing', { base: 'HOMING', live: { machineClass: 'homing', hold: 0 } }));
  c.pause();
  c.setSnapshot(at('homing', { base: 'HOMING', live: { machineClass: 'homing', hold: 4, interruptedHome: ['z'] } }));
  expect(c.view.value.band).toBe('pausing');
  c.setSnapshot(at('running', { live: { machineClass: 'running', stat: 5, hold: 0, vel: 252.86, interruptedHome: ['z'] } }));
  expect(c.view.value.band).toBe('pausing');
  c.setSnapshot(at('running', { live: { machineClass: 'running', stat: 5, hold: 0, vel: 0, interruptedHome: ['z'] } }));
  await vi.advanceTimersByTimeAsync(PAUSE_ANSWER_MS);
  expect(c.view.value.band).toBeNull();
});

it('a hold value present before Pause or an interrupted search alone is not a reply', async () => {
  const { c } = controls();
  c.setLive(true);
  const during = at('homing', { base: 'HOMING', live: { machineClass: 'homing', hold: 4 } });
  c.setSnapshot(during);
  c.pause();
  c.setSnapshot({ ...during, live: { ...during.live, interruptedHome: ['z'] } });
  c.setSnapshot({ ...during, live: { ...during.live, hold: 0, vel: 0, interruptedHome: ['z'] } });
  await vi.advanceTimersByTimeAsync(PAUSE_ANSWER_MS);
  expect(c.view.value.band).toBe('pause-no-answer');
});
