import { expect, it } from 'vitest';
import { LostLine } from '../src/session/lostLine.ts';
import { jobHarness, start, zigzag } from './jobHarness.ts';

it('binds the transport receipt to one connection, job and start', async () => {
  const h = await jobHarness();
  await start(h, zigzag(6));
  const emitted = h.session.state;
  const s = h.session.snapshot;
  const lost = { ...s, overlays: ['LOST'] as const };
  const line = { emitted, epoch: s.epoch, seq: 3, bytes: new Uint8Array(), job: 2 };
  const log = new LostLine();
  log.written({ ...line, emitted: { ...emitted, job: null } });
  expect(log.receipt(lost)).toBe(lost);
  log.written(line);
  expect(log.receipt(s)).toBe(s);
  expect(log.receipt(lost).job?.lastWrittenN).toBe(3);
  for (const other of [
    { ...lost, job: null }, { ...lost, epoch: s.epoch + 1 },
    { ...lost, job: { ...s.job!, id: s.job!.id + 1 } },
    { ...lost, job: { ...s.job!, startedAt: s.job!.startedAt! + 1 } },
  ]) expect(log.receipt(other)).toBe(other);
});
