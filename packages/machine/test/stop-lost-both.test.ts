import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { expect, it } from 'vitest';
import { jobHarness, runUntil, start, writes, zigzag } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const CHANGE = ['G21 G90', 'M3 S1000', 'G1 X2 F600', 'T1 M6', 'G1 X0', 'M5', 'M30'].join('\n');
const MAY_BE_ON = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";
const PLACES = ['at a tool change', 'in a running job'] as const;
const CASES = PLACES.flatMap((place) => ['M5', 'M9'].map((line) => [line, place] as const));

function loseNext(h: Harness, line: string): void {
  let lost = false;
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => {
    if (!lost && new TextDecoder().decode(bytes).trim() === line) lost = true;
    else send(bytes);
  };
}

async function stopWith(place: (typeof PLACES)[number], line: string, fail: (h: Harness) => void): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  await start(h, place === 'at a tool change' ? CHANGE : zigzag(200));
  if (place === 'at a tool change') {
    expect(await runUntil(h, () => h.session.state.job?.phase === 'outputsOff' && h.session.state.queue.some((q) => q.line === line), 20_000, 1)).toBe(true);
  } else await h.run(500);
  fail(h);
  const from = writes(h).length;
  expect(h.session.stopJob()).toEqual({ allowed: true });
  await h.run(15_000);
  expect(writes(h).slice(from)).toEqual(expect.arrayContaining(['M5', 'M9']));
  expect(h.session.state.motion).toBeNull();
  return h;
}

function shown(h: Harness): string {
  const { job, notices, fault } = h.session.state;
  return [job?.message, notices.motion?.text, fault?.detail].join('\n');
}

it.each(CASES)('the %s of a stop is lost %s: the fault stands, and the outputs may be on', async (line, place) => {
  const h = await stopWith(place, line, (x) => loseNext(x, line));
  expect.soft(h.session.state.fault?.cause).toBe('stopNotConfirmed');
  expect.soft(shown(h)).toContain(MAY_BE_ON);
  expect.soft(h.session.state.notices.adviseEstop).toBe(true);
});

it.each(CASES)('the %s of a stop is refused %s: the outputs may be on', async (line, place) => {
  const h = await stopWith(place, line, (x) => (x.device as TinyGEdgeNextModel).injectRefusal(new RegExp(`^${line}$`), 100, 1));
  expect.soft(shown(h)).toContain(MAY_BE_ON);
  expect.soft(h.session.state.notices.adviseEstop).toBe(true);
});
