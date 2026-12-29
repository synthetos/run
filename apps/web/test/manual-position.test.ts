import { expect, it, vi } from 'vitest';
import { positionReason, POSITION_STALE } from '../src/workspace/manualPosition.ts';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { STATIC_HOOKS } from '../src/workspace/views/run/motionHooks.tsx';
import { zeroMove } from '../src/workspace/views/run/zeroMove.ts';
import { snap, view } from './runMotionHarness.ts';

it('a newer partial position does not extend the clearance deadline', () => {
  const live = view(snap({ live: { mpoAt: 900, xyzAt: 0 } }));
  expect(positionReason(live, live.receivedAt + 1099)).toBeNull();
  expect(positionReason(live, live.receivedAt + 1100)).toBe(POSITION_STALE);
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
  model.live.value = { ...fresh, receivedAt: performance.now() - 2001, now: performance.now() };
  (card?.props as { onConfirm(): void }).onConfirm();
  expect(send).not.toHaveBeenCalled();
  model.live.value = fresh;
  render().go(['x']);
  model.live.value = { ...fresh, now: fresh.receivedAt + 2001 };
  expect(render().card).toBeNull();
  model.live.value = fresh;
  expect(render().card).toBeNull();
});
