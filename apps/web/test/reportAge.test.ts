import { expect, it } from 'vitest';
import { ageText } from '../src/workspace/reportAge.ts';
import { INITIAL_LIVE_VIEW, type LiveView } from '../src/workspace/model.ts';
import { boardView } from './boardViews.ts';

function reading(elapsed: number, stale = false): LiveView {
  const view = boardView();
  const m = view.message!;
  return { ...view, receivedAt: 5000, now: 5000 + elapsed, message: {
    ...m, lag: { amberMs: 400, redMs: 900 },
    snapshot: { ...m.snapshot, overlays: stale ? ['STALE'] : [] },
    dro: { ...m.dro, machineSource: { ...m.dro.machineSource, ageMs: 125 } },
  } };
}

it.each([
  [274, 'fresh'], [275, 'amber'], [774, 'amber'], [775, 'red'],
] as const)('classifies the unrounded age after %i ms using the supplied thresholds', (elapsed, lag) => {
  expect(ageText(reading(elapsed)).lag).toBe(lag);
});

it('honors a stale overlay immediately and never subtracts time on a backwards tick', () => {
  expect(ageText(reading(25, true))).toEqual({ lag: 'red', text: 'Stale · 0.15 s' });
  expect(ageText(reading(-50))).toEqual(ageText(reading(0)));
});

it('distinguishes an absent position from an absent connection', () => {
  expect(ageText(boardView())).toEqual({ lag: 'none', text: 'Waiting for position' });
  expect(ageText(INITIAL_LIVE_VIEW)).toEqual({ lag: 'none', text: 'Not connected' });
});
