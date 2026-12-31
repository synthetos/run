import { h } from 'preact';
import type { FlashView } from '../../../machine-worker/flashTypes.ts';

export function ReconnectCard({ flash, advanced, reconnect }: {
  flash: FlashView; advanced: boolean; reconnect: (() => void) | undefined;
}) {
  const line = flash.wrote && flash.result && flash.message === 'Run lost the board while reconnecting.'
    ? 'The new firmware started, but Run lost the board while reconnecting.' : flash.message;
  return h('section', { class: 'fw-sheet', 'data-version-check': 'pending' },
    h('div', { class: 'fw-body' }, h('div', { class: 'fw-done-title' },
      h('span', { class: 'fw-dial pending', 'aria-hidden': true }), h('h2', null, 'Reconnect to finish')),
    h('p', null, flash.message ? line : 'Waiting for the board to answer…'),
    advanced && flash.message && flash.message !== line && h('p', { class: 'fine' }, flash.message)),
    flash.message && h('div', { class: 'fw-foot' },
      h('button', { type: 'button', class: 'primary', 'data-action': 'flash-reconnect', disabled: !reconnect, onClick: reconnect }, 'Reconnect')));
}
