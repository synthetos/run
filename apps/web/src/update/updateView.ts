import type { UpdateController, UpdateState } from './controller.ts';

// A restored mark can carry bootloader metadata while Connect is still
// listening. Only an actual bootloader detection offers hardware actions.
function foundBootloader(flash: NonNullable<UpdateState['message']>['flash']): boolean {
  return !!flash?.bootloader && !flash.bannerWait && (!flash.marked || flash.message !== null);
}

function boardState(state: UpdateState) {
  const s = state.message?.snapshot;
  const flash = state.message?.flash;
  const id = s?.identity;
  const connected = s !== undefined && s.base !== 'NOT_CONNECTED';
  const busy = flash !== null && flash !== undefined && flash.phase !== 'done' && flash.phase !== 'failed';
  const hv = id?.hv ?? flash?.board?.hv ?? null;
  return { connected, busy, hv, id, flash, bootloader: foundBootloader(flash) };
}

export function updateView(controller: UpdateController | null, state: UpdateState) {
  const act = (run: () => Promise<string | null>): void => {
    void controller?.action(run);
  };
  const check = state.message?.postFlash;
  const id = state.message?.snapshot.identity?.id;
  const post = check?.boardId === id && (check?.phase !== 'clear' || check.verified) ? check : null;
  return { controller, state, act, post, done: post?.phase === 'clear', hub: state.hub, ...boardState(state) };
}

export type UpdateView = ReturnType<typeof updateView>;
