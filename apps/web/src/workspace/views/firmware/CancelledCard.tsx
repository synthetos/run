import { h } from 'preact';
import type { FlashView } from '../../../machine-worker/flashTypes.ts';

export function showCancelled(flash: FlashView | null) {
  return flash?.cancelled && (flash.restarting !== false || !flash.marked);
}

export function CancelledCard({ flash, connect }: { flash: FlashView; connect: (() => void) | undefined }) {
  return h('section', { class: 'fw-sheet', 'data-region': 'flash-cancelled' },
    h('div', { class: 'fw-body' }, h('h2', null, 'Update cancelled'),
      h('p', { role: 'status' }, flash.restarting ? 'Nothing was changed. The board is starting again.' :
        'Nothing was changed. Connect to use your board again.')),
    h('div', { class: 'fw-foot' }, h('button', { type: 'button', class: 'primary',
      disabled: flash.restarting || !connect, onClick: connect }, 'Connect')));
}
