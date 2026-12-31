/**
 * Reload, Connect, and Stop job while the board is still read: the reload's position check (SAFETY §4.6 "On load") is
 * decided first, then the rest of the stop follows (SAFETY §4.4). The stop never claims a position.
 */
import { expect, it } from 'vitest';
import { JOBS_RELEASE } from './jobHarness.ts';
import { EN_APPROVED, answers, motionLines, num, realtimeNames } from './motionHarness.ts';
import { Driver, SIM_INFO } from './sessionDriver.ts';
import { PORT } from './simTransport.ts';

/** Connected to the same board after a reload, and Stop job pressed just before the `hold` read. */
function stoppedWhileRead(board: Record<string, string>): Driver {
  const d = new Driver({ manifest: EN_APPROVED, release: JOBS_RELEASE });
  d.intent({ intent: 'connect', port: PORT, expectedDeviceId: null, unknown: true, previousBoards: ['EN-1'] });
  d.feed({ type: 'transportAcquired', epoch: d.state.epoch });
  d.feed({ type: 'opened', epoch: d.state.epoch, info: SIM_INFO });
  d.answer(board, token => token === 'hold' && d.state.base === 'READING');
  expect(d.state.base).toBe('READING');
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  expect(realtimeNames(d)).toEqual(['feedhold']);
  expect(d.state).toMatchObject({ stopWanted: true, previousBoards: ['EN-1'] });
  return d;
}

it('the board reads idle and not homed: the check ends, and the rest of the stop follows', () => {
  const d = stoppedWhileRead(answers());
  d.answer(answers());
  expect(realtimeNames(d)).toEqual(['feedhold', 'feedhold']);
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state).toMatchObject({ base: 'IDLE_UNHOMED', overlays: [], stopWanted: false });
  expect(d.state.previousBoards).toBeUndefined();
  expect(d.state.notices.homedAxes ?? []).toEqual([]);
  expect(d.state.notices.positionSettled).toBeUndefined();
});

it('the board reads held: the queue is cleared, the outputs go off, and the position stays unknown', () => {
  const held = answers({ stat: num('stat', 6), hold: num('hold', 6), qr: num('qr', 17) });
  const d = stoppedWhileRead(held);
  d.answer(held, token => token === 'stat' && d.state.motion?.phase === 'flush');
  expect(d.state.overlays).toEqual(expect.arrayContaining(['ORPHANED_MOTION', 'UNKNOWN']));
  d.answer(answers());
  expect(realtimeNames(d)).toEqual(['feedhold', 'feedhold', 'flush']);
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state).toMatchObject({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], stopWanted: false });
  expect(d.state.notices.homedAxes ?? []).toEqual([]);
  expect(d.state.notices.positionSettled).toBeUndefined();
});
