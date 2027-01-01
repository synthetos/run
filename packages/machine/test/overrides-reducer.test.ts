import { expect, it } from 'vitest';
import { classifyLine } from '@synthetos/protocol';
import { reduceOverrides } from '../src/session/overrides/reducer.ts';
import { overrideView, overrideLine, type OverrideState } from '../src/session/overrides/model.ts';
import type { SessionEvent } from '../src/index.ts';
import { CONFIG, feedAtToolChange, overrideState } from './overridesFixture.ts';
const quiet = (s = overrideState()): OverrideState => ({ ...s, base: 'HELD', job: { ...s.job!, phase: 'paused' }, live: { ...s.live, hold: 6, stat: 6 } });
const noop: SessionEvent = { type: 'lineModeMemory', epoch: -1, remembered: null };
it('rejects malformed requests and blockers, and reinitializes stale link memory', () => {
  const state = quiet();
  for (const value of [null, { channel: 'feed', percent: 200 }]) {
    const request = { intent: 'jobRuntime' as const, override: value };
    const r = reduceOverrides(CONFIG, state, { type: 'intent', request, at: 100 });
    expect(r.effects).toContainEqual(expect.objectContaining({ kind: 'decision', decision: expect.objectContaining({ allowed: false }) }));
  }
  const reset = reduceOverrides(CONFIG, { ...state, overrides: { ...state.overrides!, epoch: 0 } }, noop).state as OverrideState;
  expect(reset.overrides?.epoch).toBe(1);
  const crowded = { ...state, queue: Array.from({ length: 21 }, () => ({ token: 'sr', purpose: 'request' as const })), overrides: { ...state.overrides!, nextRead: 0 } };
  expect((reduceOverrides(CONFIG, crowded, noop).state as OverrideState).overrides?.nextRead).toBe(0);
});
it('handles 110/104 and other refusal statuses without replacing confirmed values', () => {
  for (const status of [0, 110, 104, 106]) {
    const line = overrideLine({ channel: 'feed', percent: 120 });
    const s = quiet();
    const queued = { token: 'rt', purpose: 'jobRuntime' as const, line, seq: 1 };
    const state = { ...s, writing: queued, overrides: { ...s.overrides!, pending: line } };
    const result = reduceOverrides(CONFIG, state, { type: 'inbound', epoch: 1, at: 100, event: classifyLine(JSON.stringify({ r: { rt: {} }, f: [3, status, 8] })) });
    const after = result.state as OverrideState;
    expect(after.overrides?.pending).toBeNull();
    expect(after.values.mfo?.value).toBe(1);
    expect(result.effects.some(e => e.kind === 'log' && e.text.includes('job flag'))).toBe(false);
    expect(after.overrides?.error).toEqual(status === 0 ? null : expect.any(String));
  }
});
it('a dropped write clears pending, and a reset discards prior override memory', () => {
  const s = quiet(), line = overrideLine({ channel: 'spindle', percent: 80 });
  const state = { ...s, writing: { token: 'rt', purpose: 'jobRuntime' as const, line, seq: 1 }, overrides: { ...s.overrides!, pending: line } };
  const dropped = reduceOverrides(CONFIG, state, { type: 'lineDropped', epoch: 1, seq: 1 });
  expect((dropped.state as OverrideState).overrides?.error).toMatch(/did not confirm/);
  const identifying = { ...state, base: 'IDENTIFYING' as const };
  expect((reduceOverrides(CONFIG, identifying, noop).state as OverrideState).overrides).toBeUndefined();
  const { lastRxAt: _at, ...unobserved } = s.live;
  expect((reduceOverrides(CONFIG, { ...s, live: unobserved }, noop).state as OverrideState).overrides).toBeDefined();
});

it('clears pending on a clean disconnect, and never mistakes a different pending line for this one', () => {
  const s = quiet(), line = overrideLine({ channel: 'feed', percent: 120 });
  const idle = { ...s, base: 'IDLE_UNHOMED' as const, job: null, overrides: { ...s.overrides!, pending: line } };
  const disconnected = reduceOverrides(CONFIG, idle, { type: 'intent', at: 100, request: { intent: 'disconnect' } });
  expect((disconnected.state as OverrideState).overrides).toBeUndefined();
  const waiting = { ...s, expected: [{ token: 'stat', purpose: 'request' as const, late: false }, { token: 'rt', purpose: 'jobRuntime' as const, line: '{"rt":{"job":1}}', late: false }], overrides: { ...s.overrides!, pending: line } };
  expect((reduceOverrides(CONFIG, waiting, noop).state as OverrideState).overrides?.pending).toBeNull();
});

it('keeps the single pending override while its transport write has not completed', () => {
  const s = quiet(), line = overrideLine({ channel: 'feed', percent: 120 });
  const state = { ...s, writing: { token: 'rt', purpose: 'jobRuntime' as const, line, seq: 1 }, overrides: { ...s.overrides!, pending: line } };
  expect((reduceOverrides(CONFIG, state, noop).state as OverrideState).overrides?.pending).toBe(line);
});

