/** What the page says around a Z zero at a tool change: after a Pause (TW-1), after a new zero (TW-2), when it is off (TW-3). */
import type { SessionSnapshot } from '@synthetos/machine';
import { PAUSED_AT_REST, STOP_TEXT } from '@synthetos/safety';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StopControls } from '../src/live/stopControls.ts';
import type { StopOutcome } from '../src/live/tabStop.ts';
import type { StopBarView } from '../src/shell/SafetyBar.tsx';
import { MachineStrip } from '../src/workspace/MachineStrip.ts';
import { INITIAL_LIVE_VIEW } from '../src/workspace/model.ts';
import { stripStatus } from '../src/workspace/status.ts';
import { JobStopCard } from '../src/workspace/views/JobViews.ts';
import { toolResumeAsked } from '../src/workspace/views/run/toolResume.ts';
import { job, liveModel, snap, view } from './jobFixtures.ts';
import { miniHost } from './miniDom.ts';

// The confirmation needs a whole page (focus, the strip's height); here only its button matters.
vi.mock('../src/workspace/ui.ts', async (original) => ({
  ...(await original<object>()),
  ConfirmCard: (props: { onConfirm: () => void }) => h('button', { 'data-action': 'confirm', onClick: props.onConfirm }),
}));

const NOT_VERIFIED = 'Position not verified. Set Z zero again or stop the job.';
const REFUSAL = "The file uses G54 and G55 after this tool change, so Z can't be zeroed here.";

const toolChange = (extra: object = {}) => ({ line: 5, tool: 7, spindle: 'off' as const, speed: null, mist: false, flood: false, restartsSpindle: true, moved: false, ...extra });
const atChange = (change: object | null, extra: object = {}) =>
  snap({ base: 'PROGRAM_PAUSED', job: job({ phase: 'toolChange', startedAt: 1, toolChange: toolChange(extra) }), notices: { change } });

describe('a Pause while a change is on its way to the board (TW-1)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const at = (extra: object = {}) => ({ base: 'PROGRAM_PAUSED', overlays: [], live: { machineClass: 'idle', vel: 0, pos: {}, mpo: {} }, notices: {}, motion: null, ...extra }) as unknown as SessionSnapshot;
  const sending = at({ motion: { op: 'change', phase: 'drain' } });
  const reading = at({ notices: { change: { kind: 'pending', text: '', at: 1 } } });
  const readBack = at({ notices: { change: { kind: 'done', text: 'Z zero set', at: 2 } } });

  function controls() {
    let settle!: (o: StopOutcome) => void;
    const c = new StopControls({ broadcast: () => new Promise((r) => { settle = r; }), pauseOwnWorker: () => {}, timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => { clearTimeout(t as ReturnType<typeof setTimeout>); } } });
    c.setLive(true);
    const answer = async () => {
      settle({ kind: 'delivered', action: 'pause', machines: [{ machine: 'synthetos-machine:A', delivered: true, accepted: true }] });
      for (let i = 0; i < 5; i++) await Promise.resolve();
    };
    return { c, answer };
  }
  const shown = (stop: StopBarView) => renderToString(h(MachineStrip, { status: stripStatus(INITIAL_LIVE_VIEW, null), stop, previousSession: false }));

  const typed = at({ base: 'JOGGING', motion: { op: 'typed', phase: 'drain' } });

  it.each([['the line is going out', sending], ['a typed line is out', typed], ['its read-back is not there yet', reading]])('%s: the idle band does not say that nothing changed', async (_name, s) => {
    const { c, answer } = controls();
    c.setSnapshot(s);
    c.pause();
    await answer();
    expect(c.view.value.band).toBe('paused-idle');
    expect(shown(c.view.value)).toContain(PAUSED_AT_REST);
    expect(shown(c.view.value)).not.toContain(STOP_TEXT.pausedIdle);
    // The receipt under it is the same sentence: not said twice.
    expect(shown(c.view.value).split(PAUSED_AT_REST)).toHaveLength(2);
    // Nor once the value is read: it did change.
    c.setSnapshot(readBack);
    expect(shown(c.view.value)).not.toContain(STOP_TEXT.pausedIdle);
    expect(shown({ ...c.view.value, band: null })).not.toContain(STOP_TEXT.pausedIdle);
  });

  it('a press the page saw before the change began is corrected by the next report', () => {
    const { c } = controls();
    c.setSnapshot(at());
    c.pause();
    expect(shown(c.view.value)).toContain(STOP_TEXT.pausedIdle);
    c.setSnapshot(sending);
    expect(shown(c.view.value)).not.toContain(STOP_TEXT.pausedIdle);
  });

  it('the next Pause, after the read-back, says the whole sentence again', () => {
    const { c } = controls();
    c.setSnapshot(sending);
    c.pause();
    c.setSnapshot(readBack);
    c.pause();
    expect(shown(c.view.value)).toContain(STOP_TEXT.pausedIdle);
  });
});

