/** What the board has to answer before a reload's position check may end by itself (SAFETY §4.6 "On load"), on the pure reducer. */
import { expect, it } from 'vitest';
import { Tx } from '../src/session/reducers/transaction.ts';
import { resolveReload } from '../src/session/reducers/reloadCheck.ts';
import type { SessionState } from '../src/index.ts';
import { JOBS_RELEASE } from './jobHarness.ts';
import { Driver, EN_ANSWERS, EN_READY_BANNER, SIM_INFO } from './sessionDriver.ts';
import { EN_APPROVED } from './sessionReducerFixtures.ts';
import { PORT } from './simTransport.ts';

const A = 'EN-1';
type Answers = Readonly<Record<string, string>>;
const answer = (body: string, status = 0): string => `{"r":${body},"f":[3,${status},10]}`;
const hom = (axes: Record<string, unknown>): string => answer(JSON.stringify({ hom: axes }));

/** A page that was reloaded while connected to board A, up to the first line of the probe. */
function reopened(options: ConstructorParameters<typeof Driver>[0] = {}): Driver {
  const d = new Driver({ manifest: EN_APPROVED, release: JOBS_RELEASE, ...options });
  d.intent({ intent: 'connect', port: PORT, expectedDeviceId: null, unknown: true, previousBoards: [A] });
  d.feed({ type: 'transportAcquired', epoch: d.state.epoch });
  d.feed({ type: 'opened', epoch: d.state.epoch, info: SIM_INFO });
  return d;
}

function reloaded(answers: Answers = {}, options?: ConstructorParameters<typeof Driver>[0]): Driver {
  const d = reopened(options);
  d.answer({ ...EN_ANSWERS, ...answers });
  expect(d.state.base).not.toBe('READING');
  return d;
}

const unknown = (d: Driver): boolean => d.state.overlays.includes('UNKNOWN');

it('ends the check when every flag reads 0', () => {
  expect(reloaded().state).toMatchObject({ base: 'IDLE_UNHOMED', overlays: [] });
});

it.each<[string, Answers]>([
  ['home 1 with every hom 0', { home: answer('{"home":1}') }],
  ['the A axis homed', { hom: hom({ x: 0, y: 0, z: 0, a: 1 }) }],
])('keeps the check, on the same board: %s', (_name, answers) => {
  const d = reloaded(answers);
  expect(unknown(d)).toBe(true);
  expect(d.state.notices.reloadBoard).toBe('same');
});

it.each<[string, Answers]>([
  ['home was not answered', { home: answer('{}', 100) }],
  ['hom was not answered', { hom: answer('{}', 100) }],
  ['home without a value', { home: answer('{"home":null}') }],
  ['hom as a number', { hom: answer('{"hom":0}') }],
  ['hom without X', { hom: hom({ y: 0, z: 0, a: 0 }) }],
  ['hom without Y', { hom: hom({ x: 0, z: 0, a: 0 }) }],
  ['hom without Z', { hom: hom({ x: 0, y: 0, a: 0 }) }],
  ['hom with an A that has no value', { hom: hom({ x: 0, y: 0, z: 0, a: null }) }],
])('keeps the check without naming the board: %s', (_name, answers) => {
  const d = reloaded(answers);
  expect(unknown(d)).toBe(true);
  expect(d.state.notices.reloadBoard).toBeUndefined();
});

it.each<[string, Answers, ConstructorParameters<typeof Driver>[0]?]>([
  ['a board that is moving', { stat: answer('{"stat":5}'), vel: answer('{"vel":120}') }],
  ['a board with lines still queued', { qr: answer('{"qr":20}') }],
  ['a board in alarm', { stat: answer('{"stat":2}') }],
  ['a read-only board', {}, { manifest: { ...EN_APPROVED, builds: [] } }],
  ['a board with unknown flow control', { ex: answer('{"ex":7}') }],
  ['a board without an id', { id: answer('{"id":""}') }],
  ['a board that does not answer its id', { id: answer('{}', 100) }],
])('never ends the check on %s, with every flag 0', (_name, answers, options) => {
  expect(unknown(reloaded(answers, options))).toBe(true);
});

/** The end of the first reads with every flag 0. Each guard overlaps another on a real board, so each is held alone here. */
function resolved(patch: Partial<SessionState>, resting = true, capable = true): SessionState {
  const d = reloaded({ home: answer('{"home":1}') });
  const s = d.state;
  const t = new Tx(d.config, { ...s, previousBoards: [A], homingFlags: { home: 0, hom: { x: 0, y: 0, z: 0 } }, ...patch });
  resolveReload(t, resting, capable);
  return t.s;
}

