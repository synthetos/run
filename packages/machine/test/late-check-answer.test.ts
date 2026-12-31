/**
 * The board's answer to the bare `S` of the bootloader check, late behind the lines of a job that was cut off
 * (bench 201, 2026-12-31: 12.1 to 12.2 s after ESC; SAFETY 3, FAULT triggers; H92).
 */
import { expect, it } from 'vitest';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import { harness } from './sessionHarness.ts';
import { EN_APPROVED, answers, motionLines, num } from './motionHarness.ts';
import { Driver, EN_BOOT_BANNER, EN_READY_BANNER, SIM_INFO } from './sessionDriver.ts';
import { MachineSession } from '../src/index.ts';
import { PORT, SimTransport, simSource } from './simTransport.ts';

/** The board's bytes on the bench. */
const LATE = '{"r":{},"f":[3,102,10]}';
const LATE_N = '{"r":{"n":22},"f":[3,102,10]}';
const MOVING = answers({ stat: num('stat', 5), vel: num('vel', 291.12), qr: num('qr', 17) });
const HELD = answers({ stat: num('stat', 6), hold: num('hold', 6), qr: num('qr', 17) });

/** Opened after a check that ended without the answer (`owed`), or with it. */
function opened(owed = true): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.intent({ intent: 'connect', port: PORT, expectedDeviceId: null });
  d.feed({ type: 'transportAcquired', epoch: d.state.epoch });
  d.feed({ type: 'opened', epoch: d.state.epoch, info: SIM_INFO, ...(owed ? { checkAnswerOwed: true } : {}) });
  return d;
}

/** Connected to a board that still runs the lines of the job that was cut off: only reads were written. */
function moving(owed = true): Driver {
  const d = opened(owed);
  d.answer(MOVING);
  expect(d.state.fault).toBeNull();
  return d;
}

const cause = (d: Driver): string | undefined => d.state.fault?.cause;

/** Every read of a connection to a board that still moves. */
const STEPS: readonly string[] = (() => {
  const steps: string[] = [];
  opened().answer(MOVING, token => { steps.push(token); return false; });
  return steps;
})();

it('covers the identification and the state read', () => {
  expect(STEPS).toEqual(expect.arrayContaining(['sr', 'fb', 'fv', 'id', 'hv', 'stat', 'hold', 'vel', 'qr']));
});

it.each([['without n', LATE], ['with n', LATE_N]])('the late answer %s is logged and dropped once; the second one is a fault', (_, line) => {
  const d = moving();
  d.line(line);
  expect(d.state.fault).toBeNull();
  expect(d.last).toContainEqual({ kind: 'log', text: `the late answer to the S of the bootloader check, dropped: ${line}` });
  d.line(line);
  expect(cause(d)).toBe('unexpectedResponse');
});

it.each([...new Set(STEPS)])('while %s is asked it is dropped, and the question still waits for its own answer', token => {
  const d = opened();
  d.answer(MOVING, asked => asked === token);
  const { base, expected, writing } = d.state;
  d.line(LATE);
  expect(d.state).toMatchObject({ base, expected, writing, fault: null });
  d.written();
  d.line(MOVING[token] as string);
  d.answer(MOVING);
  expect(d.state.fault).toBeNull();
  expect(d.state.identity).toMatchObject({ fb: 450.01, id: 'EN-1' });
});

it.each([
  ['another error status', '{"r":{},"f":[3,103,10]}'],
  ['status 0', '{"r":{},"f":[3,0,10]}'],
  ['another key', '{"r":{"gc":"S"},"f":[3,102,10]}'],
  ['n and another key', '{"r":{"n":22,"gc":"S"},"f":[3,102,10]}'],
  ['a tid', '{"r":{},"tid":5,"f":[3,102,10]}'],
])('%s stays unexpected', (_, line) => {
  const d = moving();
  d.line(line);
  expect(cause(d)).toBe('unexpectedResponse');
});

it('when the check had its answer, the same line is a fault', () => {
  const d = moving(false);
  d.line(LATE);
  expect(cause(d)).toBe('unexpectedResponse');
});

it('it does not pass to the next connection', () => {
  const d = moving();
  d.intent({ intent: 'disconnect' });
  expect(d.state.base).toBe('NOT_CONNECTED');
  d.open();
  d.answer(MOVING);
  d.line(LATE);
  expect(cause(d)).toBe('unexpectedResponse');
});

it.each([['ready', EN_READY_BANNER], ['boot', EN_BOOT_BANNER]])('a firmware banner (%s) ends it', (_, banner) => {
  const d = opened();
  expect(d.state.checkAnswerOwed).toBe(true);
  d.line(banner);
  expect(d.state.checkAnswerOwed).toBe(false);
});

it('a feedhold does not end it; the % after it does', () => {
  const d = moving();
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  expect(d.realtime()).toEqual([0x21]);
  expect(d.state.checkAnswerOwed).toBe(true);
  d.line(LATE_N);
  expect(d.state.fault).toBeNull();

  const e = moving();
  e.intent({ intent: 'stopJob' });
  e.answer(HELD, token => token === 'stat' && e.state.motion?.phase === 'flush');
  expect(e.realtime()).toEqual([0x21, 0x25]);
  expect(e.state.checkAnswerOwed).toBe(false);
});

it('an ENQ is not a read: it ends it', () => {
  const d = moving();
  expect(d.intent({ intent: 'enq' }).allowed).toBe(true);
  d.line(LATE);
  expect(cause(d)).toBe('unexpectedResponse');
});

it('a line that is not a read ends it, on a board at rest', () => {
  const d = opened();
  d.answer(answers());
  d.intent({ intent: 'stopJob' });
  d.answer(answers());
  expect(motionLines(d).length).toBeGreaterThan(0);
  expect(d.state.checkAnswerOwed).toBe(false);
});

it('at rest, the report configuration (an intent, no motion line) ends it: a later late answer is a fault', () => {
  const d = opened();
  const owed: (boolean | undefined)[] = [];
  const configures = () => d.last.some(e => e.kind === 'writeLine' && e.intent === 'configureReports');
  d.answer(answers(), () => {
    if (!configures()) owed.push(d.state.checkAnswerOwed);
    return configures();
  });
  expect(configures()).toBe(true);
  expect(new Set(owed)).toEqual(new Set([true]));
  expect(d.state.checkAnswerOwed).toBe(false);
  d.answer(answers());
  expect(motionLines(d)).toEqual([]);
  expect(d.realtime()).toEqual([]);
  expect(d.state.fault).toBeNull();
  d.line(LATE);
  expect(cause(d)).toBe('unexpectedResponse');
});

it.each([true, false])('the session takes it from the port it opens (%s)', async owed => {
  const h = harness('en');
  const session = new MachineSession({ clock: h.clock, source: simSource(() => Object.assign(new SimTransport(h.endpoint), { checkAnswerOwed: owed })) });
  void session.connect(PORT);
  await h.run(1);
  expect(session.state.checkAnswerOwed).toBe(owed);
  void session.disconnect();
  await h.run(3000);
});
