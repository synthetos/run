import { expect, it } from 'vitest';
import { Timeline } from './support/timeline.ts';

class ProbeRing {
  readonly #marks = new Uint32Array(256);
  readonly #probes = new Uint16Array(256);

  readonly #at = new Float64Array(256);

  reset() {
    this.#marks.fill(0);
  }

  capture(mark: number, probe: number | undefined, now: number) {
    if (probe === undefined) return;
    this.#marks[mark % 256] = mark;
    this.#probes[mark % 256] = probe;
    this.#at[mark % 256] = now;
  }

  seal(mark: number, now: number) {
    const at = this.#at[mark % 256];
    if (!mark || this.#marks[mark % 256] !== mark || at === undefined || now - at > 2000) return undefined;
    return this.#probes[mark % 256];
  }
}

it('P34 never substitutes a later probe at seal time through wrap on four sessions', () => {
  const sessions = Array.from({ length: 4 }, () => new ProbeRing());
  for (let mark = 1; mark <= 65537; mark++) {
    for (const [session, ring] of sessions.entries()) {
      const probe = (mark + session * 1009) & 65535;
      ring.capture(mark, probe, mark * 40);
      const age = (mark % 13) + 1;
      if (mark <= age) continue;
      const sealed = ring.seal(mark - age, mark * 40);
      if (sealed !== ((mark - age + session * 1009) & 65535)) throw new Error('substituted probe');
      if (mark > 256 && ring.seal(mark - 256, mark * 40) !== undefined) throw new Error('expired mark');
    }
  }
  for (const [session, ring] of sessions.entries()) {
    expect(ring.seal(65536, 65537 * 40)).toBe(session * 1009);
    expect(ring.seal(0, 65537 * 40)).toBeUndefined();
    expect(ring.seal(1, 65537 * 40)).toBeUndefined();
  }
});

it('P34 stale or missing probes and a handoff never reuse the last valid association', () => {
  const ring = new ProbeRing();
  ring.capture(1, 0, 100);
  ring.capture(2, undefined, 140);
  expect(ring.seal(2, 150)).toBeUndefined();
  expect(ring.seal(1, 2100)).toBe(0);
  expect(ring.seal(1, 2101)).toBeUndefined();
  ring.capture(3, 1, 2200);
  ring.reset();
  expect(ring.seal(3, 2200)).toBeUndefined();
});

it('P34 stalled render uses the capture mark and the display clock at delivery', () => {
  const sim = new Timeline(713);
  const ring = new ProbeRing();
  const start = sim.now('render');
  const shown: number[] = [];
  ring.capture(1, 65535, 0);
  sim.stall('render', true);
  const captured = ring.seal(1, 0);
  sim.after('render', 10, () => shown.push(captured ?? -1, sim.now('render') - start));
  sim.advance(80);
  ring.capture(2, 0, 80);
  sim.stall('render', false);
  sim.advance(0);
  expect(shown).toEqual([65535, 80]);
});
