import { w32 } from '@synthetos/safety';
import { linkHistory } from '../src/live/linkHistory.ts';
import { expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { stripStatus } from '../src/workspace/status.ts';
import { controlBlock } from '../src/workspace/controlBlock.ts';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { UnknownModal } from '../src/workspace/unknownModal.ts';
import { snap, view } from './runMotionHarness.ts';

const stopAdvice = 'Use "Stop job" to end them with the spindle off, or reset the controller.';
it('uses the approved W32 action', () => expect(w32().endsWith(stopAdvice)).toBe(true));
const lostJob = { boardId: 'SIM-EN-0001', reported: 10, sent: 36, total: 83 };
const ctx = { observing: false, trustOffered: false };
it('reconnect with the same board keeps the block and offers a fresh check, not Resume', () => {
  const s = snap({ base: 'CONNECTED_UNKNOWN', canStopOrphan: true, overlays: ['ORPHANED_MOTION'], live: { ...snap().live, line: 33, qr: 32 } });
  const v = { ...view(s), lostJob };
  expect(stripStatus(v, null).title).toBe('Job connection lost');
  expect(stripStatus(v, null).readouts.find(r => r.label === 'Job')?.title).toContain('Last sent N36');
  expect(controlBlock(v, ctx)?.lines.join(' ')).toContain('Board now reports N33');
  expect(controlBlock(v, ctx)?.actions.map(a => a.id)).toEqual(['disconnect']);
  expect(stripStatus(view(s), null).title).toBe("Moves this page didn't send");
});
it('retains the historical lines in the position check when the board reports rest', () => {
  const s = snap({ base: 'CONNECTED_UNKNOWN', primaryOverlay: 'UNKNOWN', overlays: ['UNKNOWN'], live: { ...snap().live, line: 36 } });
  const model = createWorkspaceModel();
  model.live.value = { ...view(s), lostJob };
  const html = renderToString(h(UnknownModal, { model }));
  expect(html).toContain('<p>Last reported N10');
  expect(html).toContain('Last sent N36 of 83');
  expect(html).toContain('Board now reports N36');
  expect(html).not.toContain('stopped at');
  expect(stripStatus(model.live.value, null).title).not.toBe('Job connection lost');
});

it('retires the receipt after the machine check so a later interruption cannot inherit it', () => {
  const restored = view(snap({ base: 'IDLE_UNHOMED', overlays: [] })).message;
  if (!restored) throw new Error('missing snapshot');
  expect(linkHistory(null, restored, lostJob)).toBeUndefined();
});

it.each([4, undefined])('does not loop through reconnect when hold is %s', hold => {
  const s = snap({ base: 'CONNECTED_UNKNOWN', canStopOrphan: true, overlays: ['ORPHANED_MOTION'], live: { ...snap().live, hold, machineClass: 'held' } });
  const v = { ...view(s), lostJob };
  expect(controlBlock(v, ctx)?.lines).toContain(stopAdvice);
  expect(controlBlock(v, ctx)?.lines.join(' ')).toContain('Last sent N36');
  expect(controlBlock(v, ctx)?.actions).toEqual([]);
  expect(stripStatus(v, null).text).toContain(stopAdvice);
  expect(stripStatus(v, null).text).not.toContain('disconnect and connect again');
});

it('keeps E-stop and reset guidance on silent reconnect without attributing the lost job to an unknown board', () => {
  const s = snap({ base: 'IDENTIFYING', classification: null, identity: null, overlays: ['ORPHANED_MOTION'],
    live: { pos: {}, mpo: {} }, probe: { silentTimeout: true, answered: 0, of: 10, banner: 'none', restarts: 0 } });
  const v = { ...view(s), lostJob };
  for (const line of [stripStatus(v, null).text, controlBlock(v, ctx)?.lines.join(' ')]) {
    expect(line).toContain('E-stop');
    expect(line).toContain('Reset or power-cycle');
    expect(line).not.toContain('Last sent');
  }
});

it('keeps owed restore advice and Stop ahead of history on a classified orphan', () => {
  const s = snap({ base: 'CONNECTED_UNKNOWN', canStopOrphan: true, overlays: ['ORPHANED_MOTION'] });
  const v = view(s);
  if (!v.message) throw new Error('missing snapshot');
  const postFlash = { phase: 'restoreRequired', boardId: lostJob.boardId, differences: [], switchesChanged: false, inputs: [], baselineKeys: 186 } as const;
  const owed = { ...v, lostJob, message: { ...v.message, postFlash } };
  expect(stripStatus(owed, null).title).toContain('Restore your settings');
  expect(stripStatus(owed, null).text).toContain('if it moves, use your E-stop');
  expect(controlBlock(owed, ctx)?.title).toContain('Restore your settings');
  expect(controlBlock(owed, ctx)?.lines).toContain(stopAdvice);
  expect(controlBlock(owed, ctx)?.actions).toEqual([]);
});

it('offers Stop without losing the E-stop advice after reconnect to our classified paused job', () => {
  const s = snap({ base: 'CONNECTED_UNKNOWN', canStopOrphan: true, overlays: ['ORPHANED_MOTION'], live: { ...snap().live, hold: 6, qr: 11 } });
  const text = stripStatus({ ...view(s), lostJob }, null).text;
  expect(text).toContain(stopAdvice);
  expect(text).toContain('E-stop');
  expect(text).not.toContain('reset or power-cycle');
});

it.each(['CONNECTED_UNKNOWN', 'IDLE_UNHOMED'])('still offers Stop after M5 refusal in %s', base => {
  const s = snap({ base, canStopOrphan: true, overlays: ['ORPHANED_MOTION'], live: { ...snap().live, qr: 32 }, notices: { motion: { kind: 'failed', text: 'M5', at: 20, outputsPending: true } } });
  const v = { ...view(s), lostJob };
  expect(stripStatus(v, null).text).toContain('Use Stop job to turn the spindle and coolant off.');
  expect(controlBlock(v, ctx)?.lines).toContain('Use Stop job to turn the spindle and coolant off.');
});

it.each([
  [6, 0, 32, false], [0, 1, 32, false], [0, 0, 17, false], [0, 0, undefined, false], [0, 0, 32, true],
] as const)('agrees on recovery for hold %s, velocity %s, free planner %s', (hold, vel, qr, recheck) => {
  const s = snap({ base: 'CONNECTED_UNKNOWN', canStopOrphan: true, overlays: ['ORPHANED_MOTION'], live: { ...snap().live, hold, vel, qr } });
  const v = { ...view(s), lostJob };
  const card = controlBlock(v, ctx);
  const strip = stripStatus(v, null);
  expect(card?.lines.join(' ')).toContain(recheck ? 'disconnect and connect' : stopAdvice);
  expect(strip.text).toContain(recheck ? 'disconnect and connect' : stopAdvice);
  expect(strip.text).toContain('E-stop');
  expect(card?.actions.map(a => a.id)).toEqual(recheck ? ['disconnect'] : []);
});

it.each(['ALARM', 'read-only', 'unclassified', 'legacy', 'update owed'])('both surfaces respect the worker stop decision in %s', reason => {
  const s = snap({ base: reason === 'ALARM' ? 'ALARM' : 'CONNECTED_UNKNOWN', canStopOrphan: false,
    overlays: reason === 'read-only' ? ['ORPHANED_MOTION','READ_ONLY'] : ['ORPHANED_MOTION'],
    classification: reason === 'unclassified' ? null : { ...snap().classification, dialectId: reason === 'legacy' ? 'tinyg-440' : 'tinyg-en' } });
  const v = view(s);
  if (!v.message) throw new Error('missing snapshot');
  for (const history of [undefined, lostJob]) {
    const state = { ...v, ...(history ? { lostJob: history } : {}), message: { ...v.message, oldFirmware: reason === 'update owed' ? { fb: 440.20, minimumFb: 450.07 } : null } };
    const observer = { ...state, message: { ...state.message, observer: true } };
    expect(stripStatus(observer, null).text).not.toMatch(/reset or power-cycle/i);
    if (history && reason !== 'unclassified') expect(stripStatus(state, null).text).not.toContain('To clear');
    for (const advice of [controlBlock(state, ctx)?.lines.join(' '), stripStatus(state, null).text]) {
      expect(advice).toMatch(/reset or power-cycle/i);
      expect(advice).not.toContain('Use Stop job');
    }
  }
});

it('a refused closing line leaves outputs to turn off after the queue is empty', () => {
  const v = view(snap({ canStopOrphan: true, overlays: ['ORPHANED_MOTION'], notices: { motion: { kind: 'failed', outputsPending: true } } }));
  for (const advice of [controlBlock(v, ctx)?.lines.join(' '), stripStatus(v, null).text]) {
    expect(advice).toContain('Use Stop job to turn the spindle and coolant off.');
  }
});

it('offers Stop during interrupted identification without promising to turn off the spindle', () => {
  const s = snap({ base: 'IDENTIFYING', classification: null, identity: null, canStopOrphan: false,
    overlays: ['ORPHANED_MOTION'], live: { ...snap().live, stat: 3, vel: 0, spe: 1 },
    probe: { motionReported: true, answered: 1, of: 10, banner: 'bare-sr', restarts: 0 } });
  const v = view(s);
  const card = controlBlock(v, ctx);
  expect(card?.title).not.toContain('moving');
  for (const text of [stripStatus(v, null).text, card?.lines[0]]) {
    expect(text).toMatch(/^Use Stop job at the top first\./);
    expect(text).not.toContain('spindle off');
  }
  expect(stripStatus(view(s, false), null).text).not.toContain('Use Stop job');
});

it.each([['full', [], true], ['readOnly', [], false], ['full', ['READ_ONLY'], false]] as const)(
  'a moving report while the state is read, board known as %s with %j: Stop job first is %s', (mode, more, stop) => {
    const s = snap({ base: 'READING', canStopOrphan: false, overlays: ['ORPHANED_MOTION', ...more],
      classification: { ...snap().classification!, mode }, live: { ...snap().live, stat: 5, vel: 800 },
      probe: { answered: 10, of: 10, banner: 'none', restarts: 0 } });
    const v = view(s);
    for (const text of [stripStatus(v, null).text, controlBlock(v, ctx)?.lines.join(' ')]) {
      if (stop) expect(text).toContain('Use Stop job at the top first.');
      else expect(text).not.toContain('Use Stop job');
      expect(/reset or power-cycle/i.test(text ?? '')).toBe(!stop);
    }
  });

it.each([{ spe: 1 },{ spe: undefined, spc: 2 }, { com: 1 }, { cof: 1 }])('puts W32 before reconnect at rest with an output on: %j', output => {
  const s = snap({ base: 'CONNECTED_UNKNOWN', canStopOrphan: true, overlays: ['ORPHANED_MOTION'],
    live: { ...snap().live, stat: 3, machineClass: 'programStop', vel: 0, hold: 0, qr: 32, ...output } });
  for (const v of [view(s), { ...view(s), lostJob }]) {
    expect(controlBlock(v, ctx)?.lines[0]).toBe(stopAdvice);
    expect(stripStatus(v, null).text).toMatch(/^Use "Stop job"/);
    expect(stripStatus(v, null).text).toContain('E-stop');
  }
});
