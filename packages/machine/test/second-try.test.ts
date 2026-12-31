/** An unexpected response breaks the identification off: one more try, with reads only (SAFETY 4.4, amended 2026-12-30). */
import { describe, expect, it } from 'vitest';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import { EN_APPROVED, answers, motionLines, num, realtimeNames } from './motionHarness.ts';
import { Driver, EN_BOOT_BANNER, EN_READY_BANNER } from './sessionDriver.ts';

const STRAY = '{"r":{},"f":[3,0,9]}';
const MOVING = '{"sr":{"stat":5,"vel":300}}';
const held = answers({ stat: num('stat', 6), hold: num('hold', 6), qr: num('qr', 17) });
const linesSent = (d: Driver, from = 0) => d.effects.slice(from).flatMap(e => (e.kind === 'writeLine' ? [e.line.trim()] : []));
const flushing = (d: Driver) => (token: string) => token === 'stat' && d.state.motion?.phase === 'flush';

/** The first try, up to this question, which has gone out. */
function asking(token: string): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open();
  d.answer(held, asked => asked === token);
  d.written();
  return d;
}

/** Broken off at `hv`: the stray answer takes its place, then the real answer is one nobody asked for. */
function brokenOff(before?: (d: Driver) => void): Driver {
  const d = asking('hv');
  before?.(d);
  d.line('{"r":{"n":7,"x":1},"f":[3,0,9]}');
  expect(d.state.fault?.cause).toBe('unexpectedResponse');
  return d;
}

/** Past the quiet time: the second try has asked its first question. */
function secondAsked(before?: (d: Driver) => void): Driver {
  const d = brokenOff(before);
  d.at += 500;
  d.fire('settle');
  expect(linesSent(d).filter(l => l === '{sr:null}')).toHaveLength(2);
  return d;
}

const ended = (d: Driver) => {
  const from = d.effects.length;
  expect(d.state.timers.settle).toBeUndefined();
  d.answer(held);
  expect(linesSent(d, from)).toEqual([]);
  expect(d.state.base).toBe('CONNECTED_UNKNOWN');
  expect(d.state.classification?.dialectId).toBeNull();
  expect(d.state.overlays).toEqual(expect.arrayContaining(['FAULT', 'READ_ONLY']));
};

describe('the second try', () => {
  it('waits 500 ms, drops what arrives meanwhile, asks again with reads only, and keeps the FAULT', () => {
    const d = brokenOff();
    const from = d.effects.length;
    expect(d.effects).toContainEqual({ kind: 'armTimer', id: 'settle', seq: d.state.timers.settle, ms: 500 });
    d.line(STRAY);
    d.line('{"r":{"hv":8},"f":[3,0,9]}');
    expect(linesSent(d, from)).toEqual([]);
    d.at += 500;
    d.fire('settle');
    d.answer(held);
    expect(d.state.classification).toMatchObject({ dialectId: 'tinyg-en', mode: 'full' });
    expect(d.state.identity).toMatchObject({ id: 'EN-1' });
    expect(d.state.overlays).toEqual(expect.arrayContaining(['FAULT', 'ORPHANED_MOTION']));
    expect(d.state.fault?.cause).toBe('unexpectedResponse');
    expect(linesSent(d, from).filter(l => !/^\{"?\w+"?:null\}$/.test(l))).toEqual([]);
    expect(realtimeNames(d, from)).toEqual([]);
  });

  it('sends `!` at once when the board was moving, before any question', () => {
    const d = asking('hv');
    d.state = { ...d.state, live: { ...d.state.live, vel: 300, stat: 5 } };
    const from = d.effects.length;
    d.line(STRAY.replace('{}', '{"n":7,"x":1}'));
    expect(realtimeNames(d, from)).toEqual(['feedhold']);
    expect(linesSent(d, from)).toEqual([]);
    d.fire('settle');
    // The board still reports the end of its motion.
    d.answer(held, token => token === 'fb');
    d.line(MOVING);
    d.answer(held);
    expect(d.state.classification?.dialectId).toBe('tinyg-en');
    expect(d.state.overlays).toContain('ORPHANED_MOTION');
  });

  it('asks nothing of a board that moves without a `!` from this page', () => {
    const d = secondAsked();
    d.answer(held, token => token === 'fb');
    d.line(MOVING);
    const from = d.effects.length;
    d.answer(held);
    expect(linesSent(d, from)).toEqual([]);
    expect(d.state.overlays).toContain('ORPHANED_MOTION');
  });

  it('Stop job before, during or after the break: `!` at once, and the rest of the stop when the board is classified', () => {
    for (const when of ['before', 'quiet', 'second'] as const) {
      const press = (d: Driver) => { expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true); };
      const d = brokenOff(when === 'before' ? press : undefined);
      if (when === 'quiet') press(d);
      d.fire('settle');
      if (when === 'second') press(d);
      expect(realtimeNames(d)).toContain('feedhold');
      expect(realtimeNames(d)).not.toContain('flush');
      d.answer(held, flushing(d));
      d.answer(answers());
      expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
      expect(d.state.overlays).toContain('FAULT');
      expect(d.state.overlays).not.toContain('ORPHANED_MOTION');
    }
  });

  it('never raises jv: an empty answer to the version leaves the board unclassified', () => {
    const d = secondAsked();
    const from = d.effects.length;
    d.answer({ ...held, sr: '{"r":{"sr":{"stat":3,"vel":0}},"f":[3,0,9]}', fb: STRAY });
    expect(linesSent(d, from).filter(l => l.includes('jv'))).toEqual([]);
    expect(d.state.classification?.dialectId).toBeNull();
  });

  it('there is no third try, and the wish to stop ends with it', () => {
    const d = secondAsked();
    d.intent({ intent: 'stopJob' });
    const from = d.effects.length;
    d.line('{"r":{"n":7,"x":1},"f":[3,0,9]}');
    expect(d.state.timers.settle).toBeUndefined();
    d.answer(answers({ fb: STRAY }));
    expect(linesSent(d, from).filter(l => l.includes('sr'))).toEqual([]);
    expect(realtimeNames(d)).not.toContain('flush');
  });
});

