import { expect, it } from 'vitest';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { EN_APPROVED, writes } from './jobHarness.ts';
import { harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

async function jog() {
  const h = harness('en', {
    device: { start: 'ready' },
    faults: { faults: [{ kind: 'latency', direction: 'toHost', fromMs: 3000, toMs: 6000, extraMs: 12 }] },
    session: { manifest: EN_APPROVED, release: PHASE_2_RELEASE },
  });
  void h.session.connect(PORT);
  await h.run(3000);
  const before = writes(h).length;
  const wire = () => writes(h).slice(before);
  const pieces = () => wire().filter(w => w.includes('G91 G1 X'));
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: null, feed: 1000 }).allowed).toBe(true);
  for (let ms = 0; ms < 200 && !pieces().length; ms++) await h.run(1);
  expect(pieces()).toHaveLength(1);
  return { h, wire, pieces };
}

it('gets the second piece into the startup window before polling at USB latency', async () => {
  const { h, wire, pieces } = await jog();
  await h.run(320);
  const first = wire().indexOf(pieces()[0]!);
  const stops = h.endpoint.transcript.entries().filter(e => e.kind === 'device' && e.note === 'zero exit before queued move');
  expect(stops).toEqual([]);
  expect(wire().slice(first, first + 2)).toEqual([pieces()[0], pieces()[0]]);
  expect(wire()[first + 2]).toContain('stat');
});

it.each(['release', 'refusal'])('%s at startup ends feeding and flushes', async kind => {
  const { h, wire, pieces } = await jog();
  if (kind === 'release') expect(h.session.request({ intent: 'feedhold', release: true }).allowed).toBe(true);
  else {
    await h.run(9);
    (h.device as TinyGEdgeNextModel).injectRefusal(/G91 G1 X/, 106);
  }
  await h.run(3000);
  expect(pieces()).toHaveLength(kind === 'release' ? 1 : 2);
  expect(wire().filter(w => w === '!' || w === '%' || w.startsWith('G90'))).toEqual(['!', '%', 'G90']);
  expect(h.session.snapshot.motion).toBeNull();
});
