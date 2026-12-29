import { expect, it } from 'vitest';
import { droView } from '../src/index.ts';
import { jobLines, runUntil, start, writes } from './jobHarness.ts';
import { passTouch, probeHarness, startProbe, untilResult } from './probeHarness.ts';
import type { Harness } from './sessionHarness.ts';

const get = '{"mpo":null}';
const go = { intent: 'goToZero', axes: ['x'], safeZ: -10 } as const;

function delayPosition(h: Harness) {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  const requests: string[] = [];
  let held: Uint8Array | undefined;
  h.endpoint.hostWrite = bytes => {
    if (new TextDecoder().decode(bytes).trim() !== get) return send(bytes);
    requests.push(h.session.snapshot.base);
    held = bytes;
  };
  return { requests, answer() {
    h.endpoint.hostWrite = send;
    if (held) send(held);
  } };
}

it.each(['job', 'home', 'probe', 'timeout'] as const)('a single idle read establishes clearance after %s', async kind => {
  const h = await probeHarness({ plate: null, eeprom: { xsx: 1, xsv: 600, xtm: 50 } });
  if (kind === 'home') {
    expect(h.session.read(['x']).allowed).toBe(true);
    await h.run(300);
  } else if (kind === 'probe') await passTouch(h);
  else {
    await start(h, 'G21 G90\nG1 X10 F600\nG1 Z5\nM30');
    expect(await runUntil(h, () => jobLines(h).length > 0)).toBe(true);
    h.device.setReportSuppression(true);
  }
  const read = delayPosition(h);
  const mark = writes(h).length;
  if (kind === 'home') expect(h.session.request({ intent: 'home', axes: ['x'] }).allowed).toBe(true);
  if (kind === 'probe') {
    startProbe(h);
    await untilResult(h);
    expect(h.session.snapshot.probeZ.outcome?.kind).toBe('noContact');
    expect(h.session.snapshot.base).toBe('ALARM');
    expect(read.requests).toEqual([]);
    expect(h.session.request({ intent: 'clearAlarm' }).allowed).toBe(true);
  }
  expect(await runUntil(h, () => read.requests.length > 0)).toBe(true);
  expect(read.requests).toEqual([expect.stringMatching(/^IDLE_/)]);
  expect(h.session.snapshot.live.xyzAt).toBeUndefined();
  expect(h.session.request(go).allowed).toBe(false);
  expect(writes(h).slice(mark).filter(line => line === get)).toHaveLength(1);
  if (kind === 'timeout') {
    await h.run(7000);
    expect(read.requests).toHaveLength(1);
    expect(h.session.request(go).allowed).toBe(false);
    expect(droView(h.session.snapshot, h.clock.now()).machineSource.lag).toBe('red');
    return;
  }
  const z = h.device.snapshot().position[2];
  if (kind === 'job') {
    expect(z).toBe(5);
    expect(h.session.snapshot.live.mpo.z).not.toBe(z);
  }
  read.answer();
  await h.run(500);
  expect(h.session.snapshot.live.xyzAt).toBeDefined();
  expect(h.session.request(go).allowed).toBe(true);
  await h.run(500);
  expect(writes(h).slice(mark)).toContain('G53 G0 Z' + String(z));
});
