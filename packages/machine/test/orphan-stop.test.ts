import { snapshotOf } from '../src/session/snapshot.ts';
import { it, expect } from 'vitest';
import type { FaultCause } from '../src/session/types.ts';
import { answers, connected, motionLines, num, realtimeNames } from './motionHarness.ts';

const held = answers({ stat: num('stat', 6), hold: num('hold', 6), qr: num('qr', 17) });
const moving = answers({ stat: num('stat', 5), vel: num('vel', 30), qr: num('qr', 17) });

it.each([held, moving])('ends a classified orphan only on explicit Stop and two complete checks ($stat)', initial => {
  const d = connected(initial);
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  expect(d.state.classification?.mode).toBe('full');
  expect(realtimeNames(d)).toEqual([]);
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  expect(realtimeNames(d)).toEqual(['feedhold']);
  d.answer(held, token => token === 'stat' && d.state.motion?.phase === 'flush');
  expect(realtimeNames(d)).toEqual(['feedhold', 'flush']);
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  d.answer(answers(), token => token === 'gc');
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  d.answer(answers());
  expect(motionLines(d)).toEqual(['M5','M9','G90']);
  expect(d.state.overlays).not.toContain('ORPHANED_MOTION');
  expect(d.state.overlays).toContain('UNKNOWN');
  expect(d.state.base).toBe('CONNECTED_UNKNOWN');
  expect(d.state.notices.homedAxes ?? []).toEqual([]);
  expect(d.state.job).toBeNull();
  expect(d.intent({ intent: 'resume' }).allowed).toBe(false);
  expect(realtimeNames(d)).toEqual(['feedhold', 'flush']);
});

it('never flushes on partial hold and enters W12 on timeout', () => {
  const d = connected(moving);
  d.intent({ intent: 'stopJob' });
  d.answer({ ...moving, hold: num('hold', 4) });
  d.at += 3100;
  d.fire('motion');
  expect(d.state.fault?.cause).toBe('stopNotConfirmed');
  expect(realtimeNames(d)).not.toContain('flush');
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
});

it('never clears an orphan while stat still reports motion even on a full planner count', () => {
  const d = connected(held);
  d.intent({ intent: 'stopJob' });
  d.answer(held, token => token === 'stat' && d.state.motion?.phase === 'flush');
  d.answer(answers({ stat: num('stat', 5) }));
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  expect(d.state.motion?.phase).toBe('flush');
});

const faulted = (cause: FaultCause) => {
  const d = connected(held);
  d.state = { ...d.state, overlays: ['FAULT', 'ORPHANED_MOTION'], fault: { cause, kind: 'integrity', detail: 'test', at: d.at } };
  return d;
};

// Bench 201, 2026-12-31: a leftover answer latched a FAULT on a held board with the spindle on. Only `!` went out.
it.each(['unexpectedResponse', 'writeRefused', 'damagedLine', 'resetLoop', 'pageSilent', 'staleWhileRunning'] as const)('Stop job under a FAULT (%s) ends the moves and the outputs, and the FAULT stays for Acknowledge', cause => {
  const d = faulted(cause);
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  d.answer(held, token => token === 'stat' && d.state.motion?.phase === 'flush');
  d.answer(answers());
  expect(realtimeNames(d)).toEqual(['feedhold', 'flush']);
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state.overlays).toContain('FAULT');
  expect(d.state.overlays).not.toContain('ORPHANED_MOTION');
});

const EXCLUDED = ['stopNotConfirmed', 'bannerAfterReady', 'writeFailed', 'exceptionReport', 'footerRevisionChanged'] as const;

it.each(EXCLUDED)('under a FAULT alone (%s) Stop job stays the full stop, and Spindle off is M5 and M9', cause => {
  for (const intent of ['stopJob', 'spindleOffNow'] as const) {
    const d = faulted(cause);
    d.state = { ...d.state, overlays: ['FAULT'] };
    expect(d.intent(intent === 'stopJob' ? { intent } : { intent }).allowed).toBe(true);
    d.answer(held, token => token === 'stat' && d.state.motion?.phase === 'flush');
    d.answer(answers());
    expect(realtimeNames(d)).toEqual(intent === 'stopJob' ? ['feedhold', 'flush'] : []);
    expect(motionLines(d)).toEqual(intent === 'stopJob' ? ['M5', 'M9', 'G90'] : ['M5', 'M9']);
    expect(d.state.overlays).toContain('FAULT');
  }
});

it('under a FAULT in ALARM Stop job sends only the hold', () => {
  const d = faulted('unexpectedResponse');
  d.state = { ...d.state, base: 'ALARM', overlays: ['FAULT'] };
  expect(snapshotOf(d.state, d.config).fullStop).toBe(false);
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  d.answer(held);
  expect(realtimeNames(d)).toEqual(['feedhold']);
  expect(motionLines(d)).toEqual([]);
});

it.each(EXCLUDED)('Stop job under a FAULT (%s) with leftover moves sends only the hold', cause => {
  const d = faulted(cause);
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  d.answer(held);
  expect(realtimeNames(d)).toEqual(['feedhold']);
  expect(motionLines(d)).toEqual([]);
  expect(d.state.motion).toBeNull();
});

it.each(['unclassified', 'read-only', 'fault with no cause', 'lost'])('keeps the fallback for %s', kind => {
  const d = connected(held);
  if (kind === 'unclassified') d.state = { ...d.state, classification: null };
  if (kind === 'read-only') d.state = { ...d.state, overlays: ['ORPHANED_MOTION', 'READ_ONLY'] };
  if (kind === 'fault with no cause') d.state = { ...d.state, overlays: ['FAULT', 'ORPHANED_MOTION'] };
  if (kind === 'lost') d.feed({ type: 'linkLost', epoch: d.state.epoch, at: d.at });
  d.intent({ intent: 'stopJob' });
  expect(d.state.motion).toBeNull();
  if (kind !== 'lost') expect(realtimeNames(d)).toEqual(['feedhold']);
  expect(motionLines(d)).toEqual([]);
});