describe('no second try', () => {
  it.each([
    ['a restart banner', EN_READY_BANNER],
    ['a boot banner', EN_BOOT_BANNER],
    ['an exception report', '{"er":{"fb":450.01,"st":27,"msg":"Limit switch hit"}}'],
    ['a `?`, as a bootloader answers', '?'],
  ])('after %s in the first try', (_, line) => {
    const d = asking('hv');
    d.line(line);
    if (d.state.timers.settle !== undefined) {
      d.fire('settle');
      d.answer(held, token => token === 'hv');
      d.written();
    }
    const from = d.effects.length;
    d.line('{"r":{"n":7,"x":1},"f":[3,0,9]}');
    expect(d.state.overlays).toContain('FAULT');
    expect(d.state.secondTry).toBe('never');
    expect(d.state.timers.settle).toBeUndefined();
    expect(linesSent(d, from).filter(l => l.includes('sr'))).toEqual([]);
  });

  it.each([
    ['was answered as G-code', STRAY],
    ['was answered with damage', '{"r":{"sr":{"st'],
  ])('after a first line that %s: only `!` from then on', (_, line) => {
    const d = asking('sr');
    d.line(line);
    const from = d.effects.length;
    // The first one can still be the whole of the damaged answer.
    for (let i = 0; i < 2; i++) d.line('{"r":{"n":7,"x":1},"f":[3,0,9]}');
    d.intent({ intent: 'stopJob' });
    d.line('{"sr":{"stat":6,"hold":6,"vel":0}}');
    expect(d.state.overlays).toEqual(expect.arrayContaining(['FAULT', 'ORPHANED_MOTION']));
    expect(d.state.timers.settle).toBeUndefined();
    expect(linesSent(d, from)).toEqual([]);
    expect(new Set(realtimeNames(d, from))).toEqual(new Set(['feedhold']));
  });

  it('after a changed footer', () => {
    const d = asking('hv');
    d.line('{"r":{"hv":8},"f":[2,0,9]}');
    expect(d.state.fault?.cause).toBe('footerRevisionChanged');
    d.line('{"r":{"n":7,"x":1},"f":[3,0,9]}');
    expect(d.state.timers.settle).toBeUndefined();
    expect(d.state.secondTry).toBeUndefined();
  });

  it('after a failed write or a lost link', () => {
    const failed = asking('hv');
    failed.feed({ type: 'writeFailed', epoch: failed.state.epoch, at: failed.at, detail: 'test' });
    expect(failed.state.fault?.cause).toBe('writeFailed');
    failed.line('{"r":{"n":7,"x":1},"f":[3,0,9]}');
    expect(failed.state.timers.settle).toBeUndefined();
    const lost = brokenOff();
    lost.feed({ type: 'linkLost', epoch: lost.state.epoch, at: lost.at });
    expect(lost.state.timers.settle).toBeUndefined();
    expect(lost.state.overlays).toContain('LOST');
  });
});

