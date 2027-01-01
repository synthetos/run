/**
 * The Machines view: start from a machine like yours, make a copy, and make
 * it yours (WORKSPACE_TENETS 6). Profiles are kept in this browser through
 * the library adapter; cloud sync comes later. A copy pins the template and
 * copies no board settings, homing or safety facts.
 *
 * The TinyG settings section makes the tie between the profile and the board
 * explicit: each profile field names the TinyG key it maps to, beside the
 * board's current value and a difference badge. Where the two differ the
 * profile value can be added to the Board view's pending changes (never
 * written from here; SAFETY §4.10 rule 4: a profile is never applied
 * automatically, and applying goes through C5 and the write path).
 */
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { ContextHelp } from '../../shell/ContextHelp.tsx';
import { draftStore } from '../boardFacts.ts';
import { openBoard, type BoardTab } from '../boardNavigation.ts';
import { executionLock } from '../fileBridge.ts';
import { Icon } from '../icons.ts';
import { updateActiveJob, withMachine } from '../jobModel.ts';
import { jobStep, machinesTab, uiLevel, type MachinesTab } from '../jobWorkflow.ts';
import { librarySyncView } from '../cloud/librarySync.ts';
import { NEWER_RECORD } from '../cloud/recordReaders.ts';
import { librarySavedLine } from '../cloud/SyncNotice.tsx';
import { machineStore, selectedMachine, selectedMachineStore, type MachineProfile } from '../library.ts';
import { CATALOGUE, type MachineTemplate } from '../machineDrawings.ts';
import { connected, type WorkspaceModel } from '../model.ts';
import { GuidedSettings } from '../settings/GuidedSettings.tsx';
import { reviewOpen } from '../settings/reviewState.ts';
import { AllSettings } from '../settings/AllSettings.tsx';
import { boardLabel } from '../status.ts';
import { TabBar, TabPane } from '../ui.ts';
import { MachineArt, MyMachine } from './MyMachine.tsx';
import { JobBedEditor } from './SetupView.tsx';
import { TinygMapping } from './TinygMapping.tsx';

export { mappingRows, rowDiff, type Diff, type MappingRow } from './mappingRows.ts';

function copyOf(t: MachineTemplate, n: number): MachineProfile {
  return {
    id: `m-${t.id}-${Date.now().toString(36)}-${n}`,
    name: t.id === 'custom' ? 'My machine' : `My ${t.name}`,
    templateId: t.id,
    drive: t.drive,
    travel: t.travel,
    spindle: 'Trim router',
    createdAt: new Date().toISOString(),
    revision: 1,
    homeFrame: 'front-left-top',
  };
}

function MachineSettings({ model, onView }: { readonly model: WorkspaceModel | null; readonly onView: (view: string) => void }): ComponentChild {
  const view = model?.live.value ?? null;
  const advanced = uiLevel.value.value === 'advanced';
  const count = Object.keys(draftStore.value.value).length;
  const goBoard = (tab: BoardTab): void => { openBoard(tab); onView('board'); };
  return h('section', { class: 'machine-settings', 'aria-labelledby': 'machine-settings-title', 'data-machine-settings': advanced ? 'advanced' : 'simple' },
    h('header', { class: 'machine-settings-head' }, h('h2', { id: 'machine-settings-title' }, 'TinyG settings'),
      h('span', { class: 'fine' }, view !== null && connected(view) ? boardLabel(view) : 'Not connected'),
      h('button', { type: 'button', class: 'small', 'data-action': 'machine-review-settings', onClick: () => { reviewOpen.value = count > 0; goBoard(count > 0 && !advanced ? 'setup' : 'settings'); } }, count === 0 ? 'Review board settings' : `Review ${count} pending ${count === 1 ? 'change' : 'changes'}`)),
    advanced ? [
      h('details', { key: 'compare', class: 'machine-settings-details', open: true }, h('summary', null, 'Compare with your machine profile'), h(TinygMapping, { model })),
      h('details', { key: 'all', class: 'machine-settings-details' }, h('summary', null, 'All board settings'), h('div', { class: 'machine-settings-table' }, h(AllSettings, { view, id: 'machine-all-settings-title' }))),
      h('button', { key: 'backups', type: 'button', class: 'small', 'data-action': 'machine-backups', onClick: () => goBoard('backups') }, 'Firmware & backups'),
    ] : h(GuidedSettings, { view, prefix: 'machine' }));
}

/** Puts the selected machine into the current job and opens the Job view. Refused while a job holds the machine. */
function UseInJob({ onView }: { readonly onView: (v: string) => void }): ComponentChild {
  return h('button', { type: 'button', class: 'small primary', 'data-action': 'job-use-machine', disabled: selectedMachine.value === null || executionLock.value !== null, onClick: () => { if (executionLock.value !== null) return; updateActiveJob((j) => withMachine(j, selectedMachine.value)); jobStep.value = 'file'; onView('job'); } }, 'Use this machine in Job');
}

