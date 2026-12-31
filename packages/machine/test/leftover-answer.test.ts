/** Answers to a job that was cut off arrive on the next connection (bench 201, 2026-12-31; SAFETY 3, FAULT triggers). */
import { expect, it } from 'vitest';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import { jobHarness, jobLines, runUntil, start } from './jobHarness.ts';
import { EN_APPROVED, answers, connected, motionLines, num } from './motionHarness.ts';
import { Driver } from './sessionDriver.ts';

const LEFTOVER = '{"r":{"n":22},"f":[3,0,9]}';

function identifying(until: string): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open();
  d.answer(answers(), token => token === until);
  return d;
}

/** Every question of a connection, in order: the first is `{sr:null}`, before the version is known. */
const STEPS: readonly string[] = (() => {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  const steps: string[] = [];
  d.open();
  d.answer(answers(), token => {
    if (d.state.base === 'IDENTIFYING' || d.state.base === 'READING') steps.push(token);
    return false;
  });
  return steps;
})();

it('covers the identification and the state read', () => {
  expect(new Set(STEPS).size).toBe(STEPS.length);
  expect(STEPS).toEqual(expect.arrayContaining(['sr', 'fb', 'fv', 'id', 'hv', 'stat', 'hold', 'vel', 'qr']));
});

// Bench 201, 2026-12-31, run 4: the leftover came before the version was read, and Stop job then sent only `!`.
it.each(STEPS)('a leftover and a Stop job while %s is asked: the board is read, then the stop ends the moves', token => {
  const held = answers({ stat: num('stat', 6), hold: num('hold', 6), qr: num('qr', 17) });
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open();
  d.answer(held, asked => asked === token);
  d.line(LEFTOVER);
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  d.line(LEFTOVER);
  d.answer(held, asked => asked === 'stat' && d.state.motion?.phase === 'flush');
  d.answer(answers());
  expect(d.state.fault).toBeNull();
  expect(d.state.identity).toMatchObject({ fb: 450.01, id: 'EN-1' });
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
});

it.each(STEPS)('a leftover while %s is asked is dropped, and the question still waits for its own answer', token => {
  const d = identifying(token);
  const { base, expected, writing } = d.state;
  d.line(LEFTOVER);
  d.line(LEFTOVER);
  expect(d.state.overlays).toEqual([]);
  expect(d.state).toMatchObject({ base, expected, writing, fault: null });
  expect(d.last).toEqual([{ kind: 'log', text: `an answer to a job that was cut off, dropped: ${LEFTOVER}` }]);
  d.answer(answers());
  expect(d.state.base).toBe('IDLE_UNHOMED');
  expect(d.state.overlays).toEqual([]);
});

it('a leftover is not the answer to a line of the stop, and does not end it', () => {
  const held = answers({ stat: num('stat', 6), hold: num('hold', 6), qr: num('qr', 17) });
  const d = connected(held);
  d.intent({ intent: 'stopJob' });
  d.answer(held, token => token === 'stat' && d.state.motion?.phase === 'flush');
  d.answer(answers(), token => token === 'gc');
  d.line(LEFTOVER);
  expect(d.state.fault).toBeNull();
  expect(motionLines(d)).toEqual(['M5']);
  d.answer(answers());
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
});

it.each([
  ['an error status', '{"r":{"n":22},"f":[3,108,9]}'],
  ['an echo of the line', '{"r":{"gc":"N22 G1 X1","n":22},"f":[3,0,9]}'],
  ['an empty answer', '{"r":{},"f":[3,0,9]}'],
  ['a tid', '{"r":{"n":22},"tid":5,"f":[3,0,9]}'],
])('%s stays unexpected', (_, line) => {
  const d = connected();
  d.line(line);
  expect(d.state.fault?.cause).toBe('unexpectedResponse');
});

it('once this connection has sent a job line, the same answer is one of its own or a fault', async () => {
  const h = await jobHarness();
  await start(h, 'G21 G90\nG1 X1 F600\nM30');
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done')).toBe(true);
  expect(jobLines(h).length).toBeGreaterThan(0);
  expect(h.session.state.jobLineSent).toBe(true);
  const d = connected();
  d.state = { ...d.state, jobLineSent: true };
  d.line(LEFTOVER);
  expect(d.state.fault?.cause).toBe('unexpectedResponse');
});
