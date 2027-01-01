/**
 * Spindle off and coolant off are queued as M5 and M9 behind the read on the wire. When the board does not answer that
 * read, they still go out (SAFETY §4.1, normative rule: allowed on a stale link): the press was answered "allowed".
 */
import { expect, it } from 'vitest';
import { jobHarness, runUntil, writes } from './jobHarness.ts';
import { answers, connected,motionLines, req } from './motionHarness.ts';
import type { Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

/** How long a read is waited for (types.ts, readAnswerMs), and a little more. */
const LOST_MS = 2100;
const on = { intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 800 } as const;
const PRESSES = [
  ['Spindle off', { intent: 'spindleOffNow' }, ['M5', 'M9']],
  ['spindle off alone', { intent: 'spindleOffNow', outputs: 'spindle' }, ['M5']],
  ['coolant off', { intent: 'spindleOffNow', outputs: 'coolant' }, ['M9']],
] as const;
const outputs = (h: Harness, from = 0) => writes(h).slice(from).map((w) => w.trim()).filter((w) => /^M\d/.test(w));

/** The board does not get this read, so it never answers it; the read is on the wire when this returns. */
async function lostRead(h: Harness, token = 'sys'): Promise<void> {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => { if (new TextDecoder().decode(bytes).trim() !== `{"${token}":null}`) send(bytes); };
  expect(h.session.read([token])).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.expected.some((e) => e.token === token && !e.late), 1000, 1)).toBe(true);
}

it.each(PRESSES)('%s pressed while a read gets no answer goes out when the read is given up', async (_, press, lines) => {
  const h = await jobHarness();
  await lostRead(h);
  expect(h.session.request(press)).toEqual({ allowed: true });
  expect(outputs(h)).toEqual([]);
  await h.run(LOST_MS);
  expect(outputs(h)).toEqual(lines);
  await h.run(10_000);
  expect(outputs(h)).toEqual(lines);
});

const MAY_BE_ON = { adviseEstop: true, motion: { kind: 'failed', text: "The spindle and coolant may still be on: use your E-stop or the controller's own stop.", outputsPending: true } };

/** The board does not get these lines. */
function losing(h: Harness, lines: readonly string[]): void {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => { if (!lines.includes(new TextDecoder().decode(bytes).trim())) send(bytes); };
}

it.each([
  ['M5', { intent: 'spindleOffNow' }],
  ['M9', { intent: 'spindleOffNow' }],
  ['M5', { intent: 'spindleOffNow', outputs: 'spindle' }],
  ['M9', { intent: 'spindleOffNow', outputs: 'coolant' }],
] as const)('no answer to the %s of an idle press %o: it says that they may still be on', async (line, press) => {
  const h = await jobHarness();
  losing(h, [line]);
  expect(h.session.request(press)).toEqual({ allowed: true });
  await h.run(1900);
  expect(h.session.state.notices).toMatchObject({ adviseEstop: false });
  await h.run(1000);
  expect(h.session.state.notices).toMatchObject(MAY_BE_ON);
  expect(h.session.state).toMatchObject({ base: 'IDLE_UNHOMED', motion: null, fault: null });
});

it('a jog pressed while the M5 of Spindle off is waited for: what may still be turning is said, not how the jog ended', async () => {
  const h = await jobHarness();
  losing(h, ['M5']);
  expect(h.session.spindleOffNow()).toEqual({ allowed: true });
  await h.run(100);
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 })).toEqual({ allowed: true });
  await h.run(LOST_MS);
  expect(h.session.state.notices).toMatchObject(MAY_BE_ON);
});

it('both answered: nothing is said', async () => {
  const h = await jobHarness();
  expect(h.session.spindleOffNow()).toEqual({ allowed: true });
  await h.run(5000);
  expect(h.session.state.notices.motion).toBeUndefined();
  expect(h.session.state.notices.adviseEstop).toBe(false);
});

it('two reads lost in a row: a press during the second goes out too', async () => {
  const h = await jobHarness();
  await lostRead(h, 'sys');
  await h.run(LOST_MS);
  await lostRead(h, 'x');
  expect(h.session.spindleOffNow()).toEqual({ allowed: true });
  await h.run(LOST_MS);
  expect(outputs(h)).toEqual(['M5', 'M9']);
});

it('the M5 itself gets no answer: the M9 still goes out', () => {
  const d = connected();
  const from = d.effects.length;
  expect(req(d, { intent: 'spindleOffNow' })).toEqual({ allowed: true });
  d.written();
  expect(motionLines(d, from)).toEqual(['M5']);
  d.fire('answer');
  // Two polls first: they show that the answer to M5 is lost, so that the next one is that of M9.
  expect(d.answer(answers(), (token) => token === 'gc')).toEqual(['stat', 'hold', 'vel', 'qr', 'stat', 'hold', 'vel', 'qr']);
  expect(motionLines(d, from)).toEqual(['M5', 'M9']);
});

it.each(['lost', 'closed'])('the port is %s in between: nothing of the press is sent, not on the next connection either', async (how) => {
  const h = await jobHarness();
  await lostRead(h);
  expect(h.session.spindleOffNow()).toEqual({ allowed: true });
  if (how === 'lost') h.transports.at(-1)!.writeError = new Error('unplugged');
  await h.session.disconnect();
  expect(h.session.state.queue).toEqual([]);
  void h.session.connect(PORT);
  await h.run(10_000);
  expect(h.transports.length).toBe(2);
  expect(outputs(h)).toEqual([]);
});

it('a page that waits for the lines to be written hears that they were', async () => {
  const h = await jobHarness();
  await lostRead(h);
  let written: unknown;
  void h.session.stopWritten('spindleOffNow').then((ok) => { written = ok; });
  await h.run(1000);
  expect(written).toBeUndefined();
  await h.run(LOST_MS);
  expect(written).toBe(true);
  expect(outputs(h)).toEqual(['M5', 'M9']);
});

it('Spindle on still waiting before it does not go out; the M5 does', async () => {
  const h = await jobHarness();
  await lostRead(h);
  expect(h.session.request(on)).toEqual({ allowed: true });
  expect(h.session.spindleOffNow()).toEqual({ allowed: true });
  await h.run(10_000);
  expect(outputs(h)).toEqual(['M5', 'M9']);
});

it.each([on, { intent: 'spindleOn', output: 'flood' }] as const)('$output on alone is still dropped with the read', async (press) => {
  const h = await jobHarness();
  await lostRead(h);
  expect(h.session.request(press)).toEqual({ allowed: true });
  await h.run(10_000);
  expect(outputs(h)).toEqual([]);
});
