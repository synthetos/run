/**
 * Stop job always wins at a tool change (SAFETY §4.4, H74): an answer that comes after the press never brings the card
 * back, whichever answer the card or Resume was waiting for. The session runs against the board model.
 */
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { expect, it } from 'vitest';
import { jobHarness, runUntil, start, writes } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const FILE = ['G21 G90', 'M3 S1000', 'G1 X2 F600', 'T1 M6', 'G1 X0', 'M5', 'M30'].join('\n');
const phase = (h: Harness) => h.session.snapshot.job?.phase;
const onWire = (h: Harness, line: string) => h.session.state.expected.some((e) => !e.late && (e.line ?? `{"${e.token}":null}`) === line);

/** The board does not get `line` once. */
function loseOnce(h: Harness, line: string): void {
  let lost = false;
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => {
    if (!lost && new TextDecoder().decode(bytes).trim() === line) lost = true;
    else send(bytes);
  };
}

/** Stop job is pressed; from here on no card, and the job ends as stopped with the spindle off. */
async function stops(h: Harness): Promise<void> {
  const phases = new Set<string | undefined>();
  const from = writes(h).length;
  expect(h.session.request({ intent: 'stopJob' })).toEqual({ allowed: true });
  const before = phase(h);
  expect(await runUntil(h, () => { phases.add(phase(h)); return phase(h) === 'stopped'; }, 15_000)).toBe(true);
  expect([...phases].filter((p) => p !== before)).toEqual(['stopped']);
  expect(h.session.state.motion).toBeNull();
  expect(writes(h).slice(from)).toEqual(expect.arrayContaining(['M5', 'M9']));
  await h.run(5000);
  expect(phase(h)).toBe('stopped');
}

const OWED = ['{"unit":null}', '{"dist":null}', 'M5', 'M9', '{"mpo":null}'];

it.each(OWED)('before the card, with the answer to %s on its way', async (line) => {
  const h = await jobHarness({ rxm: 1 });
  await start(h, FILE);
  expect(await runUntil(h, () => phase(h) === 'outputsOff' && onWire(h, line), 20_000, 1)).toBe(true);
  await stops(h);
});

it('before the card, with the answer to the position read lost', async () => {
  const h = await jobHarness({ rxm: 1 });
  await start(h, FILE);
  expect(await runUntil(h, () => phase(h) === 'outputsOff', 20_000, 1)).toBe(true);
  loseOnce(h, '{"mpo":null}');
  expect(await runUntil(h, () => phase(h) === 'outputsOff' && onWire(h, '{"mpo":null}'), 20_000, 1)).toBe(true);
  await stops(h);
});

// R6 holds after the press too: when the change's own M5 or M9 fails, the job ends with the E-stop advice at once. The
// stop's own M5 and M9 are in tool-change-stop-own.test.ts.
const FAILS = ['M5', 'M9'].flatMap((line) => (['lost', 'refused'] as const).map((how) => [line, how] as const));

it.each(FAILS)("the change's own %s is on its way and then %s: the job ends with the E-stop advice", async (line, how) => {
  const h = await jobHarness({ rxm: 1 });
  await start(h, FILE);
  expect(await runUntil(h, () => phase(h) === 'outputsOff', 20_000, 1)).toBe(true);
  if (how === 'lost') loseOnce(h, line);
  else (h.device as TinyGEdgeNextModel).injectRefusal(new RegExp(`^${line}$`), 100, 1);
  expect(await runUntil(h, () => onWire(h, line), 5000, 1)).toBe(true);
  expect(h.session.request({ intent: 'stopJob' })).toEqual({ allowed: true });
  const phases = new Set<string | undefined>();
  expect(await runUntil(h, () => { phases.add(phase(h)); return phase(h) === 'failed'; }, 2500, 1)).toBe(true);
  const why = how === 'lost' ? `did not answer ${line} in time` : `refused ${line} (status 100)`;
  expect(h.session.state.job?.message).toContain(`the controller ${why}. The spindle and coolant may still be on: use your E-stop`);
  await h.run(10_000);
  expect([...phases, phase(h)]).toEqual(['outputsOff', 'failed', 'failed']);
  expect(h.session.state).toMatchObject({ base: 'IDLE_UNHOMED', motion: null, job: { stopping: false } });
  expect(h.session.state.notices.adviseEstop).toBe(true);
  expect(h.session.state.job?.message).toContain(`the controller ${why}.`);
});

it.each([false, true])('at the card, with the end of a jog asked for (its answer lost: %s)', async (lost) => {
  const h = await jobHarness({ rxm: 1 });
  await start(h, FILE);
  expect(await runUntil(h, () => phase(h) === 'toolChange', 20_000)).toBe(true);
  h.device.setReportSuppression(true);
  if (lost) loseOnce(h, '{"mpo":null}');
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null && onWire(h, '{"mpo":null}'), 10_000, 1)).toBe(true);
  await stops(h);
});
