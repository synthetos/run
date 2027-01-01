/**
 * The "Machine message" window names the danger itself (W-2): while Run has no answer that the spindle and coolant are
 * off, it says that they may still be on, before what went wrong. Once a stop has turned them off it no longer does.
 */
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { w12 } from '@synthetos/safety';
import { describe, expect, it } from 'vitest';
import { jobHarness, runUntil, start, zigzag } from '../../../packages/machine/test/jobHarness.ts';
import type { Harness } from '../../../packages/machine/test/sessionHarness.ts';
import { eventNotice, noticeKey, shownNotice, UNEXPECTED_REPLY } from '../src/report/notice.ts';
import { connectedStatus } from '../src/workspace/stripState.ts';

const MAY_BE_ON = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";
const UNANSWERED = 'The machine did not answer a command.';
const TOOL_CHANGE = ['G21 G90', 'M3 S1000', 'G1 X2 F600', 'T1 M6', 'G1 X0', 'M5', 'M30'].join('\n');

/** The board never gets the next `times` lines `line`. */
function lose(h: Harness, line: string, times = 1): void {
  let left = times;
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => { if (new TextDecoder().decode(bytes).trim() !== line || left-- <= 0) send(bytes); };
}

const shown = (h: Harness) => { const n = eventNotice(h.session.snapshot as never); return n && `${n.title} ${n.detail}`; };

async function stop(h: Harness): Promise<void> {
  expect(h.session.stopJob()).toEqual({ allowed: true });
  await h.run(8000);
}

async function running(): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  await start(h, zigzag(200));
  await h.run(500);
  return h;
}

it.each(['M5', 'M9'])('Stop job whose %s gets no answer: the window says it until a stop has turned them off', async (line) => {
  const h = await running();
  lose(h, line);
  await stop(h);
  expect(shown(h)).toBe(`Fault. ${MAY_BE_ON} ${UNANSWERED} Press Stop job, then acknowledge the fault.`);
  await stop(h);
  expect(shown(h)).toBe(`Fault. ${UNANSWERED} Acknowledge the fault.`);
});

it('a second stop that fails as well: it still says so', async () => {
  const h = await running();
  lose(h, 'M5', 2);
  await stop(h);
  await stop(h);
  expect(shown(h)).toContain(`Fault. ${MAY_BE_ON} `);
});

it('Stop job and then Spindle off both lose their M5: it says so all through the next stop, until the M5 is taken (MW-1)', async () => {
  const h = await running();
  lose(h, 'M5', 2);
  await stop(h);
  h.session.request({ intent: 'spindleOffNow' });
  await h.run(3000);
  let taken = false;
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => { taken ||= new TextDecoder().decode(bytes).trim() === 'M5'; send(bytes); };
  expect(h.session.stopJob()).toEqual({ allowed: true });
  for (let ms = 0; ms < 8000 && !taken; ms += 20) {
    // Until the machine is seen at rest the strongest words stand there alone.
    if (shown(h) !== `Fault. ${w12()}`) expect(shown(h), `${String(ms)} ms after the press`).toContain(MAY_BE_ON);
    await h.run(20);
  }
  expect(taken).toBe(true);
  await h.run(3000);
  expect(shown(h)).not.toContain(MAY_BE_ON);
});

it('only the M9 of the stop is missing: Spindle off for the coolant alone settles it (MW-2)', async () => {
  const h = await running();
  lose(h, 'M9');
  await stop(h);
  expect(shown(h)).toContain(MAY_BE_ON);
  h.session.request({ intent: 'spindleOffNow', outputs: 'coolant' });
  await h.run(3000);
  expect(shown(h)).not.toContain(MAY_BE_ON);
});

it('only the G90 of the stop unanswered: the outputs are off, and the window does not say otherwise', async () => {
  const h = await running();
  lose(h, 'G90');
  await stop(h);
  expect(shown(h)).toBe(`Fault. ${UNANSWERED} Press Stop job, then acknowledge the fault.`);
});

