import { expect, it, vi } from 'vitest';
import { positionReason, POSITION_STALE } from '../src/workspace/manualPosition.ts';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { STATIC_HOOKS } from '../src/workspace/views/run/motionHooks.tsx';
import { zeroMove } from '../src/workspace/views/run/zeroMove.ts';
import { snap, view } from './runMotionHarness.ts';

it('a stationary sample survives a minute, while loss of validity or link refuses it', () => {
  const idle = view(snap({ live: { mpoAt: 900, xyzAt: 0 } }));
  expect(positionReason({ ...idle, now: idle.receivedAt + 60_000 })).toBeNull();
  expect(positionReason(view(snap({ live: { mpoAt: 900 } })))).toBe(POSITION_STALE);
  expect(positionReason(view(snap({ overlays: ['STALE'] })))).toBe(POSITION_STALE);
});

it('C25 expires between rendering the card and confirming, and cannot reappear after refresh', () => {
  const model = createWorkspaceModel();
  const fresh = { ...view(snap(), true, [{ axis: 'z', machine: 10, work: 10 }]), receivedAt: performance.now() };
  model.live.value = fresh;
  let pending: unknown = null;
  const send = vi.fn();
  const render = () => zeroMove(model, {
    ...STATIC_HOOKS,
    state: <T,>(): [T, (v: T) => void] => [pending as T, v => { pending = v; }],
    effect: run => { run(); },
  }, false, send);
  render().go(['x']);
  const card = render().card;
  expect(card).toBeTruthy();
  model.live.value = view(snap({ live: { mpoAt: 1 } }));
  (card?.props as { onConfirm(): void }).onConfirm();
  expect(send).not.toHaveBeenCalled();
  model.live.value = fresh;
  render().go(['x']);
  model.live.value = view(snap({ overlays: ['STALE'] }));
  expect(render().card).toBeNull();
  model.live.value = fresh;
  expect(render().card).toBeNull();
});