describe('unexpected responses at other moments', () => {
  const EXTRA = '{"r":{"n":7,"x":1},"f":[3,0,9]}';

  it('a board that already showed motion: the second try starts, and its end judges ORPHANED_MOTION again', () => {
    const d = asking('hv');
    d.line(MOVING);
    d.line(EXTRA);
    expect(d.state.secondTry).toBe('held');
    expect(d.state.overlays).not.toContain('ORPHANED_MOTION');
    d.fire('settle');
    d.answer(held, token => token === 'qr');
    // Reports of the slowing down do not stop the reads either.
    d.line(MOVING);
    d.answer(held);
    expect(d.state.classification?.dialectId).toBe('tinyg-en');
    expect(d.state.overlays).toContain('ORPHANED_MOTION');
  });

  it('late in the second try: no third one', () => {
    const d = secondAsked();
    d.answer(held, token => token === 'hv');
    d.written();
    d.line(EXTRA);
    expect(d.state.timers.settle).toBeUndefined();
    const from = d.effects.length;
    d.answer(held);
    expect(linesSent(d, from).filter(l => l.includes('sr'))).toEqual([]);
  });

  it('after the {jv:4} write: no second try', () => {
    const d = new Driver({ release: { ...PHASE_2_RELEASE, reports: true }, manifest: EN_APPROVED });
    d.open();
    d.answer(answers(), token => token === 'fb');
    d.written();
    d.line(STRAY);
    expect(d.writing).toBe('jv');
    d.written();
    d.line(num('jv', 4));
    d.fire('settle');
    d.answer(held, token => token === 'hv');
    d.written();
    expect(d.state.probe?.restarts).toBe(1);
    d.line(EXTRA);
    expect(d.state.overlays).toContain('FAULT');
    expect(d.state.timers.settle).toBeUndefined();
    expect(d.state.secondTry).toBeUndefined();
  });
});

describe('a first identification that ended without a board type', () => {
  it('allows a second try for a short time; then not, and a stop pressed before is dropped', () => {
    const shifted = () => {
      const d = asking('hv');
      d.intent({ intent: 'stopJob' });
      d.line(num('hv', 8));
      d.answer({ ...held, spph: num('spph', 5) });
      expect(d.state.classification?.dialectId).toBeNull();
      return d;
    };
    const soon = shifted();
    expect(soon.effects).toContainEqual({ kind: 'armTimer', id: 'settle', seq: soon.state.timers.settle, ms: 1000 });
    expect(soon.state.stopWanted).toBe(true);
    soon.line('{"r":{"n":7,"x":1},"f":[3,0,9]}');
    expect(soon.state.secondTry).toBe('held');

    const late = shifted();
    late.fire('settle');
    expect(late.state).toMatchObject({ secondTry: 'never', stopWanted: false });
    const from = late.effects.length;
    late.line('{"r":{"n":7,"x":1},"f":[3,0,9]}');
    expect(late.state.timers.settle).toBeUndefined();
    expect(linesSent(late, from)).toEqual([]);
  });

  it('allows none after a restart sign in that time', () => {
    const d = asking('hv');
    d.line(num('hv', 8));
    d.answer({ ...held, spph: num('spph', 5) });
    expect(d.state.secondTry).toBe('open');
    d.line('?');
    expect(d.state.secondTry).toBe('never');
  });
});

describe('the second try ends, and nothing more is asked', () => {
  const cases: readonly (readonly [string, (d: Driver) => void])[] = [
    ['a restart banner', d => d.line(EN_READY_BANNER)],
    ['a boot banner', d => d.line(EN_BOOT_BANNER)],
    ['a failed write', d => d.feed({ type: 'writeFailed', epoch: d.state.epoch, at: d.at, detail: 'test' })],
  ];
  it.each(cases)('at %s in the quiet time', (_, happens) => {
    const d = brokenOff();
    d.intent({ intent: 'stopJob' });
    happens(d);
    ended(d);
    expect(d.state.stopWanted).toBe(false);
  });

  it.each([
    ...cases,
    ['an exception report', (d: Driver) => d.line('{"er":{"fb":450.01,"st":27,"msg":"Limit switch hit"}}')],
    ['a changed footer', (d: Driver) => d.line('{"r":{"fb":450.01},"f":[2,0,9]}')],
  ] as typeof cases)('at %s while it asks', (_, happens) => {
    const d = secondAsked();
    d.answer(held, token => token === 'fb');
    happens(d);
    ended(d);
  });

  it('the footer of the first try still counts: another revision in the first answer is a changed footer', () => {
    const d = secondAsked();
    d.line('{"r":{"sr":{"stat":1,"vel":0}},"f":[2,0,9]}');
    ended(d);
  });
});