describe('why Resume was refused (TW-2)', () => {
  afterEach(() => { vi.unstubAllGlobals(); toolResumeAsked.value = false; });

  it('goes with the read-back of a new zero, not while it is awaited and not when it fails', async () => {
    const { model, job: send } = liveModel(atChange({ kind: 'failed', text: 'Position not verified.', at: 1 }));
    send.mockImplementation(() => Promise.resolve(NOT_VERIFIED));
    const host = miniHost();
    const draw = (change: object) => act(() => {
      model.live.value = view(atChange(change));
      render(h(JobStopCard, { model }), host as unknown as Element);
    });
    await draw({ kind: 'failed', text: 'Position not verified.', at: 1 });
    await act(() => { toolResumeAsked.value = true; });
    await draw({ kind: 'failed', text: 'Position not verified.', at: 1 });
    await act(async () => { host.find('data-action', 'confirm')!.dispatchEvent(new Event('click')); await Promise.resolve(); });
    expect(send).toHaveBeenCalledOnce();
    expect(host.textContent).toContain(NOT_VERIFIED);
    for (const change of [{ kind: 'pending', text: '', at: 2 }, { kind: 'failed', text: 'Position not verified.', at: 3 }, { kind: 'pending', text: '', at: 4 }]) {
      await draw(change);
      expect(host.textContent).toContain(NOT_VERIFIED);
    }
    await draw({ kind: 'done', text: 'Z zero set', at: 5 });
    expect(host.textContent).not.toContain(NOT_VERIFIED);
  });
});

describe('the step "Zero Z" on the card (TW-3)', () => {
  const card = (extra: object, onZeroZ?: () => void) => renderToString(h(JobStopCard, { model: liveModel(atChange(null, extra)).model, onZeroZ })).replaceAll('&#39;', "'");

  it.each([['Simple', undefined], ['Advanced', () => {}]])('%s: says why when Z cannot be zeroed here, and is itself otherwise', (_level, onZeroZ) => {
    const off = card({ zero: { system: null, work: null, offset: null, refusal: REFUSAL } }, onZeroZ);
    expect(off).toContain(REFUSAL);
    expect(off).not.toMatch(/Zero Z(: press| on the)/);
    for (const zero of [null, { system: 'G54', work: null, offset: null, refusal: null }]) expect(card({ zero }, onZeroZ)).toMatch(/Zero Z(: press| on the)/);
  });

  it('Advanced: no "Re-zero Z…" where Z cannot be zeroed', () => {
    expect(card({ zero: { system: null, work: null, offset: null, refusal: REFUSAL } }, () => {})).not.toContain('Re-zero Z');
    for (const zero of [null, { system: 'G54', work: null, offset: null, refusal: null }]) expect(card({ zero }, () => {})).toContain('Re-zero Z…');
  });
});
