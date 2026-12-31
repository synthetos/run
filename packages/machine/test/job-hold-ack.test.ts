import type { PendingRead } from '../src/session/types.ts';
import { expect, it, vi } from 'vitest';
import { onJobAnswer, onJobLinkLost, onJobPause, onJobPoll, onJobReset, onJobResume, onJobStop } from '../src/session/job.ts';
import { forgetJobLines } from '../src/session/jobState.ts';
import { jobHarness, runUntil, start, writes, zigzag } from './jobHarness.ts';
import { model, ready, tx, withJob, type Recorder } from './jobLayerHarness.ts';

const owed = (index: number) => ({ token: 'job', purpose: 'job', index, late: false } as const);
const answer = (r: Recorder, entry: PendingRead, status = 0) =>
  onJobAnswer(r.t, entry, { kind: 'Response', line: '', footerPlacement: 'top', r: {}, footer: { rev: 3, status, field3: 10, raw: [] } }, 20);
const bytes = (r: Recorder) => r.fx.filter(e => e.kind === 'writeRealtime').map(e => e.byte);

async function press(stop = false, pending = [owed(0), owed(1), owed(2)]) {
  const s = await ready();
  const r = tx({ ...withJob(s, { phase: 'running', next: 3 }), expected: pending });
  expect((stop ? onJobStop : onJobPause)(r.t, 1)).toBe(true);
  expect(bytes(r)).toEqual([33]);
  return r;
}

it.each([false, true])('only the first owed move reasserts ! once (Stop job %s)', async stop => {
  const r = await press(stop);
  const [setup, first, second] = r.t.s.expected;
  answer(r, setup!);
  expect(bytes(r)).toEqual([33]);
  answer(r, first!);
  expect(bytes(r)).toEqual([33, 33]);
  answer(r, second!);
  answer(r, first!);
  expect(bytes(r)).toEqual([33, 33]);
});

it('does not repeat for a setup line alone', async () => {
  const setup = owed(0);
  const r = await press(false, [setup]);
  answer(r, setup);
  expect(bytes(r)).toEqual([33]);
});

for (const end of ['refusal', 'reset', 'link lost', 'new job', 'new epoch', 'flush'] as const) {
  it('drops the repeat on ' + end, async () => {
    const first = owed(1);
    const r = await press(true, [owed(0), first]);
    const { t } = r;
    switch (end) {
      case 'refusal': answer(r, owed(0), 220); break;
      case 'reset': onJobReset(t, 2); break;
      case 'link lost': onJobLinkLost(t, 2); break;
      case 'new job': t.set({ job: (await press(true)).t.s.job }); break;
      case 'new epoch': t.set({ epoch: t.s.epoch + 1 }); break;
      case 'flush': forgetJobLines(t); break;
    }
    const before = bytes(r);
    answer(r, first);
    expect(bytes(r)).toEqual(before);
  });
}

it.each([false, true])('a late move answer after confirmed hold cannot pause again (Resume %s)', async resume => {
  const first = owed(1);
  const r = await press(false, [first]);
  const { t } = r;
  const p = { stat: 6, hold: 6, vel: 0, qr: 31 };
  t.set({ live: { ...t.s.live, ...p }, polled: { ...p, failed: false } });
  onJobPoll(t, 2);
  onJobPoll(t, 3);
  expect(t.s.job?.phase).toBe('paused');
  expect(t.s.job?.repeatOn).toBeNull();
  if (resume) expect(onJobResume(t, { intent: 'resume' }, 4).allowed).toBe(true);
  answer(r, first);
  expect(bytes(r)).toEqual(resume ? [33, 126] : [33]);
});

async function pauseAndResume(extra: boolean) {
  const h = await jobHarness();
  await start(h, zigzag(30, [], 0.5));
  await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 6);
  expect(h.session.feedhold().allowed).toBe(true);
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'paused')).toBe(true);
  expect(model(h).snapshot().hold).toBe(6);
  if (extra) h.endpoint.hostWrite(Uint8Array.of(33));
  await h.run(100);
  expect(model(h).snapshot().hold).toBe(6);
  const mark = writes(h).length;
  expect(h.session.request({ intent: 'resume' }).allowed).toBe(true);
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done')).toBe(true);
  return writes(h).slice(mark);
}

it('another ! at HOLD leaves Resume and the rest of the stream unchanged', async () => {
  const once = await pauseAndResume(false);
  expect(once).toContain('~');
  expect(await pauseAndResume(true)).toEqual(once);
});
it.each([true, false])('does not repeat after the stop phase changed (Stop job %s)', async stop => {
  const first = owed(1);
  const r = await press(stop, [first]);
  const { t } = r;
  if (stop) t.set({ motion: { ...t.s.motion!, phase: 'flush' } });
  else t.set({ job: { ...t.s.job!, phase: 'running' } });
  answer(r, first);
  expect(bytes(r)).toEqual([33]);
});

it.each([false, true])('a lost ! at the first G1 is repeated on its answer before the poll (Stop job %s)', async stop => {
  const h = await jobHarness();
  const write = h.endpoint.hostWrite.bind(h.endpoint);
  let dropped = false;
  vi.spyOn(h.endpoint, 'hostWrite').mockImplementation(data => {
    if (!dropped && data[0] === 33) dropped = true;
    else write(data);
  });
  const mark = await start(h, 'G21 G90\nG1 X10 F300\nM30');
  expect(await runUntil(h, () => writes(h).slice(mark).includes('N2 G1 X10 F300'), 5000, 1)).toBe(true);
  expect((stop ? h.session.stopJob() : h.session.feedhold()).allowed).toBe(true);
  expect(await runUntil(h, () => writes(h).slice(mark).filter(w => w === '!').length >= 2, 1000, 1)).toBe(true);
  const stream = writes(h).slice(mark);
  expect(dropped).toBe(true);
  expect(stream.slice(stream.indexOf('!'), stream.lastIndexOf('!'))).not.toContain('{"qr":null}');
  expect(h.session.state.job?.acked).toBe(2);
});
