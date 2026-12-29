import { expect, it, vi } from 'vitest';
import { documentBoundary } from '../src/memberScope.ts';
import { createWorkspaceModel, INITIAL_LIVE_VIEW, type LiveView } from '../src/workspace/model.ts';
import { liveNow } from '../src/workspace/liveNow.ts';

it('defers a pending account reload through the firmware reconnect gap', () => {
  const model = createWorkspaceModel();
  const reload = vi.fn();
  const accept = documentBoundary(() => liveNow(model), () => {}, reload);
  accept('alice');
  model.live.value = { ...INITIAL_LIVE_VIEW, message: {
    snapshot: { base: 'NOT_CONNECTED' }, flash: { phase: 'reconnecting' },
  } } as LiveView;
  accept('bob');
  expect(reload).not.toHaveBeenCalled();
  model.live.value = INITIAL_LIVE_VIEW;
  expect(reload).toHaveBeenCalledOnce();
});
