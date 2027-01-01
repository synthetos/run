import { classifyLine, TINYG_EN } from '@synthetos/protocol';
import { initialState, DEFAULT_TIMINGS, type JobState } from '../src/index.ts';
import { reduceOverrides } from '../src/session/overrides/reducer.ts';
import { OVERRIDE_TOKENS, type OverrideState } from '../src/session/overrides/model.ts';
import { EN_APPROVED, JOBS_RELEASE } from './jobHarness.ts';
export const CONFIG = { release: JOBS_RELEASE, manifest: EN_APPROVED, timings: DEFAULT_TIMINGS };
export function overrideState(): OverrideState {
  const initial = initialState();
  return {
    ...initial, base: 'RUNNING', epoch: 1, dialect: TINYG_EN,
    identity: { id: 'test', hv: 8, fb: 450.06 }, classification: { mode: 'full', dialectId: 'tinyg-en' } as OverrideState['classification'],
    footerRev: 3, rxm: { ...initial.rxm, current: 1 }, live: { ...initial.live, stat: 5, lastRxAt: 100 },
    values: Object.fromEntries(OVERRIDE_TOKENS.map(key => [key, { value: key.endsWith('cp') ? 0 : 1, status: 0, at: 100 }])),
    job: { id: 1, phase: 'running', stopping: false, free: 8, next: 0, lines: [], events: [], feedLimit: null } as unknown as JobState,
    overrides: { epoch: 1, since: 0, nextRead: 1000, pending: null, error: null },
  };
}
// Exercise the ordering independently of how quickly the simulated board reaches M6.
export function feedAtToolChange() {
  const request = { intent: 'jobRuntime' as const, override: { channel: 'feed', percent: 150 } };
  const sent = reduceOverrides(CONFIG, overrideState(), { type: 'intent', request, at: 100 }).state as OverrideState;
  const reply = (state: OverrideState, at: number, r: object) => reduceOverrides(CONFIG, state, {
    type: 'inbound', epoch: 1, at, event: classifyLine(JSON.stringify({ r, f: [3, 0, 8] })),
  }).state as OverrideState;
  const line = sent.overrides!.pending!;
  const old = { token: 'mfo', purpose: 'request' as const, late: false };
  const expected = [{ token: 'rt', purpose: 'jobRuntime' as const, line, late: false }, old];
  const ack = reply({ ...sent, queue: [], writing: null, expected }, 110, { rt: {} });
  const change: OverrideState = { ...ack, base: 'PROGRAM_PAUSED', job: { ...ack.job!, phase: 'toolChange' } };
  const late = reply(change, 120, { mfo: 1 });
  const due = reduceOverrides(CONFIG, { ...late, queue: [], writing: null, expected: [],
    live: { ...late.live, lastRxAt: 1200 } }, { type: 'lineModeMemory', epoch: -1, remembered: null }).state as OverrideState;
  return { line, change, late, due, fresh: reply(due, 1210, { mfo: 1.5 }) };
}