it('holds every guard on its own', () => {
  const { identity, live, rotary: _rotary } = reloaded({ home: answer('{"home":1}') }).state;
  const kept = (s: SessionState): boolean => s.overlays.includes('UNKNOWN');
  expect(kept(resolved({}))).toBe(false);
  expect(kept(resolved({}, false))).toBe(true);
  expect(kept(resolved({}, true, false))).toBe(true);
  expect(kept(resolved({ overlays: ['UNKNOWN', 'READ_ONLY'] }))).toBe(true);
  expect(kept(resolved({ identity: null }))).toBe(true);
  expect(kept(resolved({ identity: { ...identity, id: ' ' } as SessionState['identity'] }))).toBe(true);
  expect(kept(resolved({ previousBoards: [A, ' '] }))).toBe(true);
  expect(kept(resolved({ previousBoards: [] }))).toBe(true);
  expect(kept(resolved({ live: { ...live, interruptedJob: true } }))).toBe(true);
  expect(kept(resolved({ live: { ...live, interruptedHome: ['x'] } }))).toBe(true);
});

it('a settled marker of another board ends the check under the same guards, homed or not', () => {
  const homed = { previousBoards: ['EN-2'], settledBoards: [['EN-2', A]] as const, homingFlags: { home: 1, hom: { x: 1, y: 1, z: 1 } } };
  const kept = (patch: Partial<SessionState>, resting = true, capable = true): boolean =>
    resolved({ ...homed, ...patch }, resting, capable).overlays.includes('UNKNOWN');
  expect(kept({})).toBe(false);
  expect(kept({}, false)).toBe(true);
  expect(kept({}, true, false)).toBe(true);
  expect(kept({ overlays: ['STALE', 'UNKNOWN'] })).toBe(true);
  expect(kept({ overlays: ['UNKNOWN', 'ORPHANED_MOTION'] })).toBe(true);
  expect(kept({ identity: null })).toBe(true);
  expect(kept({ homingFlags: { home: 1, hom: { x: 1, y: 1 } } })).toBe(true);
  expect(resolved(homed).settledBoards).toBeUndefined();
});

it('a rotary profile needs an A flag as well', () => {
  const rotary = { epoch: 1, board: A, sequence: 1 };
  const flags = (a?: number) => ({ home: 0, hom: { x: 0, y: 0, z: 0, ...(a === undefined ? {} : { a }) } });
  const kept = (a?: number): boolean => resolved({ rotary, homingFlags: flags(a) }).overlays.includes('UNKNOWN');
  expect([kept(), kept(1), kept(0)]).toEqual([true, true, false]);
});

it('a reset during the probe keeps its own check, whatever the board reads afterwards', () => {
  const d = reopened();
  d.answer(EN_ANSWERS, (t) => t === 'fv');
  d.line('{"sr":{"vel":120.5,"posx":3}}');
  d.written();
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  d.line(EN_READY_BANNER);
  d.fire('settle');
  d.answer(EN_ANSWERS);
  expect(d.state).toMatchObject({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], classification: { mode: 'full' }, live: { stat: 1, vel: 0 } });
});

it('a reset after the board was identified takes the decision away from the reload', () => {
  const d = reopened();
  d.answer(EN_ANSWERS, (t) => t === 'stat');
  expect(d.state.previousBoards).toEqual([A]);
  d.line(EN_READY_BANNER);
  expect(d.state.overlays).toEqual(expect.arrayContaining(['FAULT', 'UNKNOWN']));
  expect(d.state.previousBoards).toBeUndefined();
});

it('an acknowledged fault keeps its own check, whatever the board reads afterwards', () => {
  const d = reopened();
  d.answer(EN_ANSWERS, (t) => t === 'stat');
  d.feed({ type: 'writeFailed', epoch: d.state.epoch, at: 1, detail: 'x' });
  expect(d.state.previousBoards).toEqual([A]);
  expect(d.intent({ intent: 'ackFault' })).toEqual({ allowed: true });
  d.answer(EN_ANSWERS);
  d.fire('verify');
  d.answer(EN_ANSWERS);
  expect(d.state).toMatchObject({ fault: null, base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'] });
});
