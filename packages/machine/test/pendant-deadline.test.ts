import { PHASE_2_RELEASE } from '@synthetos/safety';
import { expect, it, vi } from 'vitest';
import { answers, connected, phoneBoard, EN_APPROVED, motionLines, realtimeNames } from './motionHarness.ts';
import { harness } from './sessionHarness.ts';
import { PORT, shown } from './simTransport.ts';

const hold = { intent: 'jog', axes: { x: 1 }, distanceMm: null, feed: 432 } as const;
const owner = { pendantId: 'one', n: 4, gesture: 1 };
const page = { owner: 'workspace', holdId: 'a' };

it('wakes exactly at the newest echo deadline, including a partial poll interval', () => {
  const d = phoneBoard();
  d.intent({ ...hold, owner, until: 180 });
  d.at = 50;
  d.intent({ intent: 'jog', owner, renew: true, until: 235 });
  d.intent({ intent: 'jog', owner, renew: true, until: 200 });
  d.at = 100;
  d.fire('motion');
  d.at = 200;
  expect(d.fire('motion')).toContainEqual(expect.objectContaining({ kind: 'armTimer', id: 'motion', ms: 35 }));
  d.at = 235;
  d.fire('motion');
  expect(d.state.motion?.reason).toBe('keepalive');
});

for (const identity of [page, { owner, until: 173 }]) {
  const expiry = 'until' in identity ? identity.until : 500;
  it('checks the queue behind the last mode read with timers stalled at ' + expiry, () => {
    const d = 'until' in identity ? phoneBoard() : connected();
    d.intent({ ...hold, ...identity });
    d.answer(answers(), token => token === 'dist');
    const mark = d.effects.length;
    d.at = expiry;
    d.written();
    d.line(answers()['dist']!);
    expect(realtimeNames(d, mark)).toEqual(['feedhold']);
    expect(motionLines(d, mark)).toEqual([]);
    expect(d.state.motion?.reason).toBe('keepalive');
  });

  it('expires between emission and the actual transport write at ' + expiry, async () => {
    const fb = 'until' in identity ? 450.09 : 450.01;
    const manifest = { ...EN_APPROVED, builds: EN_APPROVED.builds.map(build => ({ ...build, fb })) };
    const h = harness('en', { device: { start: 'ready', build: {fb,fv:0.97,hv:8,layout:10003} },
      session: { manifest, release: PHASE_2_RELEASE } });
    void h.session.connect(PORT);
    await h.run(3000);
    if ('until' in identity) {
      h.session.read(['mfo']);
      await h.run(100);
    }
    const start = h.clock.now();
    const from = h.transports[0]!.writes.length;
    let issued = 0;
    h.session.beforeActuation = () => {
      if (++issued === 2) vi.spyOn(h.clock, 'now').mockImplementation(() => start + expiry);
    };
    h.session.request({ ...hold, ...identity, until: start + expiry });
    await h.run(80);
    vi.restoreAllMocks();
    const lines = h.transports[0]!.writes.slice(from).map(shown);
    expect(lines).toContain('!');
    expect(lines.some(l => l.includes('G91'))).toBe(false);
  });
}