// Bench 201, 2026-12-31 (P1-5): two +10% in the same moment counted as one.
const ask = (s: OverrideState, channel: 'feed' | 'spindle', percent: number) => {
  const request = { intent: 'jobRuntime' as const, override: { channel, percent } };
  return reduceOverrides(CONFIG, s, { type: 'intent', request, at: 100 });
};
const answer = (s: OverrideState, status: number) => {
  const line = s.overrides!.pending!;
  const waiting = { ...s, queue: [], writing: null, expected: [{ token: 'rt', purpose: 'jobRuntime' as const, line, late: false }] };
  return reduceOverrides(CONFIG, waiting, { type: 'inbound', epoch: 1, at: 110, event: classifyLine(JSON.stringify({ r: { rt: {} }, f: [3, status, 8] })) });
};
it('a press while another is in flight is sent after its answer, the newest value per control', () => {
  let s = ask(quiet(), 'feed', 110).state as OverrideState;
  for (const [channel, percent] of [['feed', 120], ['spindle', 90], ['feed', 130]] as const) {
    const r = ask(s, channel, percent);
    expect(r.effects).toEqual([expect.objectContaining({ kind: 'decision', decision: { allowed: true } })]);
    s = r.state as OverrideState;
  }
  expect(s.overrides?.pending).toBe(overrideLine({ channel: 'feed', percent: 110 }));
  s = answer(s, 0).state as OverrideState;
  expect(s.overrides).toMatchObject({ pending: overrideLine({ channel: 'feed', percent: 130 }), next: { spindle: 90 } });
  s = answer(s, 0).state as OverrideState;
  expect(s.overrides).toMatchObject({ pending: overrideLine({ channel: 'spindle', percent: 90 }), next: undefined });
  s = answer(s, 0).state as OverrideState;
  expect(s.overrides).toMatchObject({ pending: null, error: null });
});

it.each(['refused', 'stopping'])('drops a waiting press when the answer is a refusal or the job is ending (%s)', why => {
  const waiting = ask(ask(quiet(), 'feed', 110).state as OverrideState, 'feed', 120).state as OverrideState;
  const s = why === 'stopping' ? { ...waiting, job: { ...waiting.job!, stopping: true } } : waiting;
  const after = answer(s, why === 'refused' ? 110 : 0).state as OverrideState;
  expect(after.overrides).toMatchObject({ pending: null, next: undefined });
});

it('does not inject background override reads into an operator action or poll an already refreshed idle board', () => {
  const s = overrideState();
  const idle = { ...s, job: null, base: 'IDLE_UNHOMED' as const, overrides: { ...s.overrides!, nextRead: 0 } };
  expect((reduceOverrides(CONFIG, idle, noop).state as OverrideState).overrides?.nextRead).toBe(0);
  const action = reduceOverrides(CONFIG, { ...s, overrides: { ...s.overrides!, nextRead: 0 } }, { type: 'intent', request: { intent: 'feedhold' }, at: 100 });
  expect(action.effects.some(e => e.kind === 'writeLine' && e.token === 'mfo')).toBe(false);
});


it('legacy runtime replies without an override line keep their existing handling', () => {
  const s = quiet();
  for (const line of [undefined, '{"rt":{"job":1}}']) {
    const state = { ...s, job: null, writing: { token: 'rt', purpose: 'jobRuntime' as const, ...(line === undefined ? {} : { line }), seq: 1 } };
    const result = reduceOverrides(CONFIG, state, { type: 'inbound', epoch: 1, at: 100, event: classifyLine('{"r":{"rt":{}},"f":[3,0,8]}') });
    expect(result.state.expected).toEqual([]);
  }
});
it('waits for a post-write mfo even when an earlier read answers during a tool change', () => {
  const { line, change, late, due, fresh } = feedAtToolChange();
  expect(line).toBe(overrideLine({ channel: 'feed', percent: 150 }));
  expect(overrideView(change)).toMatchObject({ busy: true, standing: { feed: null } });
  const queue = Array.from({ length: 21 }, () => ({ token: 'sr', purpose: 'request' as const }));
  const crowded = reduceOverrides(CONFIG, { ...change, expected: [], queue,
    live: { ...change.live, lastRxAt: 115 } }, noop).state as OverrideState;
  expect(overrideView(crowded)?.busy).toBe(true);
  expect(crowded.queue.some(e => e.token === 'mfo')).toBe(false);
  expect(late.values.mfo?.at).toBe(120);
  expect(overrideView(late)).toMatchObject({ busy: true, standing: { feed: null } });
  expect(due.writing?.token).toBe('mfo');
  expect(overrideView(fresh)).toMatchObject({ busy: false, standing: { feed: 150 } });
  const sameTime = { ...fresh, values: { ...fresh.values, mfo: { ...fresh.values.mfo!, at: 110 } } };
  expect(overrideView(sameTime)?.busy).toBe(true);
  const failed = { ...fresh, values: { ...fresh.values, mfo: { ...fresh.values.mfo!, status: 110 } } };
  expect(overrideView(failed)?.busy).toBe(true);
});