/** These miss an off line without a fault, so there is no window yet. It is what a later fault's window would say. */
describe('without a fault of its own', () => {
  const mayBeOn = (h: Harness) => h.session.snapshot.outputsMayBeOn;
  async function off(h: Harness, outputs?: 'spindle' | 'coolant'): Promise<void> {
    expect(h.session.request({ intent: 'spindleOffNow', ...(outputs && { outputs }) })).toEqual({ allowed: true });
    await h.run(3000);
  }

  it.each([['M5', 'coolant', 'spindle'], ['M9', 'spindle', 'coolant']] as const)('Spindle off whose %s gets no answer, until that one is taken too', async (line, other, same) => {
    const h = await jobHarness({ rxm: 1 });
    lose(h, line);
    await off(h);
    expect(shown(h)).toBeNull();
    expect(mayBeOn(h)).toBe(MAY_BE_ON);
    await off(h, other);
    expect(mayBeOn(h)).toBe(MAY_BE_ON);
    await off(h, same);
    expect(mayBeOn(h)).toBeUndefined();
  });

  it('a job that ran to its end turned them off itself', async () => {
    const h = await jobHarness({ rxm: 1 });
    lose(h, 'M9');
    await off(h);
    expect(mayBeOn(h)).toBe(MAY_BE_ON);
    await start(h, 'G21 G90\nM3 S1000\nG1 X1 F600\nM5\nM30');
    expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done', 20_000)).toBe(true);
    expect(mayBeOn(h)).toBeUndefined();
  });

  it.each(['M5', 'M9'])('a stop whose %s is refused, until Spindle off is taken', async (line) => {
    const h = await running();
    (h.device as TinyGEdgeNextModel).injectRefusal(new RegExp(`^${line}$`), 100, 1);
    await stop(h);
    expect(mayBeOn(h)).toBe(MAY_BE_ON);
    await off(h);
    expect(mayBeOn(h)).toBeUndefined();
  });

  it.each(['M5', 'M9'])('a tool change whose %s gets no answer, until Spindle off is taken', async (line) => {
    const h = await jobHarness({ rxm: 1 });
    lose(h, line);
    await start(h, TOOL_CHANGE);
    expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'failed', 20_000)).toBe(true);
    expect(mayBeOn(h)).toBe(MAY_BE_ON);
    await off(h);
    expect(mayBeOn(h)).toBeUndefined();
  });
});

/** The line at the top, which is all there is once "Don't show this again" is saved. */
describe('the line at the top', () => {
  const line = (h: Harness) => connectedStatus({ message: { snapshot: h.session.snapshot } } as never, h.session.snapshot as never, { connected: true, name: '', readouts: [], spindleOn: false } as never);
  const hidden = (h: Harness) => shownNotice(eventNotice(h.session.snapshot as never), { seen: null, hidden: ['fault'] });

  it('says it all the time while the board owes the M5, with the window hidden for good (MW-4)', async () => {
    const h = await running();
    lose(h, 'M5', 2);
    await stop(h);
    expect(hidden(h)).toBeNull();
    expect(line(h)).toMatchObject({ title: 'Fault', text: MAY_BE_ON, stopPriority: true });
    h.session.request({ intent: 'spindleOffNow' });
    await h.run(3000);
    let taken = false;
    const send = h.endpoint.hostWrite.bind(h.endpoint);
    h.endpoint.hostWrite = (bytes) => { taken ||= new TextDecoder().decode(bytes).trim() === 'M5'; send(bytes); };
    expect(h.session.stopJob()).toEqual({ allowed: true });
    for (let ms = 0; ms < 8000 && !taken; ms += 20) {
      if (line(h).text !== w12()) expect(line(h).text, `${String(ms)} ms after the press`).toBe(MAY_BE_ON);
      await h.run(20);
    }
    expect(taken).toBe(true);
    await h.run(3000);
    expect(line(h).text).not.toContain(MAY_BE_ON);
  });

  it('at rest without a fault: a jog does not clear it, and the M5 does (MW-5)', async () => {
    const h = await jobHarness({ rxm: 1 });
    lose(h, 'M5');
    h.session.request({ intent: 'spindleOffNow' });
    await h.run(3000);
    expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 })).toEqual({ allowed: true });
    await h.run(3000);
    expect(line(h).text).toBe(MAY_BE_ON);
    h.session.request({ intent: 'spindleOffNow', outputs: 'spindle' });
    await h.run(3000);
    expect(line(h).text ?? '').not.toContain(MAY_BE_ON);
  });

  it.each([
    ['between two moves', 'running', {}, 'Running'],
    ['in a dwell', 'running', { machineClass: 'running', vel: 0 }, 'Running'],
    ['in a move', 'running', { machineClass: 'running', vel: 600 }, 'Moving'],
    ['held before its first line', 'paused', {}, 'Paused'],
    ['held in a move', 'running', { machineClass: 'held' }, 'Paused'],
  ])('a job %s: said while it is owed, and not otherwise (MW-6)', (_name, phase, live, title) => {
    const at = (owed: object) => {
      const s = { base: 'IDLE_HOMED', overlays: [], live, notices: {}, motion: null, job: { phase, startedAt: 1, endedAt: null }, ...owed };
      return connectedStatus({ message: { snapshot: s } } as never, s as never, { connected: true, name: '', readouts: [], spindleOn: false } as never);
    };
    expect(at({ outputsMayBeOn: MAY_BE_ON })).toMatchObject({ title, text: MAY_BE_ON });
    expect(at({})).toMatchObject({ title, text: null });
  });
});

