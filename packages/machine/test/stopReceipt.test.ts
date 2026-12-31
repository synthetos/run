import { expect, it } from 'vitest';
import { maybeRereadOffsets } from '../src/session/jobOffsets.ts';
import { snapshotOf } from '../src/session/snapshot.ts';
import { ready, tx, withJob } from './jobLayerHarness.ts';

it('publishes the stop alongside the file check when the settled position arrives', async () => {
  const s = await ready();
  const mpo = { at: 901, value: { x: 1, y: 2, z: 3 }, status: 0 };
  const { t } = tx(withJob({ ...s, values: { ...s.values, mpo } }, {
    phase: 'stopped', offsetsReread: 'reviewAfterStop', startedAt: 100, endedAt: 880,
  }));
  maybeRereadOffsets(t, true);
  expect(t.s.job?.previousEnd).toBe('stopped');
  expect(snapshotOf(t.s).job).toMatchObject({ phase: 'loading', previousEnd: 'stopped', endedAt: 880 });
});
