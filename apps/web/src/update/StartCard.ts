/** The open page before a board is connected: the browser advice, or the one Connect card. */
import { h, type ComponentChild } from 'preact';
import { Icon } from '../workspace/icons.ts';
import type { UpdateView } from './updateView.ts';

const NEEDS = ['Chrome or Edge on a desktop computer', 'A USB cable', 'Spindle mains switched off'];

export function browserAdvice(failure: string | null): ComponentChild {
  if (failure !== null) return null;
  return h('section', { class: 'fw-sheet', 'data-step': 'unsupported' },
    h('div', { class: 'fw-body' },
      h('h2', null, 'Use Chrome or Edge on a desktop computer'),
      h('p', null, 'This browser cannot connect to a USB serial board. Open this page in Chrome or Edge.')));
}

/** The Connect button the start, cancelled and stopped cards share: one action, one name. */
export function connectButton({ controller, state }: UpdateView, disabled = false): ComponentChild {
  return h('button', { type: 'button', class: 'primary', disabled: disabled || controller === null || state.connecting,
    onClick: () => void controller?.connect(), 'data-action': 'update-connect' }, state.connecting ? 'Connecting…' : 'Connect');
}

export function startCard(view: UpdateView): ComponentChild {
  return h('section', { class: 'fw-sheet update-start', 'data-step': 'connect' },
    h('div', { class: 'fw-body update-row' },
      h('span', { class: 'update-chip', 'aria-hidden': 'true' }, Icon('chip', 26)),
      h('div', null,
        h('h2', null, 'Connect your board'),
        h('p', null, 'Run will identify your TinyG, save a backup here, install a GitHub release and restore your settings. It will not move the machine.')),
      connectButton(view)),
    h('ul', { class: 'fw-foot update-needs' }, NEEDS.map(t => h('li', { key: t }, t))));
}
