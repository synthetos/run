import { expect, it } from 'vitest';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import { checkWrite } from '../src/session/writePolicy.ts';
import { connected, req, answers } from './motionHarness.ts';
import { jobHarness, jobLines, start, writes } from './jobHarness.ts';

const on = (direction: 'cw' | 'ccw') => ({ intent: 'spindleOn', output: 'spindle', direction, rpm: 800 } as const);
const off = { intent: 'spindleOffNow', outputs: 'spindle' } as const;
const stopped = '{"sr":{"spe":0,"spc":0,"sps":0}}';
const reason = 'Turn the spindle off first.';

it('reserves the manual direction before the answer and ignores old off reports', () => {
  const d = connected();
  expect(req(d, on('ccw')).allowed).toBe(true);
  expect(req(d, on('cw'))).toMatchObject({ allowed: false, reason });
  d.answer(answers());
  d.line(stopped);
  expect(req(d, on('cw')).allowed).toBe(false);
  expect(req(d, off).allowed).toBe(true);
  d.line(stopped);
  d.answer(answers({ spc: '{"r":{"spc":2},"f":[3,0,10]}' }));
  d.line('{"sr":{"spd":1}}');
  expect(req(d, on('cw')).allowed).toBe(false);
  d.line(stopped);
  expect(req(d, on('cw')).allowed).toBe(true);
});

it('checks a late direction change immediately before the manual write', () => {
  const d = connected();
  const emitted = d.state;
  const check = (line: string) => checkWrite(d.state, emitted, PHASE_2_RELEASE, new TextEncoder().encode(line+'\n'), 'motion', 'spindleOn');
  expect(check('M4 S800')).toBeUndefined();
  d.line('{"sr":{"spe":1,"spc":1}}');
  expect(check('M4 S800')).toEqual({ kind: 'denied', reason });
  expect(check('M3 S800')).toBeUndefined();
  expect(check('M7')).toBeUndefined();
  d.line('{"sr":{"spc":2}}');
  expect(check('M3 S800')).toEqual({ kind: 'denied', reason });
});

it('requires a fresh off report even when the fake has executed M5', async () => {
  const h = await jobHarness();
  expect(h.session.request(on('cw')).allowed).toBe(true);
  await h.run(400);
  h.device.setReportSuppression(true);
  expect(h.session.request(off).allowed).toBe(true);
  await h.run(250);
  expect(writes(h).join(' ')).toContain('M5');
  expect(h.session.request(on('ccw')).allowed).toBe(false);
  expect(writes(h).join(' ')).not.toContain('M4');
  h.device.setReportSuppression(false);
  await h.run(600);
  expect(h.session.request(on('ccw')).allowed).toBe(true);
});

it('reads back a quick On-Off that never made it into a filtered push', () => {
  const d = connected();
  req(d, on('cw'));
  d.answer(answers());
  req(d, off);
  d.answer(answers());
  expect(req(d, on('ccw')).allowed).toBe(true);
});

it('does not guess a direction from enable alone', () => {
  const d = connected();
  d.line('{"sr":{"spe":1}}');
  expect(req(d, on('ccw')).allowed).toBe(false);
  expect(req(d, on('cw')).allowed).toBe(false);
});

it('does not let a pending M5 answer release a later manual start', () => {
  const d = connected();
  req(d, off);
  expect(req(d, on('cw')).allowed).toBe(false);
  d.answer(answers());
  expect(req(d, on('cw')).allowed).toBe(true);
});

it('keeps a program’s own M3 and M4 in order', async () => {
  const h = await jobHarness();
  const from = await start(h, 'G21 G90\nM3 S800\nM4 S850\nM5\nM30');
  await h.run(800);
  expect(jobLines(h, from).join(' ')).toMatch(/M3 S800.*M4 S850/);
});