function machineCards(list: readonly MachineTemplate[], mine: readonly MachineProfile[], setTab: (id: MachinesTab) => void): ComponentChild {
  return h(
    'div',
    { class: 'library-grid' },
    list.map((t) =>
      h(
        'article',
        { class: 'machine-card', key: t.id, 'data-template': t.id },
        h('div', { class: 'machine-art' }, h('span', { class: 'tag drive' }, t.drive === 'any' ? 'Any drive' : t.drive === 'belt' ? 'Belt drive' : 'Screw drive'), h(MachineArt, { id: t.id, label: `${t.name}, illustration` })),
        h(
          'div',
          { class: 'card-body' },
          h('h3', null, t.name),
          h('p', null, t.blurb),
          h('p', { class: 'meta' }, `${t.size} · ${t.note}`),
          h(
            'div',
            { class: 'card-bottom' },
            h('span', { class: 'fine' }, 'Example · source review pending'),
            h(
              'button',
              {
                type: 'button',
                class: 'small',
                'data-action': 'copy-machine',
                onClick: () => {
                  const copy = copyOf(t, mine.length + 1);
                  machineStore.set([...mine, copy]);
                  selectedMachineStore.set(copy.id);
                  setTab('mine');
                  document.getElementById('mach-tab-mine')?.focus();
                },
              },
              'Make a copy',
            ),
          ),
        ),
      ),
    ),
  );
}

export function MachinesView({ model, onView }: { readonly model: WorkspaceModel | null; readonly onView: (v: string) => void }): ComponentChild {
  const [filter, setFilter] = useState<'all' | 'belt' | 'screw'>('all');
  const [query, setQuery] = useState('');
  const mine = machineStore.value.value;
  const tab = machinesTab.value;
  const setTab = (id: MachinesTab): void => { machinesTab.value = id; };
  const list = CATALOGUE.filter((t) => (filter === 'all' || t.drive === filter || t.drive === 'any') && `${t.name} ${t.blurb}`.toLowerCase().includes(query.trim().toLowerCase()));
  return h(
    'div',
    { class: 'machines-view' },
    h(
      'div',
      { class: 'view-head' },
      h('div', { class: 'title-block' }, h('h1', null, 'Machines'), h('p', { class: 'sync-line', 'data-machine-saved': '', role: 'status' }, librarySavedLine(machineStore.saved.value))),
      h('div', { class: 'view-actions' }, h(UseInJob, { onView }), h(TabBar<MachinesTab>, { label: 'Machines', prefix: 'mach', current: tab, onSelect: setTab, tabs: [{ id: 'mine', label: 'Your machine' }, { id: 'settings', label: 'TinyG settings' }, { id: 'catalogue', label: 'Start from a machine' }] })),
    ),
    h(
      TabPane,
      { prefix: 'mach', id: 'mine', current: tab, class: 'cpane' },
      h(
        'div',
        { tabindex: 0, class: 'scroll-region' },
        h(MyMachine, { model, onView }),
        h(JobBedEditor, null),
        librarySyncView.value.newerMachines?.map(m => h('p', { key: m.id, class: 'fine' }, h('strong', null, m.name), ' · ', NEWER_RECORD)),
        mine.length > 1 || (mine.length === 1 && selectedMachine.value === null)
          ? h(
              'div',
              { class: 'filter-row my-list', role: 'group', 'aria-label': 'Your machines' },
              mine.map((m) => h('button', { type: 'button', class: `chip${selectedMachineStore.value.value === m.id ? ' selected' : ''}`, key: m.id, onClick: () => selectedMachineStore.set(m.id) }, m.name)),
            )
          : null,
        h('div', { class: 'catalogue-help' }, h(ContextHelp, { id: 'machine-copy-help', label: 'About machine templates', below: true, end: true }, 'Templates do not copy board settings or homing. Compare settings in Advanced.')),
      ),
    ),
    h(
      TabPane,
      { prefix: 'mach', id: 'settings', current: tab, class: 'cpane' },
      h('div', { tabindex: 0, class: 'scroll-region' }, h(MachineSettings, { model, onView })),
    ),
    h(
      TabPane,
      { prefix: 'mach', id: 'catalogue', current: tab, class: 'cpane' },
      h(
        'div',
        { tabindex: 0, class: 'scroll-region' },
        h(
          'div',
          { class: 'section-heading' },
          h(
            'div',
            { class: 'filter-row', role: 'group', 'aria-label': 'Filter by drive' },
            (
              [
                ['all', 'All'],
                ['belt', 'Belt driven'],
                ['screw', 'Screw driven'],
              ] as const
            ).map(([id, label]) => h('button', { type: 'button', key: id, class: `chip${filter === id ? ' selected' : ''}`, 'aria-pressed': filter === id ? 'true' : 'false', onClick: () => setFilter(id) }, label)),
          ),
          h('span', { class: 'search-wrap' }, Icon('search', 15), h('input', { class: 'search', placeholder: 'Find a machine', 'aria-label': 'Find a machine', value: query, onInput: (e: Event) => setQuery((e.currentTarget as HTMLInputElement).value) })),
        ),
        list.length === 0
          ? h('p', { role: 'status' }, 'No matching machines. Clear the search or choose All.')
          : machineCards(list, mine, setTab),
        h('div', { class: 'catalogue-help' }, h(ContextHelp, { id: 'machine-catalogue-help', label: 'About template specifications', end: true }, 'Example templates: verify specifications and controller compatibility.')),
      ),
    ),
  );
}
