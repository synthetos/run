/** The board in the page's top bar, like the workspace strip: which board, and Disconnect while nothing runs. */
import { h, type ComponentChild } from 'preact';
import { boardText } from '@synthetos/safety';
import { initialUpdateState, type UpdateController } from './controller.ts';
import { updateView } from './updateView.ts';

export function BoardBar({ controller }: { readonly controller: UpdateController | null }): ComponentChild {
  const view = updateView(controller, controller?.state.value ?? initialUpdateState());
  const { connected, flash, id, hv, busy, bootloader } = view;
  if (!connected && !flash) return null;
  const board = boardText(id?.id ?? flash?.boardId ?? 'identity not read');
  return h('div', { class: 'update-board-pill', 'data-step': 'board', 'data-connected': connected ? 'yes' : 'no' },
    h('span', { class: 'update-dot', 'aria-hidden': 'true' }),
    h('strong', null, hv === null ? 'TinyG · hardware not read' : `TinyG v${hv}`),
    h('span', null, board),
    (connected || bootloader) && !busy
      ? h('button', { type: 'button', onClick: () => void controller?.disconnect(), 'data-action': 'update-disconnect' }, 'Disconnect')
      : null);
}
