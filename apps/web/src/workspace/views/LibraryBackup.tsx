import { cycleTab } from '../dialogs/cycleTab.ts';
import { observingElsewhere } from '../tabControl.ts';
import { projectStore } from '../../projects/browserStore.ts';
import { projectsState } from '../../projects/store.ts';
import { downloadAllProjects } from '../../projects/ProjectZipActions.tsx';
import { useZipAction } from '../../projects/useZipAction.ts';
import { backupDue, backupScope, historyChanged, lastExport, recordExport } from '../backupHistory.ts';
import { h, type ComponentChild } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { batch, computed } from '@preact/signals';
import { DialogWrap } from '../dialogs/DialogWrap.tsx';
import { librarySyncView } from '../cloud/librarySync.ts';
import { machineStore, toolStore, myMaterialStore, ownMaterialStore } from '../library.ts';
import { exportLibrary, personalTools, previewLibrary, staleLocalLibrary, type Library, type Preview } from '../libraryBackup.ts';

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
    h('section', { class: 'browser-work', role: 'dialog', onKeyDown: cycleTab, 'aria-modal': true, tabIndex: -1, ref: focus, 'aria-labelledby': 'library-review' },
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

const toolCount = computed(() => personalTools(toolStore.value.value).length);

function useBackupDates(active: boolean) {
  const scope = backupScope.value;
  const [tick, refresh] = useState(0);
  useEffect(() => {
    if (!active) return;
    const update = () => refresh(n => n + 1);
    window.addEventListener('storage', update);
    window.addEventListener('focus', update);
    return () => {
      window.removeEventListener('storage', update);
      window.removeEventListener('focus', update);
    };
  }, [active]);
  return useMemo(() => ({
    library: active ? lastExport('library', scope) : null,
    projects: active ? lastExport('projects', scope) : null,
  }), [active, scope, tick, historyChanged.value]);
}

const itemCount = computed(() => machineStore.value.value.length + toolCount.value +
  myMaterialStore.value.value.length + ownMaterialStore.value.value.length);

function ExportActions({ enabled, libraryDate, projectsDate }: {
  enabled: boolean; libraryDate: number | null; projectsDate: number | null;
}): ComponentChild {
  const action = useZipAction();
  useEffect(() => {
    if (enabled && !projectsState.peek().loaded) void projectStore();
  }, [enabled]);
  const [result, setResult] = useState<'empty' | 'partial' | null>(null);
  const items = itemCount.value;
  function exportItems(): void {
    const stale = librarySyncView.peek().mode === 'local' && staleLocalLibrary();
    if (itemCount.peek() === 0) {
      setResult(stale ? 'partial' : 'empty');
      return;
    }
    download();
    if (!stale) recordExport('library');
    setResult(stale ? 'partial' : null);
  }
  const projects = enabled ? projectsState.value.list.length : 0;
  const libraryDue = enabled && backupDue(items, projects, libraryDate);
  const projectsDue = enabled && backupDue(projects, items, projectsDate);
  return h('div', { class: 'view-actions backup-actions' },
    libraryDue || projectsDue ? h('span', { class: 'fine', 'data-backup-reminder': '' }, 'Back up your work.') : null,
    projectsDue ? h('button', { type: 'button', class: 'link', disabled: action.busy,
      onClick: () => void action.run(downloadAllProjects) }, 'Download all projects') : null,
    h('button', { type: 'button', class: libraryDue ? 'link' : 'small', onClick: exportItems, 'aria-describedby': 'library-export-count' }, 'Export library'),
    h('span', { id: 'library-export-count', class: 'fine' }, items === 1 ? '1 personal item' : `${items} personal items`),
    result === 'partial' ? h('span', { class: 'fine', role: 'status' },
      items ? 'Only this tab was exported. Browser data changed. Back up the other tab too.' : 'This tab is empty. Browser data changed. Check the other tab.') : null,
    result === 'empty' && items === 0 ? h('span', { class: 'fine', role: 'status' }, 'Nothing to back up yet. Starter tools are built in.') : null,
    projectsDue && action.text ? h('span', { role: 'status', class: 'fine' }, action.text) : null);
}

export function LibraryBackup({ live, active }: { live: boolean; active: boolean }): ComponentChild {
  const dates = useBackupDates(active);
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
    h('div', { class: 'panel-head' }, h('h2', null, 'Library backup'),
      h('span', { class: 'fine' }, dates.library === null ? 'Never exported' : 'Last exported: ' + new Date(dates.library).toLocaleDateString(undefined, { dateStyle: 'medium' }))),
    h('p', { class: 'fine' }, 'Your machines, tools and materials in one JSON file. Built-ins are excluded.'),
    h('div', { class: 'view-actions' },
      h(ExportActions, { enabled: active && !live && !observingElsewhere.value, libraryDate: dates.library, projectsDate: dates.projects }),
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
