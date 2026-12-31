/** Stop job pressed while the board is still identified or read (SAFETY 4.4): `!` at once, the rest when it is classified. */
import { expect, it } from 'vitest';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import { snapshotOf } from '../src/session/snapshot.ts';
import { EN_APPROVED, answers, motionLines, num, realtimeNames } from './motionHarness.ts';
import { Driver, EN_BOOT_BANNER, EN_READY_BANNER } from './sessionDriver.ts';

const held = answers({ stat: num('stat', 6), hold: num('hold', 6), qr: num('qr', 17) });
const flushing = (d: Driver) => (token: string) => token === 'stat' && d.state.motion?.phase === 'flush';

/** A connection that has got as far as this question. */
function until(token: string, base: string, options: ConstructorParameters<typeof Driver>[0] = {}): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED, ...options });
  d.open();
  d.answer(held, asked => asked === token && d.state.base === base);
  expect(d.state.base).toBe(base);
  return d;
}

it.each([['fb', 'IDENTIFYING', 'stopJob'], ['hold', 'READING', 'stopJob'], ['hold', 'READING', 'spindleOffNow']] as const)('at %s in %s, %s: the hold at once, then the rest of the stop, once', (token, base, intent) => {
  const d = until(token, base);
  expect(snapshotOf(d.state, d.config).fullStop).toBe(false);
  expect(d.intent(intent === 'stopJob' ? { intent } : { intent }).allowed).toBe(true);
  expect(realtimeNames(d)).toEqual(['feedhold']);
  d.answer(held, flushing(d));
  expect(realtimeNames(d)).toEqual(['feedhold', 'feedhold', 'flush']);
  d.answer(answers());
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state.stopWanted).toBe(false);
  expect(d.state.overlays).not.toContain('ORPHANED_MOTION');
});

it('Pause in the same window stays a Pause', () => {
  const d = until('hold', 'READING');
  d.intent({ intent: 'feedhold' });
  d.answer(held);
  expect(realtimeNames(d)).toEqual(['feedhold']);
  expect(d.state.motion).toBeNull();
});

it('nothing follows on a board that is not classified', () => {
  const d = until('fb', 'IDENTIFYING', { manifest: { ...EN_APPROVED, builds: [] } });
  d.intent({ intent: 'stopJob' });
  d.answer(held);
  expect(d.state.overlays).toContain('READ_ONLY');
  expect(realtimeNames(d)).toEqual(['feedhold']);
  expect(motionLines(d)).toEqual([]);
});

it.each(['lost', 'disconnected'])('nothing follows on the next connection after the link was %s', how => {
  const d = until('hold', 'READING');
  d.intent({ intent: 'stopJob' });
  if (how === 'lost') {
    d.feed({ type: 'linkLost', epoch: d.state.epoch, at: d.at });
    expect(d.state.stopWanted).toBe(false);
    d.intent({ intent: 'acknowledgeLost' });
  } else d.intent({ intent: 'disconnect' });
  const from = d.effects.length;
  d.open();
  d.answer(held);
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  expect(realtimeNames(d, from)).toEqual([]);
  expect(motionLines(d, from)).toEqual([]);
});

it('nothing follows when the board resets meanwhile', () => {
  const d = until('fb', 'IDENTIFYING');
  d.intent({ intent: 'stopJob' });
  d.line(EN_BOOT_BANNER);
  d.line(EN_READY_BANNER);
  expect(d.state.stopWanted).toBe(false);
});
