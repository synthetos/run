import { expect, it } from 'vitest';
import { Link } from './support/link.ts';
import { scenario } from './support/scenario.ts';

// Test-only model. The oracle remembers revoked grants independently of the receiver.
function exercise(seed: number, checkGeneration: boolean) {
  let result: { delivered: number[]; accepted: number[] } | undefined;
  scenario(seed, ['grant', 'send', 'cut', 'revoke', 'grant', 'send', 'heal'], sim => {
    let generation = 0;
    let active = 0;
    const revoked = new Set<number>();
    const accepted: number[] = [];
    const delivered: number[] = [];
    const link = new Link(sim, { name: 'relay', bytesPerMs: 1 }, 'authority', frame => {
      const grant = frame[0] ?? 0;
      delivered.push(grant);
      if (!active || (checkGeneration && grant !== active)) return;
      accepted.push(grant);
      if (revoked.has(grant)) throw Object.assign(new Error('revoked grant used'), { code: 'stale-hold' });
    });
    return action => {
      if (action === 'grant') active = ++generation;
      if (action === 'send' && active) link.send(Uint8Array.of(active), { delay: Math.floor(sim.random() * 50) });
      if (action === 'cut') link.partition(true, 'hold');
      if (action === 'revoke') {
        revoked.add(active);
        active = 0;
      }
      if (action === 'heal') {
        sim.advance(500);
        link.partition(false);
        sim.advance(0);
        result = { delivered, accepted };
      }
    };
  });
  return result;
}

it('delivers both holds after recovery but only uses the replacement grant', () => {
  for (let seed = 0; seed < 64; seed++) {
    expect(exercise(seed, true)).toEqual({ delivered: [1, 2], accepted: [2] });
  }
});

it('detects a receiver that only checks whether some grant is active', () => {
  expect(() => exercise(42, false)).toThrow(/stale-hold seed=42/);
});