it('drops an in-flight check on loss and repeats only the hold on a second press', () => {
  const d = connected(held);
  d.intent({ intent: 'stopJob' });
  d.intent({ intent: 'stopJob' });
  expect(d.state.motion?.phase).toBe('hold');
  expect(realtimeNames(d)).toEqual(['feedhold','feedhold']);
  d.feed({ type: 'linkLost', epoch: d.state.epoch, at: d.at });
  expect(d.state.overlays).toContain('LOST');
  expect(realtimeNames(d)).not.toContain('flush');
  expect(motionLines(d)).toEqual([]);
});

it.each(['CONNECTED_UNKNOWN', 'IDLE_UNHOMED'] as const)('keeps the warning on shutdown refusal and retries from %s', base => {
  const d = connected(held);
  if (base === 'IDLE_UNHOMED') d.state = { ...d.state, base };
  d.intent({ intent: 'stopJob' });
  d.answer(held, token => token === 'stat' && d.state.motion?.phase === 'flush');
  d.answer(answers(), token => token === 'gc');
  expect(realtimeNames(d)).toEqual(['feedhold', 'flush']);
  expect(motionLines(d)).toEqual(['M5']);
  d.answer(answers({ gc: '{"r":{},"f":[3,204,10]}' }));
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  expect(snapshotOf(d.state, d.config).canStopOrphan).toBe(true);
  expect(d.state.notices.motion?.outputsPending).toBe(true);
  expect(d.state.base).toBe(base);
  const from = d.effects.length;
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  d.answer(answers());
  expect(motionLines(d, from)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state.overlays).not.toContain('ORPHANED_MOTION');
  expect(d.state.base).toBe('CONNECTED_UNKNOWN');
});

it('keeps the warning when only the closing G90 is refused: M5 and M9 were answered, so nothing says they may be on', () => {
  const d = connected(held);
  d.intent({ intent: 'stopJob' });
  d.answer(held, token => token === 'stat' && d.state.motion?.phase === 'flush');
  d.answer(answers(), () => d.state.writing?.line === 'G90');
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  d.answer(answers({ gc: '{"r":{},"f":[3,204,10]}' }));
  expect(d.state.motion).toBeNull();
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  expect(snapshotOf(d.state, d.config).canStopOrphan).toBe(true);
  expect(d.state.notices.motion).toMatchObject({ kind: 'failed', outputsPending: true });
  expect(d.state.notices.motion?.text).toContain('G90');
  expect(d.state.notices.adviseEstop).toBe(false);
});

it('keeps the orphan and never flushes when an alarm interrupts hold verification', () => {
  const d = connected(moving);
  d.intent({ intent: 'stopJob' });
  d.line('{"sr":{"stat":2,"vel":0,"hold":0}}');
  expect(d.state.base).toBe('ALARM');
  expect(snapshotOf(d.state, d.config).canStopOrphan).toBe(false);
  expect(d.state.motion).toBeNull();
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  d.answer(held);
  expect(realtimeNames(d)).not.toContain('flush');
  expect(motionLines(d)).toEqual([]);
});

it('does not start a flush for Pause', () => {
  const d = connected(held);
  d.intent({ intent: 'feedhold' });
  expect(realtimeNames(d)).toEqual(['feedhold']);
  expect(d.state.motion).toBeNull();
});

// M5 would wait behind the held moves, so Spindle off is the full stop here.
it.each([['the leftover moves', []], ['a FAULT', ['FAULT']], ['both', ['FAULT', 'ORPHANED_MOTION']]] as const)('Spindle off under %s ends the moves and turns the outputs off', (name, overlays) => {
  const d = name === 'the leftover moves' ? connected(held) : faulted('unexpectedResponse');
  if (overlays.length) d.state = { ...d.state, overlays: [...overlays] };
  expect(d.intent({ intent: 'spindleOffNow' }).allowed).toBe(true);
  // A second press while the stop runs starts nothing new.
  d.intent({ intent: 'spindleOffNow' });
  d.answer(held, token => token === 'stat' && d.state.motion?.phase === 'flush');
  d.answer(answers());
  expect(realtimeNames(d)).toEqual(['feedhold', 'flush']);
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
});

it('Spindle off after an excluded fault: only the hold with leftover moves, M5 and M9 without', () => {
  const orphan = faulted('bannerAfterReady');
  orphan.intent({ intent: 'spindleOffNow' });
  expect(realtimeNames(orphan)).toEqual(['feedhold']);
  expect(motionLines(orphan)).toEqual([]);
  const alone = connected();
  alone.state = { ...alone.state, overlays: ['FAULT'], fault: { cause: 'stopNotConfirmed', kind: 'integrity', detail: 'test', at: 0 } };
  alone.intent({ intent: 'spindleOffNow' });
  alone.answer(answers());
  expect(realtimeNames(alone)).toEqual([]);
  expect(motionLines(alone)).toEqual(['M5', 'M9']);
});

it('the snapshot says whether Stop job is the full stop', () => {
  expect(snapshotOf(connected().state, connected().config).fullStop).toBe(true);
  for (const [cause, full] of [['unexpectedResponse', true], ['writeFailed', false]] as const) {
    const d = faulted(cause);
    expect(snapshotOf(d.state, d.config)).toMatchObject({ fullStop: full, canStopOrphan: full });
  }
});