/** An M5 or M9 lost without a fault, both outputs on, and then a job: only the job's own word for that output settles it. */
describe('a job after a lost off line (MW-6)', () => {
  const END = ['G1 X5 F600', 'G1 X1'];
  const status = (h: Harness) => connectedStatus({ message: { snapshot: h.session.snapshot } } as never, h.session.snapshot as never, { connected: true, name: '', readouts: [], spindleOn: false } as never);
  async function owing(lost: 'M5' | 'M9'): Promise<Harness> {
    const h = await jobHarness({ rxm: 1 });
    expect(h.session.request({ intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 1000 })).toEqual({ allowed: true });
    await h.run(1000);
    expect(h.session.request({ intent: 'spindleOn', output: 'flood' })).toEqual({ allowed: true });
    await h.run(1000);
    lose(h, lost);
    expect(h.session.request({ intent: 'spindleOffNow', outputs: lost === 'M5' ? 'spindle' : 'coolant' })).toEqual({ allowed: true });
    await h.run(3000);
    expect(status(h).text).toBe(MAY_BE_ON);
    return h;
  }
  const phase = (h: Harness, ...any: string[]) => runUntil(h, () => any.includes(h.session.snapshot.job?.phase ?? ''), 20_000);

  it.each([
    ['M5', ['M8'], true], ['M5', ['M9'], true], ['M5', ['M3 S1000'], false], ['M5', ['M5'], false], ['M5', ['G4 P0.1'], true],
    ['M9', ['M3 S1000'], true], ['M9', ['M5'], true], ['M9', ['M8'], false], ['M9', ['M9'], false], ['M9', ['G4 P0.1'], true],
  ] as const)('%s lost, the file says %j and stops at M0: still said %s', async (lost, words, said) => {
    const h = await owing(lost);
    await start(h, ['G21 G90', ...words, ...END, 'M0', 'G1 X3', 'M30'].join('\n'));
    expect(await phase(h, 'programStop')).toBe(true);
    await h.run(500);
    expect(status(h).text === MAY_BE_ON).toBe(said);
    expect(await h.session.resumeChecked({ intent: 'resume' })).toEqual({ allowed: true });
    expect(await phase(h, 'done')).toBe(true);
    // The board turns both off at M30.
    expect(h.session.snapshot.outputsMayBeOn).toBeUndefined();
  });

  it.each([
    ['M5', [], 'Job finished.', true],
    ['M9', [], 'Job finished.', true],
    ['M9', ['M3 S1000', ...END, 'M5'], 'Job finished: spindle off (commanded).', true],
    ['M5', ['M3 S1000', ...END, 'M5'], 'Job finished: spindle off (commanded).', false],
    ['M5', ['M8', ...END, 'M9'], 'Job finished: coolant off (commanded).', true],
    ['M9', ['M3 S1000', 'M8', ...END, 'M5', 'M9'], 'Job finished: spindle and coolant commanded off.', false],
    ['M9', ['M2'], 'Job finished: spindle and coolant commanded off.', false],
  ] as const)('%s lost, a file without M30 that says %j: the card says "%s"', async (lost, words, message, said) => {
    const h = await owing(lost);
    await start(h, ['G21 G90', ...END, ...words].join('\n'));
    expect(await phase(h, 'done')).toBe(true);
    expect(h.session.snapshot.job?.message).toBe(message);
    await h.run(500);
    expect(h.session.snapshot.outputsMayBeOn).toBe(said ? MAY_BE_ON : undefined);
  });

  it('ends with the M3 itself, not with the next stop: a Pause behind it does not say it, one before it does', async () => {
    const long = ['G21 G90', 'G1 X20 F300', 'G1 X1', 'M3 S1000', 'G1 X20', 'G1 X1', 'M30'].join('\n');
    const h = await owing('M5');
    await start(h, long);
    await h.run(1500);
    expect(status(h)).toMatchObject({ title: 'Moving', text: MAY_BE_ON });
    expect(h.session.request({ intent: 'feedhold' })).toEqual({ allowed: true });
    await h.run(1500);
    expect(status(h).text).toBe(MAY_BE_ON);
    expect(await h.session.resumeChecked({ intent: 'resume' })).toEqual({ allowed: true });
    // The check splits the long moves, so the M3 is not the board's line 4.
    const m3 = h.session.state.job!.lines.find((l) => l.body.startsWith('M3'))!.n;
    const at = () => h.session.snapshot.job?.executing?.n ?? 0;
    expect(await runUntil(h, () => at() === m3 - 1, 20_000)).toBe(true);
    expect(h.session.state.job!.acked).toBeGreaterThan(m3);
    expect(status(h).text).toBe(MAY_BE_ON);
    expect(await runUntil(h, () => at() > m3, 20_000)).toBe(true);
    expect(h.session.request({ intent: 'feedhold' })).toEqual({ allowed: true });
    await h.run(1500);
    expect(status(h).text).not.toBe(MAY_BE_ON);
  });
});

