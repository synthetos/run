import { PORT_STUCK_ADVICE } from '../machine-worker/bootloaderAdvice.ts';
import type { UpdateController, UpdateState } from './controller.ts';
import { flashWorkRefusal } from '../firmware/flashWork.ts';

// A restored mark can carry bootloader metadata while Connect is still
// listening. Only an actual bootloader detection offers hardware actions.
function foundBootloader(flash: NonNullable<UpdateState['message']>['flash']): boolean {
  return !!flash?.bootloader && flash.message !== PORT_STUCK_ADVICE && !flash.bannerWait && (!flash.marked || flash.message !== null);
}

function boardState(state: UpdateState) {
  const s = state.message?.snapshot;
  const flash = state.message?.flash;
  const id = s?.identity;
  const connected = s !== undefined && s.base !== 'NOT_CONNECTED';
  const busy = flash !== null && flash !== undefined && flash.phase !== 'done' && flash.phase !== 'failed';
  const hv = id?.hv ?? flash?.board?.hv ?? null;
  const lost = s?.overlays.includes('LOST') === true;
  return { connected, lost, busy, hv, id: lost ? null : id, flash, bootloader: foundBootloader(flash) };
}

export function updateView(controller: UpdateController | null, state: UpdateState) {
  const act = (run: () => Promise<string | null>): void => {
    void controller?.action(run);
  };
  const check = state.message?.postFlash;
  const board = boardState(state);
  const workRefusal = state.message && board.connected && !board.bootloader
    ? flashWorkRefusal(state.message.snapshot, state.message.flasher === true) : null;
  const id = board.id?.id;
  const post = check?.boardId === id && (check?.phase !== 'clear' || check.verified) ? check : null;
  // Done only in the session that finished the update (finished.ts); a later Connect shows the release card.
  const done = post?.phase === 'clear' && state.doneEpoch !== null && state.doneEpoch === state.message?.snapshot.epoch;
  return { controller, state, act, post, done, hub: state.hub, workRefusal, ...board };
}

export type UpdateView = ReturnType<typeof updateView>;
