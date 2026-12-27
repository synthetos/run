import { h, type ComponentChild } from 'preact';
import { DialogWrap } from '../dialogs/DialogWrap.ts';
import { browserWork, type BrowserWorkView } from './browserWork.ts';
import type { BrowserWorkRow } from './browserWorkRows.ts';

const focusOnOpen = (el: HTMLElement | null) => el?.focus();
const close = () => { if (!browserWork.peek()?.busy) browserWork.value = null; };
function row(view: BrowserWorkView, item: BrowserWorkRow): ComponentChild {
  return h('tr', { key: item.kind + '/' + item.id },
    h('th', { scope: 'row' }, h('bdi', null, item.name), item.hidden ? h('small', null, 'Hidden by account item') : null),
    h('td', { class: 'work-kind' }, item.kind),
    h('td', null, item.changed),
    h('td', null, h('button', { class: 'button', type: 'button', disabled: view.busy || view.confirm,
      onClick: () => view.copy([item]) }, 'Copy to account')));
}

function actions(view: BrowserWorkView): ComponentChild {
  const count = view.rows.length;
  if (view.confirm) return h('footer', null,
    h('strong', null, 'Copy ' + count + (count === 1 ? ' item' : ' items') + ' to ', h('bdi', null, view.display), '?'),
    h('button', { class: 'button', type: 'button', onClick: () => { browserWork.value = { ...view, confirm: false }; } }, 'Cancel'),
    h('button', { class: 'button primary', type: 'button', onClick: () => view.copy(view.rows) }, 'Confirm copy'));
  return h('footer', null,
    h('span', { role: 'status' }, view.message || (count ? count + (count === 1 ? ' item' : ' items') : 'No browser work left to copy.')),
    count ? h('button', { type: 'button', class: 'button primary', disabled: view.busy,
      onClick: () => { browserWork.value = { ...view, confirm: true }; } }, 'Copy all') : null);
}

export function BrowserWorkTable(view: BrowserWorkView): ComponentChild {
  return h('section', { class: 'browser-work', role: 'dialog', tabIndex: -1, ref: focusOnOpen, 'aria-labelledby': 'work-title' },
    h('header', null, h('h2', { id: 'work-title' }, 'Work in this browser'),
      h('button', { class: 'button', type: 'button', disabled: view.busy, onClick: close }, 'Close')),
    h('p', null, 'Copy to ', h('bdi', null, view.display), '. Projects include their files. Originals stay here. Nothing is overwritten.'),
    view.rows.length ? h('div', { class: 'work-scroll' }, h('table', null,
      h('thead', null, h('tr', null, ['Name', 'Kind', 'Last change', 'Action'].map(label => h('th', { key: label, scope: 'col',
        title: label === 'Last change' ? 'A dash means this browser has no date for this item.' : undefined }, label)))),
      h('tbody', null, view.rows.map(item => row(view, item))))) : null,
    actions(view));
}

export function BrowserWorkDialog(): ComponentChild {
  const view = browserWork.value;
  return view ? h(DialogWrap, { class: 'dialog-wrap', onDismiss: close, 'data-dialog': 'browser-work' }, BrowserWorkTable(view)) : null;
}