describe('the window after OK and after "Don\'t show this again"', () => {
  const fault = (mayBeOn: boolean) => eventNotice({ base: 'CONNECTED_UNKNOWN', overlays: ['FAULT'], live: {}, fault: { cause: 'stopNotConfirmed', kind: 'integrity', detail: 'x', at: 1 }, ...(mayBeOn && { outputsMayBeOn: MAY_BE_ON }) } as never);

  it.each([true, false])('a saved choice is respected, also while the spindle may be on (%s)', (mayBeOn) => {
    expect(shownNotice(fault(mayBeOn), { seen: null, hidden: ['fault'] })).toBeNull();
    expect(shownNotice(fault(mayBeOn), { seen: null, hidden: [] })).not.toBeNull();
  });

  it('OK closes it', () => {
    expect(shownNotice(fault(true), { seen: noticeKey(fault(true)), hidden: [] })).toBeNull();
    expect(shownNotice(null, { seen: noticeKey(null), hidden: [] })).toBeNull();
  });
});

it.each([
  ['unexpectedResponse', 'x',`Unexpected response. ${MAY_BE_ON} ${UNEXPECTED_REPLY}`],
  // The strongest words stand alone, as in the strip: they say to use the E-stop already.
  ['stopNotConfirmed', w12(), `Fault. ${w12()}`],
])('another fault while they may be on: %s', (cause, detail, text) => {
  const n = eventNotice({ base: 'CONNECTED_UNKNOWN', overlays: ['FAULT'], live: {}, fault: { cause, kind: 'integrity', detail, at: 1 }, outputsMayBeOn: MAY_BE_ON } as never);
  expect(`${n?.title} ${n?.detail}`).toBe(text);
});
