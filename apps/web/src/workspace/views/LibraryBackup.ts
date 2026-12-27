import { h, type ComponentChild } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { batch } from '@preact/signals';
import { DialogWrap } from '../dialogs/DialogWrap.ts';
import { librarySyncView } from '../cloud/librarySync.ts';
import { machineStore, toolStore, myMaterialStore, ownMaterialStore } from '../library.ts';
import { exportLibrary, previewLibrary, staleLocalLibrary, type Library, type Preview } from '../libraryBackup.ts';

function snapshot(): Library {
  return { machines: machineStore.value.peek(), tools: toolStore.value.peek(),
    materials: ownMaterialStore.value.peek(), forks: myMaterialStore.value.peek() };
}

function download(): void {
  const blob = new Blob([exportLibrary(snapshot())], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'run-library-' + new Date().toISOString().slice(0, 10) + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface Review extends Preview { before: Library; destination: string }
function destination(): string {
  const view = librarySyncView.peek();
  return view.mode === 'account' ? view.display : 'this browser';
}

function apply(review: Review): string {
  const { next, before, counts } = review;
  if (review.destination !== destination() || JSON.stringify(before) !== JSON.stringify(snapshot())) {
    return 'The library changed. Choose the file again to review it.';
  }
  if (librarySyncView.peek().mode === 'local' && staleLocalLibrary()) {
    return 'Browser data changed. Export your work, then reload before importing.';
  }
  const saved = batch(() => {
    if (next.machines.length > before.machines.length) machineStore.set(next.machines);
    if (next.tools.length > before.tools.length) toolStore.set(next.tools);
    if (next.forks.length > before.forks.length) myMaterialStore.set(next.forks);
    if (next.materials.length > before.materials.length) ownMaterialStore.set(next.materials);
    return [machineStore, toolStore, myMaterialStore, ownMaterialStore].every(store => store.saved.peek());
  });
  if (!saved) return 'Some changes may be unsaved. Keep this tab open. Export your library before closing it.';
  const added = counts.new + counts.different;
  return 'Added ' + String(added) + (added === 1 ? ' item.' : ' items.') + ' Skipped ' + String(counts.same + counts.invalid) + '.';
}

const focus = (el: HTMLElement | null): void => el?.focus();
function Summary({ review, close, confirm, live }: {
  review: Review; close(): void; confirm(): void; live: boolean;
}): ComponentChild {
  const { counts, rows } = review;
  const total = counts.new + counts.different;
  return h(DialogWrap, { class: 'dialog-wrap', onDismiss: close },
    h('section', { class: 'browser-work', role: 'dialog', 'aria-modal': true, tabIndex: -1, ref: focus, 'aria-labelledby': 'library-review' },
      h('header', null, h('h2', { id: 'library-review' }, 'Review library import')),
      h('p', null, `${counts.new} new · ${counts.same} same · ${counts.different} different · ${counts.invalid} invalid`),
      rows.length ? h('div', { class: 'work-scroll', tabIndex: 0, role: 'region', 'aria-label': 'Library items' },
        h('table', null,
          h('thead', null, h('tr', null, ['Item', 'Kind', 'Status', 'Action'].map(label => h('th', { key: label, scope: 'col' }, label)))),
          h('tbody', null, rows.map((row, index) => h('tr', { key: index },
            h('th', { scope: 'row' }, h('bdi', null, row.name)), h('td', null, row.kind),
            h('td', { class: 'work-kind' }, row.status), h('td', { style: { overflowWrap: 'anywhere' } }, row.detail)))))) : h('p', null, 'This backup is empty.'),
      h('footer', null,
        h('span', null, live ? 'Disconnect before importing.' : 'Destination: ' + review.destination),
        h('button', { type: 'button', class: 'button', onClick: close }, total ? 'Cancel' : 'Close'),
        total ? h('button', { type: 'button', class: 'button primary', disabled: live, onClick: confirm }, 'Import ' + String(total) + (total === 1 ? ' item' : ' items')) : null)));
}

export function LibraryBackup({ live }: { live: boolean }): ComponentChild {
  const input = useRef<HTMLInputElement>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function read(file: File): Promise<void> {
    setBusy(true);
    setMessage('');
    try {
      const text = await file.text();
      const before = snapshot();
      setReview({ ...previewLibrary(text, before), before, destination: destination() });
    } catch (error) {
      setMessage(error instanceof Error && !(error instanceof DOMException) ? error.message : 'Could not read the file. Choose a Library JSON file.');
    } finally { setBusy(false); }
  }
  return h('div', { class: 'panel' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Library backup')),
    h('p', { class: 'fine' }, 'Your machines, tools and materials in one JSON file. Built-ins are excluded.'),
    h('div', { class: 'view-actions' },
      h('button', { type: 'button', class: 'small', onClick: download }, 'Export library'),
      h('button', { type: 'button', class: 'small', disabled: live, 'aria-busy': busy, onClick: () => { if (!busy) input.current?.click(); } }, 'Import library'),
      h('input', { type: 'file', accept: '.json,application/json', hidden: true, ref: input, onChange: (event: Event) => {
        const field = event.currentTarget as HTMLInputElement;
        const file = field.files?.[0];
        field.value = '';
        if (file) void read(file);
      } })),
    h('span', { class: 'fine', role: 'status' }, live ? 'Disconnect before importing.' : message),
    review ? h(Summary, { review, live, close: () => setReview(null), confirm: () => {
      setMessage(apply(review)); setReview(null);
    } }) : null);
}
