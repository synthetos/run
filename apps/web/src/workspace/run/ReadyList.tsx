/**
 * The "Ready to start?" list (readyModel.ts): one line per item, its mark (✓ done, ! needs you, ✕ blocked, … still
 * checking), a few words, the button that clears it, and a link to its note when there is more to read. Zebra rows
 * (owner, 2026-11-09). Presentation only.
 */
import { h, type ComponentChild } from 'preact';
import { accountIdentity, CONNECT_RESTRICTED } from '../../live/account.ts';
import type { ReadyActionId, ReadyItem } from './readyModel.ts';
import { uiLevel } from '../jobWorkflow.ts';
import { MARK_TEXT, MARK_WORDS } from './runCopy.ts';

/**
 * A button's hooks: Connect and Disconnect call the Connect flow (shell.test.ts counts them with it); Home, the position check and Clear
 * alarm are machine controls (each asks its own confirmation first); the rest only open a view.
 */
function actionAttrs(id: ReadyActionId): Record<string, string> {
  if (id === 'connect' || id === 'disconnect') return { 'data-action': `ready-${id}` };
  if (id === 'home') return { 'data-action': 'ready-home', 'data-machine-control': 'home' };
  if (id === 'machine-zero') return { 'data-action': 'ready-machine-zero', 'data-machine-control': 'home' };
  if (id === 'verify') return { 'data-action': 'ready-verify', 'data-machine-control': 'verify' };
  if (id === 'clear-alarm') return { 'data-action': 'ready-clear-alarm', 'data-machine-control': 'clear-alarm' };
  return { 'data-action': `ready-${id}` };
}

interface Presses {
  readonly onAction: (id: ReadyActionId) => void;
  /** Why Home and Set machine zero are off for a moment (pressWait.ts), or null. */
  readonly wait: string | null;
}

/** Home moves the machine and Set machine zero changes where zero is: both wait, with the reason as the title only. */
const waits = (id: ReadyActionId, wait: string | null) => wait !== null && (id === 'home' || id === 'machine-zero') ? { disabled: true, title: wait } : {};

function modeReason(item: ReadyItem) {
  return h('details', { class: 'ready-text ready-modes', key: item.summary },
    h('summary', null, h('strong', { class: 'ready-label' }, item.label),
      h('span', { class: 'ready-summary', 'data-ready-summary': item.id }, item.summary)),
    item.moreAboutModes?.map(line => h('div', null, line)));
}

function Item({ item, onAction, wait }: Presses & { readonly item: ReadyItem }): ComponentChild {
  const restricted = item.actions.some(a => a.id === 'connect') && accountIdentity.value?.canConnect === false;
  return h(
    'li',
    { class: `ready-item mark-${item.mark}`, 'data-ready-item': item.id, 'data-mark': item.mark },
    item.mark === 'info' ? infoMark() : h('span', { class: 'ready-mark', 'aria-hidden': 'true' }, MARK_TEXT[item.mark]),
    h('span', { class: 'sr-only' }, `${MARK_WORDS[item.mark]}: `),
    item.moreAboutModes ? modeReason(item) : h('span', { class: 'ready-text' }, h('strong', { class: 'ready-label' }, item.label), h('span', { class: 'ready-summary', 'data-ready-summary': item.id }, restricted ? CONNECT_RESTRICTED : item.summary),
      item.comparison?.map(line => h('small', { class: 'ready-zero', key: line }, line.replace(/([XYZ]) /g, '$1\u00a0')))),
    restricted || item.actions.length === 0
      ? null
      : h(
          'span',
          { class: 'ready-actions' },
          item.actions.map((a) => h('button', { type: 'button', key: a.id, class: 'small', ...actionAttrs(a.id), ...waits(a.id, wait), onClick: () => onAction(a.id) }, a.label)),
        ),
  );
}

/**
 * What needs attention (!, ✕, …) in full; what passed folds into one row, "✓ 6 checks passed", that opens in place
 * (owner, 2026-11-09: no data in scroll areas: the list, the tick and Start fit without scrolling).
 */
export function ReadyList({ items, onAction, wait }: Presses & { readonly items: readonly ReadyItem[] }): ComponentChild {
  const machineBlocked = items.some(i => i.id === 'machine' && i.actions.some(a => a.id === 'connect'));
  const shown = (i: ReadyItem) => machineBlocked ? i.id === 'machine' || i.mark === 'info' : i.mark !== 'done';
  const attention = items.filter(shown);
  const passed = items.filter(i => !shown(i));
  const fold = !passed.length ? null : h('details', { class: 'ready-passed', 'data-job': 'ready-passed' },
    h('summary', null, machineBlocked ? null : checkMark(), foldLabel(passed, machineBlocked)),
    h('ul', { class: 'rows' }, passed.map(item => h(Item, { key: item.id, item, onAction, wait }))));
  const list = h('ul', { class: 'rows ready-attention' }, attention.map(item => h(Item, { key: item.id, item, onAction, wait })));
  return h('div', { class: 'ready-list', 'data-job': 'ready', 'aria-label': 'Ready to start?' },
    machineBlocked ? list : fold, machineBlocked ? fold : list);
}

function foldLabel(passed: readonly ReadyItem[], waiting: boolean) {
  const n = passed.length;
  if (waiting) return n+' more '+(n===1 ? 'check' : 'checks')+' after you connect';
  if (uiLevel.value.value === 'advanced') return n+' passed: '+passed.map(i => i.label).join(', ');
  return n+(n===1 ? ' check' : ' checks')+' passed';
}

function checkMark() {
  return h('svg', { class: 'ready-mark', 'aria-hidden': true, width:16, height:16, viewBox:'0 0 16 16' },
    h('path',{ d:'M2 8l4 4 8-9', fill:'none', stroke:'currentColor', 'stroke-width':2 }));
}

function infoMark() {
  return h('svg', { class:'ready-mark', 'aria-hidden':true, width:16, height:16, viewBox:'0 0 16 16', fill:'none', stroke:'currentColor', 'stroke-width':1.5 },
    h('circle',{cx:8,cy:8,r:6.25}),
    h('path',{d:'M8 7.5v3.5M8 5v.2','stroke-linecap':'round'}));
}
